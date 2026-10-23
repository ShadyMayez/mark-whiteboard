# Jarvis Voice-to-Whiteboard Demo

Current status: **Renderer + multi-workflow refactor complete; ASR remains an explicit transcript-review flow**.

This is a local demo. Phase 0 technical spikes remain under `spikes/`; the real application now begins under `frontend/`, `backend/`, and `shared/`.

## Structure

- `frontend/` — real React + TypeScript + Vite application
- `backend/` — real FastAPI application
- `shared/` — future Pydantic-to-TypeScript schema boundary
- `spikes/` — disposable Phase 0 validation code
- `_references/` — ignored upstream source checkouts

The Python backend owns canonical graph meaning, validation, reference resolution, ID creation, deterministic graph edits, and lightweight workflow routing. The local `qwen3.5:4b` model converts typed Egyptian Arabic, Arabic, English, and mixed-language workflow instructions into structured plans; it is used as a router fallback only when title/summary/node-label matching is uncertain. The deterministic graph engine remains the only code that mutates graphs. The frontend renders canonical graphs with Dagre into editable Excalidraw diagrams.

Typed Egyptian Arabic, Arabic, and English commands now flow from the command box through `/api/interpret` into the local planner and back into the editable Excalidraw workflow. Phase 7 adds the microphone/MediaRecorder and transcript-review UI plus `/api/transcribe`; the isolated QwenCleo runtime remains blocked by the large CUDA Torch wheel download on this 4 GB GPU machine. Voice transcripts are never executed automatically, and no ASR provider is advertised as ready until the isolated Torch/CUDA gate and real microphone fixtures pass.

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

The workspace is persisted in browser localStorage under `jarvis-whiteboard-workspace-v4`. Sessions are the top-level boards; each session can contain multiple independent workflows rendered side-by-side on the same Excalidraw canvas. Existing v3/v2/v1 data is migrated into one session. Changes are saved with a short debounce, and `Clear Workflow` requires confirmation before clearing only the selected workflow.

The production renderer is Dagre-based with dynamic 16 px label sizing, explicit top-to-bottom routing, solid forward edges, and dashed exterior back edges. Regeneration replaces only Jarvis-managed elements and preserves manual elements. Manual repositioning of generated nodes may be reset by a later regeneration. Mermaid conversion remains in the source tree as a fallback/reference path.

The deterministic backend endpoint `POST /api/graph/apply` accepts a graph and a batch of high-level operations. The batch is atomic: any failed operation returns the original graph unchanged.

`POST /api/interpret` accepts a typed transcript plus the current canonical graph and returns an applied graph, a clarification question, or a rejection. It is stateless and uses local Ollama only. Run the explicit live-model evaluation separately from the normal test suite:

```bash
backend/.venv/bin/python backend/eval/run_eval.py
```

The Phase 5 structural evaluation passed 21 of 23 cases (91.3%).

Phase 6 demo sequence:

1. Type the User Onboarding creation command and click Run Jarvis.
2. Type the Customer Profile insertion command; the existing workflow updates.
3. Type the Failed-profile loop command; the labeled back edge appears.
4. Use Undo AI Change to step backward through graph changes while preserving manual drawings.

The canonical graph and up to 20 AI history versions persist independently per workflow under workspace v4. Prompt routing first selects an existing workflow in the active session when its title, summary, or node labels clearly match; unrelated commands default to a new workflow in that session, while clarification is reserved for genuinely ambiguous existing matches.

Regenerate the shared graph schema and frontend types after changing the Pydantic graph models:

```bash
backend/.venv/bin/python shared/generate_schema.py
```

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
