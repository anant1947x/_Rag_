"""Search each selected document, mixing semantic similarity with exact terms."""

import re

import faiss
import numpy as np
from fastapi import HTTPException

from embeddings import embed
from store import connect

OVERVIEW = re.compile(
    r"\b(summar\w*|overview|main (?:ideas?|points?)|key (?:points?|insights?|takeaways?|themes?)|compare|"
    r"what (?:is|are) .{0,80}about|what does .{0,70}cover)\b",
    re.IGNORECASE,
)
MIN_SCORE = 0.20
STOP_WORDS = {
    "what",
    "which",
    "when",
    "where",
    "who",
    "how",
    "does",
    "have",
    "that",
    "this",
    "with",
    "from",
    "document",
    "documents",
    "file",
    "files",
    "about",
}


def terms(text):
    words = re.findall(r"[\w-]+", text.casefold())
    return {w for w in words if len(w) > 2 or any(c.isdigit() for c in w)} - STOP_WORDS


def candidates(db, doc_id, vectors, keywords, overview, regions):
    doc = db.execute(
        "SELECT name, kind, vectors FROM documents WHERE id=?", (doc_id,)
    ).fetchone()
    if not doc:
        raise HTTPException(404, "A selected file is missing. Refresh your library.")
    passages = db.execute(
        "SELECT id, doc, page, text FROM chunks WHERE doc=? ORDER BY id", (doc_id,)
    ).fetchall()
    index = faiss.IndexFlatIP(vectors.shape[1])
    index.add(
        np.frombuffer(doc["vectors"], dtype=np.float32).reshape(len(passages), -1)
    )
    # Score all rows in small local indexes so an exact identifier can lift a weak semantic match.
    distances, positions = index.search(vectors, len(passages))
    scores = np.zeros(len(passages), dtype=np.float32)
    for distances_row, positions_row in zip(distances, positions):
        scores[positions_row] = np.maximum(scores[positions_row], distances_row)
    if keywords and not overview:
        for i, passage in enumerate(passages):
            overlap = len(terms(passage["text"]) & keywords)
            scores[i] += 0.24 * overlap / len(keywords)
    if overview:
        # Spread summaries over the beginning, middle and end of long texts.
        for region in np.array_split(np.arange(len(scores)), min(regions, len(scores))):
            scores[region[np.argmax(scores[region])]] += 1
        scores[np.argmax(scores)] += 2
    # Only materialize the best matches for merging across documents.
    for i in np.argsort(-scores)[:32]:
        if not overview and scores[i] < MIN_SCORE:
            break
        yield scores[i], {**passages[i], "name": doc["name"], "kind": doc["kind"]}


def search(selected: list[str], queries: list[str]):
    vectors = embed(queries)
    overview = bool(OVERVIEW.search(queries[0]))
    keywords = terms(queries[0])
    limit = max(8, len(selected)) if overview else 6
    ranked = []
    with connect() as db:
        for doc_id in selected:
            ranked.extend(
                candidates(
                    db, doc_id, vectors, keywords, overview, limit // len(selected)
                )
            )
    ranked.sort(key=lambda item: -item[0])
    sources = []
    seen = set()
    for _, item in ranked:
        key = (item["doc"], " ".join(item["text"].casefold().split()))
        if key in seen:
            continue
        seen.add(key)
        sources.append({**item, "number": len(sources) + 1})
        if len(sources) >= limit:
            break
    return sources
