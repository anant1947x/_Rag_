"""Local sentence-transformers/all-MiniLM-L6-v2 using the official ONNX export."""

import hashlib
from pathlib import Path
from tempfile import NamedTemporaryFile
from threading import Lock

import httpx
import numpy as np
import onnxruntime as ort
from tokenizers import Tokenizer

MODEL_DIR = Path(__file__).parent / "data" / "model"
REVISION = "1110a243fdf4706b3f48f1d95db1a4f5529b4d41"
BASE_URL = (
    f"https://huggingface.co/sentence-transformers/all-MiniLM-L6-v2/resolve/{REVISION}"
)
FILES = {
    "tokenizer.json": "be50c3628f2bf5bb5e3a7f17b1f74611b2561a3a27eeab05e5aa30f411572037",
    "onnx/model.onnx": "6fd5d72fe4589f189f8ebc006442dbb529bb7ce38f8082112682524616046452",
}
_lock = Lock()
_model = None


def fetch_model():
    MODEL_DIR.mkdir(parents=True, exist_ok=True)
    for remote, digest in FILES.items():
        target = MODEL_DIR / Path(remote).name
        if target.exists():
            with target.open("rb") as f:
                if hashlib.file_digest(f, "sha256").hexdigest() == digest:
                    continue
        print(f"Downloading {target.name} for local search…", flush=True)
        with NamedTemporaryFile(dir=MODEL_DIR, delete=False) as temp:
            pending = Path(temp.name)
            try:
                sha = hashlib.sha256()
                with httpx.stream(
                    "GET", f"{BASE_URL}/{remote}", follow_redirects=True, timeout=120
                ) as response:
                    response.raise_for_status()
                    for data in response.iter_bytes():
                        sha.update(data)
                        temp.write(data)
                if sha.hexdigest() != digest:
                    raise ValueError("Model file did not pass verification.")
                temp.close()
                pending.replace(target)
            finally:
                pending.unlink(missing_ok=True)


def _load():
    global _model
    with _lock:
        if _model is None:
            fetch_model()
            tokenizer = Tokenizer.from_file(str(MODEL_DIR / "tokenizer.json"))
            tokenizer.enable_padding()
            tokenizer.enable_truncation(max_length=256)
            options = ort.SessionOptions()
            options.intra_op_num_threads = 4
            session = ort.InferenceSession(
                str(MODEL_DIR / "model.onnx"),
                options,
                providers=["CPUExecutionProvider"],
            )
            _model = tokenizer, session
        return _model


def embed(texts: list[str]) -> np.ndarray:
    tokenizer, session = _load()
    vectors = []
    for start in range(0, len(texts), 24):
        tokens = tokenizer.encode_batch(texts[start : start + 24])
        ids = np.asarray([token.ids for token in tokens], dtype=np.int64)
        mask = np.asarray([token.attention_mask for token in tokens], dtype=np.int64)
        states = session.run(
            None,
            {
                "input_ids": ids,
                "attention_mask": mask,
                "token_type_ids": np.zeros_like(ids),
            },
        )[0]
        # Mean pooling excludes padding. Unit vectors make dot product equal cosine similarity.
        summed = (states * mask[..., None].astype(np.float32)).sum(axis=1)
        vectors.append(
            summed / np.maximum(np.linalg.norm(summed, axis=1, keepdims=True), 1e-9)
        )
    return np.vstack(vectors)


if __name__ == "__main__":
    fetch_model()
