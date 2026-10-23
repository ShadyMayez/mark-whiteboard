# Jarvis Voice-to-Whiteboard Demo

Current status: **Phase 3 — deterministic graph rendering**.

This is a local demo. Phase 0 technical spikes remain under `spikes/`; the real application now begins under `frontend/`, `backend/`, and `shared/`.

## Structure

- `frontend/` — real React + TypeScript + Vite application
- `backend/` — real FastAPI application
- `shared/` — future Pydantic-to-TypeScript schema boundary
- `spikes/` — disposable Phase 0 validation code
- `_references/` — ignored upstream source checkouts

The production frontend embeds Excalidraw for manual editing and can render a hard-coded canonical Graph into an editable onboarding flowchart. There is still no LLM interpretation, voice input, or ASR.

## Run the backend

```bash
cd backend
source .venv/bin/activate
uvicorn main:app --reload --host 127.0.0.1 --port 8001
```

## Run the frontend

```bash
cd frontend
npm install
npm run dev
```

The frontend calls `/api/health`; Vite proxies that path to `http://127.0.0.1:8001`.

The manual board is persisted in browser localStorage under `jarvis-whiteboard-board-v1`. Changes are saved with a short debounce, and the top-bar Clear Board action requires confirmation before removing the saved scene.

Use Generate Demo Diagram to render the deterministic User Onboarding graph. Regeneration replaces only Jarvis-managed elements and preserves manual elements. Manual repositioning of generated nodes may be reset by a later regeneration.

For the remaining manual interaction check, draw a rectangle, press Ctrl+Z, then press Ctrl+Shift+Z (or use the Excalidraw Undo and Redo buttons) and confirm the rectangle disappears and returns.

## Test the backend

```bash
cd backend
source .venv/bin/activate
pytest
```

## Run the spikes

```bash
cd spikes/renderer && npm install && npm run dev
python spikes/llm/ollama_spike.py
source spikes/asr/.venv/bin/activate  # after the ASR environment is created
python spikes/asr/check_install.py
```

Reference repositories live under `_references/` and are intentionally ignored by Git.
