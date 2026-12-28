# Folio

I built Folio to make it easier to find answers in my documents. You can upload PDF, DOCX and TXT files, ask a question and see where the answer came from.

Say you have two versions of a project report. Select both files and ask, “What changed in the timeline?” You can click a citation to read the exact passage. If it’s a PDF, Folio opens the page for you.

## What you can do

- Search one file or compare several files.
- Ask follow-up questions in the same chat.
- Get a summary or find the main points in a document.
- Open an old chat and continue where you left off.

## How to run it

You’ll need [uv](https://docs.astral.sh/uv/) and [Node.js](https://nodejs.org/) 22.12 or later with npm. The start script uses Python 3.12.

On macOS or Linux, run these commands in your terminal.

```sh
git clone https://github.com/anant1947x/_Rag_.git
cd _Rag_
./start.sh
```

The first run installs the packages and downloads the search model. It’s about 90 MB.

Open [Folio](http://127.0.0.1:8000) in your browser. Keep the terminal open while you use the app. Press Ctrl+C to stop it.

## How to add your Gemini key

You can search your files without an API key. Folio will show you the matching passages. To get written answers and summaries, add your Gemini API key.

1. Open `backend/.env`. The start script creates this file for you.
2. Add your key after the equals sign and save the file.

   ```dotenv
   GEMINI_API_KEY=your_key_here
   ```

3. Refresh the page. If you’re still in local search mode, open **Settings** and select **Gemini Flash**.

You can change the model with `GEMINI_MODEL` in the same file. Keep your key private. Git ignores `backend/.env`.

## How it works

Folio uses retrieval-augmented generation (RAG). The app looks for relevant text in your files before it asks Gemini to answer.

1. FastAPI receives the file. PyMuPDF reads PDFs and python-docx reads Word documents.
2. LangChain splits the text into smaller passages and keeps track of the page or section.
3. MiniLM turns each passage into a list of numbers called an embedding. This helps Folio find similar ideas even when you use different words.
4. FAISS searches the files you selected. Folio also checks for exact words and numbers.
5. In Gemini mode, Folio sends the relevant passages along with your question to Gemini. The answer appears as it’s written, with links to the sources.

I used React, TypeScript, Vite and Tailwind CSS for the interface. SQLite stores the passages, embeddings and chat history so you can come back later.

## Where your data goes

Folio runs on your computer. It saves your library and chats in `backend/data/`. Local search works offline after setup.

In Gemini mode, Google receives your question, the matching passages and their file names. For follow-up questions, Folio can also send up to three recent exchanges from the same set of files.

## Things to keep in mind

- You can select up to 30 files at a time. Each file can be up to 25 MB.
- Scanned PDFs need readable text. Run OCR first if the pages are just images.
- Summaries use selected passages. Check the cited pages if a detail matters.

## Check the project

From the project folder, run these commands.

```sh
(cd backend && uv run pytest -q)
(cd frontend && npm run build)
```

The tests use a temporary database and a simulated Gemini response. You don’t need an API key to run them.
