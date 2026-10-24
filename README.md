# Friday Voice-to-Whiteboard Demo

Current status: **Phase 8 — Voice-controlled multi-workflow whiteboard**.

This is a local demo. Phase 0 technical spikes remain under `spikes/`; the real application now begins under `frontend/`, `backend/`, and `shared/`.

## Structure

- `frontend/` — real React + TypeScript + Vite application
- `backend/` — real FastAPI application
- `shared/` — future Pydantic-to-TypeScript schema boundary
- `spikes/` — disposable Phase 0 validation code
- `_references/` — ignored upstream source checkouts

The Python backend owns canonical graph meaning, validation, reference resolution, ID creation, deterministic graph edits, and lightweight workflow routing. The local `qwen3.5:4b` model converts typed Egyptian Arabic, Arabic, English, and mixed-language workflow instructions into structured plans; it is used as a router fallback only when title/summary/node-label matching is uncertain. The deterministic graph engine remains the only code that mutates graphs. The frontend renders canonical graphs with Dagre into editable Excalidraw diagrams.

Typed and spoken Egyptian Arabic, Arabic, English, and mixed-language commands flow through deterministic Friday command parsing, workflow routing, `/api/interpret`, and the local planner into the editable Excalidraw workflow. Friday mode uses local sherpa-onnx WebAssembly keyword spotting while idle and Silero VAD to capture only the command after `Friday`. One initial **Enable Friday** click grants microphone access; afterward VAD ends each command automatically after about one second of silence and the existing Qwen3-ASR service receives one 16 kHz WAV. Qwen ASR never runs while waiting for the wake word. Raw ASR transcripts and parsed commands stay visible, and click-to-record remains available as a fallback when Friday mode is disabled.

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

Friday needs no account, API key, cloud registration, or custom model training. The repository includes the local sherpa-onnx KWS model pack, Friday keyword configuration, and Silero VAD assets under `frontend/public/wakeword/`; Vite bundles the installed ONNX Runtime module and WASM binary. Optional development tuning lives in `frontend/.env.example`; the defaults are keyword score `1.0`, keyword threshold `0.25`, endpoint silence `1000 ms`, pre-roll `300 ms`, and maximum command length `40000 ms`.

To verify that the committed model pack and Friday tokens initialize together without a microphone, run `npm run verify:friday-kws` in `frontend/`.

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

1. Type the User Onboarding creation command and click Run Friday.
2. Type the Customer Profile insertion command; the existing workflow updates.
3. Type the Failed-profile loop command; the labeled back edge appears.
4. Use Undo AI Change to step backward through graph changes while preserving manual drawings.

The canonical graph and up to 20 AI history versions persist independently per workflow under workspace v4. Prompt routing first selects an existing workflow in the active session when its title, summary, or node labels clearly match; unrelated commands default to a new workflow in that session, while clarification is reserved for genuinely ambiguous existing matches.

## Phase 8 voice workflow pipeline

- `POST /api/commands/parse` extracts text after `Friday`, `Fridy`, `فرايدي`, `فرايداي`, or `فرايدى` (including small ASR spelling errors) and trims only exact end markers near the transcript end: `End`, `إند`, `اند`, `انتهى`, `انتهي`, `Finish`, or `Stop`.
- Missing markers fall back safely to the available transcript; marker-only input produces clarification instead of mutating a graph.
- Voice commands route to an existing workflow, a new workflow, or clickable clarification candidates using the same deterministic routing and graph planner as typed commands.
- Voice updates preserve manual drawings and use the same workflow-scoped AI undo as typed updates.
- `Enable Friday` loads the local sherpa-onnx KWS worker, opens one microphone stream, and starts one Silero VAD AudioWorklet. VAD supplies 16 kHz PCM frames to KWS while waiting and returns the completed command segment after wake.
- Idle audio stays in the browser and is processed only by sherpa-onnx KWS plus Silero VAD. On `Friday`, KWS is suspended and reset, the wake utterance is discarded, and the next speech segment is encoded as a WAV for the existing `/api/transcribe` path after 1000 ms of silence.
- The explicit state machine is `disabled → initializing → waiting → wake_detected → listening_command → transcribing → routing → understanding → updating → waiting`, with clarification, error, and cleanup paths. Disable/unmount terminates the KWS worker, destroys VAD, closes the AudioContext, and stops every microphone track.
- Friday works only while this web application is open, active enough for the browser to run it, and has microphone permission. It does not operate after the browser closes, the computer sleeps, or the OS suspends the page; system-wide listening would require a native background service.
- `Friday End` / `Friday Stop` parsing remains only as backward-compatible fallback for manual recordings and typed commands; Friday wake mode does not require an end phrase.
- The UI reports wake-to-listening handoff, captured audio duration, endpoint delay, ASR, planner, render, and total latency when a real command completes.
- The wake engine is `sherpa-onnx-kws-zipformer-zh-en-3M-2025-12-20` (3M, chunk-16) through local WebAssembly. `Friday` was encoded by the official `sherpa-onnx-cli text2token` utility as `F R AY1 D IY0`; score is `1.0` and threshold is `0.25`.
- Live Friday accuracy (`20` attempts), false-trigger observation, and acoustic latency require real microphone testing and are not fabricated by the automated suite.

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
