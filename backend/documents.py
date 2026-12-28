"""Convert files to pages or numbered text sections, preserving citation boundaries."""

from io import BytesIO
from pathlib import Path
from threading import Lock
from zipfile import ZipFile

import pymupdf
from docx import Document
from docx.table import Table
from langchain_text_splitters import RecursiveCharacterTextSplitter

MAX_FILE_SIZE = 25 * 1024 * 1024
MAX_CHARS = 2_000_000
_pdf_lock = Lock()  # PyMuPDF operations must not run concurrently.
sections = RecursiveCharacterTextSplitter(chunk_size=3500, chunk_overlap=0)
splitter = RecursiveCharacterTextSplitter(chunk_size=900, chunk_overlap=200)


class DocumentError(ValueError):
    pass


def _pdf(data):
    with _pdf_lock, pymupdf.open(stream=data, filetype="pdf") as pdf:
        if pdf.needs_pass:
            raise DocumentError("Unlock this PDF before adding it.")
        pages = []
        length = 0
        for page in pdf:
            text = page.get_text(sort=True).strip()
            length += len(text)
            if length > MAX_CHARS:
                raise DocumentError("Split this PDF into smaller files and try again.")
            pages.append(text)
        return pages


def _word(data):
    with ZipFile(BytesIO(data)) as archive:
        if sum(item.file_size for item in archive.infolist()) > 100 * 1024 * 1024:
            raise DocumentError("This DOCX is too large when unpacked.")
    doc = Document(BytesIO(data))
    paragraphs = []
    for item in doc.iter_inner_content():
        if isinstance(item, Table):
            paragraphs.extend(
                " | ".join(cell.text for cell in row.cells) for row in item.rows
            )
        else:
            paragraphs.append(item.text)
    return "\n\n".join(paragraphs)


def extract(filename, data):
    kind = Path(filename).suffix.lower().lstrip(".")
    if kind not in {"pdf", "docx", "txt"}:
        raise DocumentError("Choose a PDF, DOCX or TXT file.")
    if not data or len(data) > MAX_FILE_SIZE:
        raise DocumentError("Choose a non-empty file up to 25 MB.")
    try:
        if kind == "pdf":
            pages = _pdf(data)
        else:
            text = _word(data) if kind == "docx" else data.decode("utf-8-sig")
            if "\x00" in text:
                raise DocumentError("Save this document as UTF-8 text first.")
            if len(text) > MAX_CHARS:
                raise DocumentError(
                    "Split this document into smaller files and try again."
                )
            pages = sections.split_text(text)
    except DocumentError:
        raise
    except Exception as error:
        raise DocumentError(
            "Could not read the file. Check its format or export it again."
        ) from error
    chunks = [
        (n, part)
        for n, page in enumerate(pages, 1)
        for part in splitter.split_text(page)
    ]
    if not chunks:
        raise DocumentError(
            "No readable text found. For image-only scans, run OCR first."
        )
    if len(chunks) > 4000:
        raise DocumentError("Too many passages. Split the document into smaller files.")
    return kind, pages, chunks


def page_png(data, number):
    with _pdf_lock, pymupdf.open(stream=data, filetype="pdf") as pdf:
        page = pdf[number - 1]
        zoom = min(2, 1800 / max(page.rect.width, page.rect.height, 1))
        return page.get_pixmap(matrix=pymupdf.Matrix(zoom, zoom)).tobytes("png")
