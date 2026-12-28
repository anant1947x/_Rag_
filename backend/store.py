"""A single local library. Each upload or completed exchange commits atomically."""

import hashlib
import json
import sqlite3
import time
from contextlib import contextmanager
from pathlib import Path
from uuid import uuid4

from fastapi import HTTPException

import documents
from embeddings import embed

DB = Path(__file__).parent / "data" / "folio.sqlite3"
METADATA = "id, name, kind, size, pages, skipped"


@contextmanager
def connect():
    db = sqlite3.connect(DB, timeout=10)
    db.row_factory = sqlite3.Row
    db.execute("PRAGMA foreign_keys=ON")
    try:
        with db:
            yield db
    finally:
        db.close()


def init():
    DB.parent.mkdir(exist_ok=True, parents=True)
    with connect() as db:
        db.executescript("""
            PRAGMA journal_mode=WAL;
            CREATE TABLE IF NOT EXISTS documents(
                id TEXT PRIMARY KEY, name TEXT, kind TEXT, size INTEGER, pages INTEGER,
                skipped INTEGER, digest TEXT UNIQUE, original BLOB, vectors BLOB
            );
            CREATE TABLE IF NOT EXISTS chunks(
                id INTEGER PRIMARY KEY AUTOINCREMENT, doc TEXT REFERENCES documents ON DELETE CASCADE,
                page INTEGER, text TEXT
            );
            CREATE INDEX IF NOT EXISTS by_doc ON chunks(doc, id);
            CREATE TABLE IF NOT EXISTS chats(
                id TEXT PRIMARY KEY, title TEXT, selected TEXT, updated INTEGER
            );
            CREATE TABLE IF NOT EXISTS turns(
                id INTEGER PRIMARY KEY, chat TEXT REFERENCES chats ON DELETE CASCADE,
                question TEXT, answer TEXT, sources TEXT, mode TEXT, scope TEXT
            );
            CREATE INDEX IF NOT EXISTS by_chat ON turns(chat, id);
        """)


def library():
    with connect() as db:
        docs = db.execute(f"SELECT {METADATA} FROM documents ORDER BY rowid DESC")
        chats = db.execute("SELECT id, title FROM chats ORDER BY updated DESC")
        return {"documents": [dict(d) for d in docs], "chats": [dict(c) for c in chats]}


def add_document(name, data):
    digest = hashlib.sha256(data).hexdigest()

    def existing(db):
        return db.execute(
            f"SELECT {METADATA} FROM documents WHERE digest=?", (digest,)
        ).fetchone()

    with connect() as db:
        duplicate = existing(db)
        if duplicate:
            return {**duplicate, "duplicate": True}
    kind, pages, chunks = documents.extract(name, data)
    vectors = embed([text for _, text in chunks]).tobytes()
    doc_id = uuid4().hex
    with connect() as db:
        result = db.execute(
            """INSERT INTO documents VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
               ON CONFLICT(digest) DO NOTHING""",
            (
                doc_id,
                name,
                kind,
                len(data),
                len(pages),
                pages.count(""),
                digest,
                data if kind == "pdf" else None,
                vectors,
            ),
        )
        if result.rowcount:
            db.executemany(
                "INSERT INTO chunks(doc, page, text) VALUES (?, ?, ?)",
                [(doc_id, n, text) for n, text in chunks],
            )
        return {**existing(db), "duplicate": not result.rowcount}


def remove_document(doc_id):
    with connect() as db:
        if not db.execute("DELETE FROM documents WHERE id=?", (doc_id,)).rowcount:
            raise HTTPException(404, "Document already removed.")
        for chat in db.execute("SELECT id, selected FROM chats").fetchall():
            scope = json.loads(chat["selected"])
            if doc_id in scope:
                scope.remove(doc_id)
                db.execute(
                    "UPDATE chats SET selected=? WHERE id=?",
                    (json.dumps(scope), chat["id"]),
                )


def require_chat(db, chat_id):
    row = db.execute("SELECT * FROM chats WHERE id=?", (chat_id,)).fetchone()
    if not row:
        raise HTTPException(404, "Conversation no longer available.")
    return row


def chat_detail(chat_id):
    with connect() as db:
        chat = require_chat(db, chat_id)
        turns = []
        for row in db.execute(
            "SELECT * FROM turns WHERE chat=? ORDER BY id", (chat_id,)
        ):
            # Only keep references to passages, so deleted sources can't be reopened.
            sources = []
            for number, chunk in enumerate(json.loads(row["sources"]), 1):
                source = db.execute(
                    """
                    SELECT c.id, c.doc, c.page, c.text, d.kind, d.name
                    FROM chunks c JOIN documents d ON d.id=c.doc WHERE c.id=?
                """,
                    (chunk,),
                ).fetchone()
                if source:
                    sources.append({**source, "number": number})
            turns.append(
                {
                    "question": row["question"],
                    "answer": row["answer"],
                    "mode": row["mode"],
                    "sources": sources,
                }
            )
        return {
            "id": chat_id,
            "title": chat["title"],
            "selected": json.loads(chat["selected"]),
            "turns": turns,
        }


def history(chat_id, selected):
    if not chat_id:
        return []
    with connect() as db:
        require_chat(db, chat_id)
        rows = db.execute(
            "SELECT question, answer, scope FROM turns WHERE chat=? ORDER BY id DESC LIMIT 3",
            (chat_id,),
        )
        recent = []
        for row in rows:
            if sorted(selected) != sorted(json.loads(row["scope"])):
                break
            recent.append(
                {"question": row["question"][:800], "answer": row["answer"][:1200]}
            )
        return recent[::-1]


def save_turn(chat_id, selected, question, answer, sources, mode):
    now = time.time_ns()
    scope = json.dumps(selected)
    with connect() as db:
        db.execute("BEGIN IMMEDIATE")
        if any(
            not db.execute("SELECT 1 FROM documents WHERE id=?", (doc,)).fetchone()
            for doc in selected
        ):
            raise HTTPException(
                409, "A source was removed. Reselect your documents and try again."
            )
        if chat_id:
            require_chat(db, chat_id)
            db.execute(
                "UPDATE chats SET selected=?, updated=? WHERE id=?",
                (scope, now, chat_id),
            )
        else:
            chat_id = uuid4().hex
            title = " ".join(question.split())[:68]
            db.execute(
                "INSERT INTO chats VALUES (?, ?, ?, ?)", (chat_id, title, scope, now)
            )
        db.execute(
            "INSERT INTO turns(chat, question, answer, sources, mode, scope) VALUES (?,?,?,?,?,?)",
            (
                chat_id,
                question,
                answer,
                json.dumps([s["id"] for s in sources]),
                mode,
                scope,
            ),
        )
    return chat_id
