# Notes

## 2026-10-22 — Phase 0 bootstrap

- New repository created at `/home/shady/jarvis-whiteboard-demo`.
- Required model `qwen3.5:4b` is installed in Ollama; no model was downloaded.
- Reference repository commits and spike findings are recorded in `PHASE0_REPORT.md`.
- Renderer packages: `@excalidraw/excalidraw@0.18.0`, `@excalidraw/mermaid-to-excalidraw@2.3.0`; current API is `parseMermaidToExcalidraw` followed by `convertToExcalidrawElements`.
- Mermaid preserves logical vertex IDs and arrow endpoint bindings. Browser-level customData/copy-paste/manual-arrow tests remain pending because no browser surface was available.
- Ollama supports JSON Schema via `/api/generate` and exposes `think: false`; qwen3.5:4b returned valid JSON but semantic field accuracy was only partial on the three Egyptian Arabic mixed commands.
- QwenCleo v0.2.1 was installed only into `spikes/asr/.venv` with `--no-deps`; import is blocked by missing numpy/Torch dependencies. Global CPU-only Torch was not modified.
- ffmpeg conversion to 16 kHz mono WAV passed.

## 2026-10-22 — Phase 0.5 browser validation

- Added disposable renderer validation panel with generate/regenerate, TD/LR switch, Arabic test, clear AI, and scene logging controls.
- Chrome 155 headless CDP runtime test found the original `end` Mermaid node ID was reserved syntax; renamed it to `finish`.
- `convertToExcalidrawElements` randomizes IDs. Added deterministic post-normalization IDs (`jv-node-*`, `jv-edge-*`) and rewrote binding references.
- Headless tests: 23 AI elements generated; customData survived JSON serialization; synthetic manual rectangle survived regeneration; synthetic bound arrow retained bindings after regeneration.
- TD selected over LR for loop clarity. Arabic `إنشاء المستخدم` parsed/rendered; long English labels wrap aggressively at 20 px.
- Offline regeneration after initial load passed. AI updates use `captureUpdate: NEVER`; real pointer-drawn Ctrl+Z remains a manual confirmation.

## 2026-10-22 — Phase 1 production scaffold

- Frontend: React `18.3.1`, Vite `5.4.10`, TypeScript `5.6.3`, npm `11.13.0`.
- Backend: Python `3.12.13` isolated at `backend/.venv`, FastAPI `0.115.6`, Pydantic `2.10.5`, uvicorn `0.34.0`, pytest `8.3.4`.
- Added the minimal `/api/health` FastAPI router/model, typed frontend `getHealth()` service, Vite `/api` proxy, and plain Phase 1 status UI.
- Backend tests pass and frontend production build passes.
- Port 8000 was occupied by an unrelated nginx service in this environment. Proxy verification was run against FastAPI on temporary port 8001, then the committed Vite config was restored to the required `127.0.0.1:8000` target.
- No Phase 2 dependencies or functionality were added.

## 2026-10-23 — Phase 2 production whiteboard

- Installed `@excalidraw/excalidraw@0.18.0` in the production `frontend/` package.
- Replaced the Phase 1 status screen with a full-height Excalidraw canvas and Jarvis / Voice-to-Whiteboard Demo top bar.
- Added a live backend Connected / Disconnected indicator using `/api/health`.
- Standardized the FastAPI server and Vite proxy on port `8001` because port `8000` is occupied by nginx in this environment.
- Mermaid, diagram generation, voice input, and AI graph behavior remain outside this phase.

## 2026-10-23 — Phase 2 acceptance closeout

- Added localStorage persistence under `jarvis-whiteboard-board-v1` with a 300 ms debounce and filtering of deleted elements.
- Missing storage and corrupt JSON both load as an empty board without crashing.
- Added a confirmation-gated Clear Board action that clears the visible scene and saved data.
- Headless browser evidence: a real rectangle, text element, and arrow produced three saved elements; all three survived reload. Corrupt storage left the Excalidraw surface usable. Clear Board removed saved data while leaving the surface mounted.
- Toolbar sanity evidence: selection, rectangle, diamond, ellipse, arrow, free draw, and text controls are present.
- Delete-after-reload and Ctrl+Z / Ctrl+Shift+Z were not claimed from headless key/selection automation; manual confirmation remains required for those interactions.
- Cold-load network inspection requested only local Vite modules, local Excalidraw CSS/fonts, the local `/api/health` endpoint, and inline `data:image/svg+xml` assets; no remote font, JavaScript, or image host was requested.

## 2026-10-23 — Phase 3 graph renderer

- Installed and pinned `@excalidraw/mermaid-to-excalidraw@2.3.0` alongside Excalidraw `0.18.0`.
- Added temporary frontend-owned canonical Graph types, defensive validation, the User Onboarding demo graph, and deterministic `graphToMermaid` conversion with TD layout, safe labels, Yes/No labels, and a back edge.
- Added `MermaidRenderer`: validate → Mermaid parse → Excalidraw conversion → stable IDs → `customData` metadata. Node IDs use `jv-node-<nodeId>` and edge IDs use `jv-edge-<edgeId>`.
- Production Generate Demo Diagram renders 23 managed elements. Browser evidence showed 7 stable node IDs, 7 stable edge IDs, all expected labels/shapes, and a visible loop edge.
- Manual rectangle preservation passed across generation and regeneration: one manual element remained while the managed set stayed at 23 elements with no duplicates.
- Reload passed with both the manual rectangle and 23 Jarvis elements restored from the existing board storage. Invalid graph input was rejected before rendering and left the existing scene untouched.
- Generated content is scrolled into view after rendering. Manual repositioning of Jarvis-managed nodes may be reset on regeneration.
- Frontend TypeScript and production build pass; backend tests remain green. No Phase 4 or AI functionality was added.

## 2026-10-23 — Phase 4 backend graph engine

- Python/Pydantic is now the canonical Graph authority. Models contain meaning only: nodes, edges, labels, types, version, title, and monotonic `next_node` / `next_edge` counters.
- Backend-created IDs use `n1`, `n2`, … and `e1`, `e2`, …; deleted IDs are never reused. Operation-created labels are whitespace-normalized and deterministically truncated to 40 characters.
- Added structured hard-error validation and non-blocking warnings for reachability and incomplete decision branches. Graphs are capped at 25 nodes.
- Reference matching order is exact ID, exact normalized label, then deterministic fuzzy matching. Normalization lowercases English, removes punctuation/Arabic diacritics, normalizes Arabic letter variants, and applies the small `backend/data/transliteration.json` map without changing stored labels.
- Fuzzy resolution uses a `0.60` threshold and a `0.08` ambiguity margin. Close candidates return `ambiguous` rather than being guessed.
- Implemented `add_step`, `insert_between`, `connect`, `disconnect`, `rename`, `remove`, and `set_edge_label`. Batches operate on a deep copy and return the original graph unchanged if any operation or final validation fails.
- `remove` with reconnection creates all deterministic predecessor/successor combinations while avoiding duplicates. Existing edge labels are preserved where a deterministic splice/reconnect permits it.
- Back edges are derived using DFS and never stored as a special edge type. The onboarding `No` edge and the prepared `Failed` profile loop are detected.
- Added `POST /api/graph/apply`; direct FastAPI and Vite-proxy calls both returned an applied graph. No AI endpoint or client exists.
- `backend/.venv/bin/python shared/generate_schema.py` exports `shared/graph.schema.json` and regenerates `frontend/src/graph/types.ts` with a generated-file header.
- Backend suite: 23 tests passed. Frontend TypeScript and production build passed, and the Phase 3 browser renderer still produced 23 managed elements with the same seven stable node IDs.
- Known limitations: fuzzy matching is an initial heuristic and the transliteration dictionary is intentionally small; parallel-edge operations require future edge-specific references when ambiguity exists.
