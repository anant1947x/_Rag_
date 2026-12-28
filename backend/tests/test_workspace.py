import json
from io import BytesIO

import httpx
import pytest
from docx import Document
from fastapi.testclient import TestClient
from reportlab.pdfgen.canvas import Canvas

import gemini
import store
from main import app


@pytest.fixture
def client(tmp_path, monkeypatch):
    monkeypatch.setattr(store, "DB", tmp_path / "test.sqlite")
    monkeypatch.setattr(gemini, "ENV", tmp_path / ".env")
    monkeypatch.delenv("GEMINI_API_KEY", raising=False)
    monkeypatch.delenv("GEMINI_MODEL", raising=False)
    with TestClient(app) as test:
        yield test


def sample_pdf():
    output = BytesIO()
    pdf = Canvas(output)
    for sentence in [
        "North Pier ferry departs at noon.",
        "A greenhouse roof uses violet glass for shade.",
    ]:
        pdf.drawString(64, 730, sentence)
        pdf.showPage()
    pdf.save()
    return output.getvalue()


def upload(client, name, data):
    response = client.post("/api/documents", files={"file": (name, data)})
    assert response.status_code == 200, response.text
    return response.json()


def ask(client, docs, question, chat_id=None, local=False):
    response = client.post(
        "/api/ask",
        json={
            "selected": [doc["id"] for doc in docs],
            "question": question,
            "chat_id": chat_id,
            "local": local,
        },
    )
    assert response.status_code == 200
    return [json.loads(line) for line in response.iter_lines()]


def test_local_pdf_history_and_deletion(client):
    data = sample_pdf()
    pdf = upload(client, "notes.pdf", data)
    assert upload(client, "renamed.pdf", data)["duplicate"]
    assert pdf["pages"] == 2
    other = upload(client, "extra.txt", b"The greenhouse roof costs 215 credits.")
    result = ask(client, [pdf], "What color glass is in the greenhouse roof?")[-1]
    assert result["mode"] == "local"
    assert result["sources"][0]["page"] == 2
    assert {s["doc"] for s in result["sources"]} == {pdf["id"]}
    path = f"/api/documents/{pdf['id']}"
    assert client.get(path + "/pages/2").content.startswith(b"\x89PNG")
    assert client.get(path + "/pages/3").status_code == 404
    chat = "/api/chats/" + result["chat_id"]
    store.init()
    assert client.get(chat).json()["turns"][0]["sources"] == result["sources"]
    assert client.delete(path).is_success
    assert not client.get(chat).json()["turns"][0]["sources"]
    assert not client.get(chat).json()["selected"]
    assert client.delete(chat).is_success
    assert client.get(chat).status_code == 404
    assert client.get("/api/workspace").json()["documents"][0]["id"] == other["id"]


def test_word_and_text_comparison(client):
    doc = Document()
    doc.add_paragraph("Eagle migration study.")
    doc.add_table(rows=1, cols=2).cell(0, 0).text = "Autumn"
    out = BytesIO()
    doc.save(out)
    word = upload(client, "birds.docx", out.getvalue())
    note = upload(client, "crops.txt", b"Seed potatoes grow underground.")
    result = ask(client, [word, note], "Compare the main points.")[-1]
    assert {s["kind"] for s in result["sources"]} == {"docx", "txt"}
    assert any("Autumn" in s["text"] for s in result["sources"])


def test_gemini_with_simulated_http_stream(client, monkeypatch):
    transcript = []

    def transport(request):
        transcript.append(json.loads(request.content))
        assert request.headers["x-goog-api-key"] == "test-only"
        if request.url.path.endswith(":generateContent"):
            return httpx.Response(
                200,
                json={
                    "candidates": [
                        {"content": {"parts": [{"text": "greenhouse glass"}]}}
                    ]
                },
            )
        lines = []
        for token in ["Violet", " glass [1] [99]."]:
            candidate = {"content": {"parts": [{"text": token}]}}
            if "glass" in token:
                candidate["finishReason"] = "STOP"
            lines.append("data: " + json.dumps({"candidates": [candidate]}) + "\n\n")
        return httpx.Response(200, text="".join(lines))

    pdf = upload(client, "notes.pdf", sample_pdf())
    assert not client.get("/api/workspace").json()["configured"]
    gemini.ENV.write_text("GEMINI_API_KEY=test-only\n")
    assert client.get("/api/workspace").json()["configured"]
    assert "test-only" not in client.get("/api/workspace").text
    original = httpx.Client
    monkeypatch.setattr(
        httpx,
        "Client",
        lambda **kw: original(transport=httpx.MockTransport(transport), **kw),
    )
    result = ask(client, [pdf], "What color glass is in the greenhouse?")
    assert sum(e["type"] == "token" for e in result) == 2
    assert "[1]" in result[-1]["answer"] and "[99]" not in result[-1]["answer"]
    assert (
        ask(client, [pdf], "What is it used for?", result[-1]["chat_id"])[-1]["mode"]
        == "gemini"
    )
    assert len(transcript) == 3
    assert "Violet" in str(transcript[1])
    assert ask(client, [pdf], "What glass?", local=True)[-1]["mode"] == "local"
    assert len(transcript) == 3


def test_invalid_inputs_and_origin(client):
    for name, data in [
        ("a.exe", b"abc"),
        ("a.pdf", b"bad"),
        ("a.docx", b"bad"),
        ("a.txt", b" "),
    ]:
        assert (
            client.post("/api/documents", files={"file": (name, data)}).status_code
            == 422
        )
    assert (
        client.get(
            "/api/workspace", headers={"origin": "https://unrelated.example"}
        ).status_code
        == 403
    )
    assert (
        client.post(
            "/api/ask", json={"question": "Question", "selected": []}
        ).status_code
        == 422
    )
    assert gemini.validate_citations("Uncited assertion [83].", []) == gemini.FALLBACK


def test_history_stops_at_a_change_in_selected_files(client):
    a = upload(client, "ferry.txt", b"The ferry leaves at noon.")
    b = upload(client, "port.txt", b"The port closes at night.")
    first = ask(client, [a], "When does the ferry leave?")[-1]
    chat_id = first["chat_id"]
    assert store.history(chat_id, [a["id"]])
    assert not store.history(chat_id, [b["id"]])
    ask(client, [b], "When does the port close?", chat_id)
    assert not store.history(chat_id, [a["id"]])
    assert len(store.history(chat_id, [b["id"]])) == 1


def test_long_summary_covers_the_document(client):
    from retrieval import search

    output = BytesIO()
    pdf = Canvas(output)
    for n in range(32):
        pdf.drawString(64, 730, f"Project update {n}. We reviewed the transport plan.")
        pdf.showPage()
    pdf.save()
    doc = upload(client, "updates.pdf", output.getvalue())
    sources = search([doc["id"]], ["What is this document about?"])
    assert {(source["page"] - 1) // 4 for source in sources} == set(range(8))


def test_api_errors_are_recoverable_and_do_not_save_partial_chats(client, monkeypatch):
    doc = upload(client, "story.txt", b"The lost city was discovered in 1948.")
    gemini.ENV.write_text("GEMINI_API_KEY=mock-secret\n")
    original = httpx.Client
    mock = httpx.MockTransport(lambda _: httpx.Response(429, text="mock-secret"))
    monkeypatch.setattr(httpx, "Client", lambda **kw: original(transport=mock, **kw))
    response = ask(client, [doc], "When was the lost city discovered?")
    assert response[-1]["type"] == "error"
    assert "quota" in response[-1]["message"]
    assert "mock-secret" not in str(response)
    assert not client.get("/api/workspace").json()["chats"]
    assert ask(client, [doc], "When was the lost city discovered?", local=True)[-1][
        "sources"
    ]
