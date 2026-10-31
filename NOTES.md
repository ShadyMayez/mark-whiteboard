# Notes

## 2026-10-24 — Local sherpa-onnx Friday wake word

- Removed Picovoice/Porcupine/Cobra, the AccessKey requirement, the `.ppn` requirement, and all Picovoice packages and assets.
- Selected the current official `sherpa-onnx-kws-zipformer-zh-en-3M-2025-12-20` 3M Chinese/English KWS model, chunk-16. The locally packaged model is 13.1 MB and runs through `@sherpaw/kws@0.3.0` WebAssembly in a Worker.
- Generated the custom keyword with the official `sherpa-onnx-cli text2token` command using `phone+ppinyin`, the model's `tokens.txt`, and `en.phone`: `F R AY1 D IY0 :1.0 #0.25 @FRIDAY`. Runtime `keywordsScore=1.0`, `keywordsThreshold=0.25`, and `maxActivePaths=4` preserve the documented defaults.
- Added `@ricky0123/vad-web@0.0.31` with the bundled Silero VAD v5 model. One persistent microphone stream and one AudioWorklet supply 16 kHz frames to sherpa KWS while waiting, then VAD returns the post-wake command after 1000 ms silence with 300 ms pre-roll.
- Serialized VAD frames through one KWS worker request at a time. Wake/disable invalidates queued frames and suppresses expected late completions, preventing the prior `Keyword spotter has been disposed` race.
- The Friday wake segment is discarded before command submission. The existing `/api/transcribe` Qwen3-ASR-0.6B path, workflow router, planner, graph engine, and Dagre renderer are unchanged.
- Added the requested clarification state and automatic recovery to waiting after command success, no-speech timeout, and downstream errors. Disable/unmount disposes KWS/VAD, closes the AudioContext, and stops microphone tracks.
- Model, keyword, and VAD assets are self-hosted under `frontend/public/wakeword`; Vite bundles ONNX Runtime's module and WASM binary from the installed package. Wake detection requires no runtime network, account, API key, company email, or cloud registration. Friday works only while the workspace page remains open with microphone permission.
- Automated verification: frontend `12 passed`, TypeScript passed, backend `57 passed`, and the production Vite build passed. The committed Node verification script loaded the exact local model plus Friday token configuration in about 2.6 seconds. Browser smoke reached the explicit microphone-permission error path without console errors; this test browser denies microphone access.
- Live `20`-attempt accuracy, false-trigger observation, two-command hands-free flow, and acoustic latency remain a real-microphone task and are not claimed here.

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

## 2026-10-23 — Phase 5 qwen graph planner

- Added a stateless text-only `POST /api/interpret` pipeline: graph serialization → local Ollama structured plan → schema/plan validation → existing deterministic graph engine. The model never mutates a graph or chooses permanent graph IDs.
- The only LLM used is the already-installed `qwen3.5:4b` through Ollama server `0.40.3`; the CLI also printed its existing client-version warning identifying client `0.24.0`. Requests use JSON Schema output, `think: false`, temperature `0`, seed `7`, a bounded output length, and keep-alive reuse. No model was downloaded.
- The prompt uses short English workflow labels, Egyptian Arabic and transliterated technical vocabulary, explicit operation-field semantics, ambiguous-term guidance, and 11 focused examples. Current graphs are serialized as visible labels and edges only—no Mermaid, coordinates, Excalidraw data, or backend IDs.
- New diagrams use response-local keys which deterministic code maps to `n1`, `n2`, … and `e1`, `e2`, …. Duplicate new-diagram labels and unknown temporary keys are rejected.
- One corrective retry is allowed for invalid model output or deterministic engine rejection. The retry includes the previous output and exact error; two failures return the untouched original graph.
- Final live structural evaluation: 23 meaningful cases, 21 passed, 2 failed, **91.3%**. Average LLM latency was `14,453 ms`, p50 `11,164 ms`, and p95 `24,943 ms`; the first request in the final run took `38,510 ms` and later warm requests were usually about 8–25 seconds.
- The two known misses were an Arabic request to create-and-label a new edge that selected `set_edge_label` before the edge existed, and one ambiguous `verification` reference that was guessed as Email Verification rather than clarified. Synthetic ASR-like cases are not real transcription evidence.
- Live API chaining passed: insert Create Customer Profile, add its Failed back edge, then rename Welcome Message while preserving node ID `n6`. The final rename also passed through the Vite `/api` proxy.
- Normal backend tests do not contact Ollama: 32 tests passed. Direct and proxied health/graph endpoints passed, and frontend TypeScript/production build remained healthy.
- The frontend is not connected to AI, and microphone/ASR/voice behavior remains unimplemented. Work stopped before Phase 6.

## 2026-10-23 — Phase 6 typed Jarvis whiteboard

- Added canonical frontend `Graph` state alongside visual Excalidraw elements. The application now sends the current graph with every typed command to `/api/interpret` and renders the returned graph only after Mermaid conversion succeeds.
- Added `CommandInput` with Arabic/English `dir="auto"` support, Enter-to-run, Shift+Enter newline behavior, disabled duplicate submission while Qwen is running, and visible understanding/rendering states.
- Added versioned `jarvis-whiteboard-board-v2` persistence containing `{ graph, graphHistory, elements }`. History is capped at 20 graph versions. Existing v1 Excalidraw-only storage migrates to v2 with an empty graph and preserved manual elements; corrupt storage starts safely empty.
- Added separate **Undo AI Change** behavior. It restores graph history with `captureUpdate: NEVER` and replaces only Jarvis-managed elements, preserving manual Excalidraw content. Normal Excalidraw Undo/Redo remains separate.
- Clarification, rejection, renderer errors, and network failures leave the graph and canvas unchanged. Successful commands clear the input and show the backend summary. Clear Board clears graph, graph history, Jarvis elements, manual saved elements, and v2 storage after confirmation.
- Browser integration evidence passed on the running app: fresh board creation, Customer Profile insertion, Failed loop, AI undo, and reload restored the User Onboarding title/canonical graph and enabled history. The frontend no longer exposes Generate Demo Diagram in the normal UI.
- Phase 6 quality: backend pytest `32 passed`; frontend TypeScript check passed; production Vite build passed. Phase 5 live metrics remain 21/23 (91.3%).
- Voice input, microphone, ASR, audio endpoints, and Jarvis/End speech parsing were not added. Work stopped before Phase 7.

## 2026-10-23 — Phase 7 Egyptian voice transcription

- Added the Phase 7 boundary without connecting speech to `/api/interpret`: browser MediaRecorder captures a short explicit start/stop recording, `/api/transcribe` converts it with ffmpeg to 16 kHz mono PCM WAV, and a localhost ASR client calls a separate resident service on port `8002`.
- Added an isolated root `asr/.venv` and QwenCleo service scaffold. QwenCleo `0.2.1` was attempted first following its README: Python 3.12 and Torch/Torchaudio `2.5.1` CUDA `cu121` before `qwencleo-asr --no-deps`. The Torch wheel download stalled around 330 MB of 780 MB at roughly 329 kB/s and was cancelled; the isolated environment therefore has no installed Torch or QwenCleo runtime yet. No backend/global Torch, driver, Ollama model, vLLM, or fallback model was changed.
- Hardware check: NVIDIA GeForce GTX 1650, 4096 MiB VRAM, driver `615.78.08`. Ollama was unloaded before ASR setup; no ASR VRAM measurement or simultaneous Ollama+ASR test was possible. QwenCleo is not claimed functional on this machine yet, and no official Qwen3-ASR fallback was attempted because the primary setup blocker has not been exhausted.
- Added microphone UI states (idle, recording pulse, transcribing), permission/error handling, editable transcript insertion into the existing command box, and explicit user review. Recording never invokes `/api/interpret` automatically.
- `/api/transcribe` validates empty/oversized input, safely converts common browser audio via argument-array ffmpeg invocation, cleans temporary files, returns a clear 503 when the local ASR service is unavailable, and is covered by mocked tests. Live empty-audio returned HTTP 400; a valid tone reached the expected HTTP 503 while ASR was unavailable.
- Normal backend tests: `35 passed`; frontend TypeScript passed; production build passed. The microphone button is present in the running frontend and typed Jarvis remains unchanged. No real microphone recordings were available in this run, so the three requested real-audio fixtures, ASR transcript examples, planner-on-ASR evaluation, and transcription latency metrics are pending.
- Phase 7 status is **PARTIAL**: integration foundation and safe UX are complete, but real QwenCleo inference and real microphone fixtures are blocked by the isolated Torch download/runtime setup. Work stops before Phase 8.

## 2026-10-23 — Phase 7 completion attempt

- Retried the upstream-isolated Torch installation exactly as specified (`torch==2.5.1`, `torchaudio==2.5.1`, CUDA `cu121`, ten retries, 120-second timeout). The download stalled again at approximately 576.2 MB of the 780.4 MB Torch wheel after several minutes and was cancelled. `asr/.venv` remains intact and contains only pip; no partial Torch package was imported.
- The required gate therefore cannot be reached safely: Torch/CUDA in the isolated environment was not verified, QwenCleo was not installed or imported, and no model weights were downloaded. No Qwen3-ASR fallback was attempted because the primary runtime never reached the hardware-load decision point.
- No real browser microphone permission or recordings were available in this attempt. Fixture count remains 0; transcript, planner-on-ASR, model-load, and transcription-latency measurements remain pending.
- Phase 7 remains **PARTIAL / NOT READY FOR PHASE 8**. The implemented microphone, transcript-review, `/api/transcribe`, ffmpeg, unavailable-state handling, and typed-Jarvis regression remain covered by the prior results above.

## 2026-10-23 — Phase 6 manual workflow QA

- Manual production QA tested the typed Jarvis flow with a mixed Egyptian Arabic / English onboarding command.
- The generated diagram was visually successful: clean flowchart, process rectangles, decision diamond, Yes/No labels, Account Activation, Send Welcome Message, End, and a visible loop/back-reference. The overall result was readable and convincing.
- Two model-semantic issues were observed: an explicit Start node was not generated (Create Account appeared as the starting ellipse), and the No branch from Verification Successful? returned to Email Verification instead of the requested Create Account.
- These are model-semantic issues, not renderer failures, and are intentionally left for later prompt refinement/final QA. Phase 6 remains accepted.

## 2026-10-23 — Renderer and multi-workflow refactor

- Replaced the production Mermaid layout path with `DagreRenderer` using `@dagrejs/dagre@1.1.5`; `MermaidRenderer` remains available as a fallback/reference implementation.
- Dagre uses top-to-bottom layout with `ranksep: 92`, `nodesep: 72`, `edgesep: 32`, and explicit routed edge points. Forward edges are solid; topology-derived DFS back edges are consistently dashed and routed outside the diagram bounds to their exact canonical targets.
- Added deterministic Canvas `measureText()` sizing at 16 px: process nodes are 160–290 px wide, terminal ellipses 140–260 px, and decision diamonds 210–300 px with extra corner/vertical padding. Labels wrap into complete lines without truncation.
- Stable `jv-node-*` / `jv-edge-*` IDs, bindings, and `customData.jarvis` metadata remain intact. Renderer updates replace only managed elements, preserving manual Excalidraw content.
- Replaced single-board persistence with `jarvis-whiteboard-workspace-v3`: each workflow stores title, deterministic summary, canonical graph, graph history (max 20), and its own Excalidraw elements. Existing v2 and v1 storage migrates into a first `w1` workflow without dropping graph or canvas data.
- Added a compact workflow sidebar with active-card switching, `+ New Workflow`, per-workflow AI undo, and `Clear Workflow` scoped to the active card.
- Added `/api/workflows/route` with deterministic no-workflow/explicit-new/title-summary-node matching (threshold `0.34`, margin `0.12`) and qwen3.5:4b structured-output fallback only for uncertain cases. Invalid model workflow IDs become clarification rather than mutating an arbitrary card.
- Verification: backend `45 passed`; TypeScript check passed; Vite production build passed (large existing Excalidraw/Mermaid chunks remain warnings); live route checks selected `w2` for refund commands and `new_workflow` for explicit new-flow commands. Voice transcription UI and typed Jarvis flow remain intact; no automatic speech execution, wake word, or embeddings were added.

## 2026-10-23 — New-workflow routing default

- Unrelated commands now default to `new_workflow` when there is no meaningful title, summary, or node-label overlap. This is the normal path for introducing a new system; the router no longer asks the user to choose between unrelated cards.
- Clarification remains reserved for genuinely similar existing matches (for example, two workflows sharing the same verification concept). Low-confidence but non-zero overlap can still use the qwen3.5:4b router fallback; invalid returned IDs remain safely rejected.
- Added regression coverage for the WhatsApp/CRM-style unrelated command and verified the live `/api/workflows/route` response is `{"action":"new_workflow","method":"rule"}`.

## 2026-10-23 — Session boards with side-by-side workflows

- Promoted sessions to the workspace top-level with storage key `jarvis-whiteboard-workspace-v4`. A session owns its workflow collection and shared Excalidraw board; v3 workspaces and earlier board formats migrate into one session without losing graphs or drawings.
- Workflows remain independently routable and retain their own graph history, while all workflows in the active session render together on one board. Dagre layouts are tagged with `workflowId` and placed in deterministic horizontal columns beside one another.
- Added session navigation, nested workflow cards, `+ New Session`, and `+ New Workflow` within the active session. Switching sessions loads the complete session board; workflow selection controls command routing and workflow-scoped AI undo.
- Manual Excalidraw elements are preserved at session-board scope, and clearing a workflow removes only that workflow's managed elements. Browser reload of the migrated session loads cleanly with no runtime errors.

## 2026-10-23 — Shared-board layout and navigation polish

- Namespaced generated element IDs and binding references by workflow (`jv-<workflowId>-...`) so workflows cannot collide or render on top of one another. Each generated workflow is grouped with a workflow-specific `groupIds` value, allowing the complete diagram to be selected and moved as one unit.
- Side-by-side columns now use deterministic spacing and the combined session scene is fit to the viewport after generation, so a newly generated workflow appears beside the existing one and remains discoverable when zoomed out.
- Excalidraw's native right-click behavior is preserved; panning remains available through its hand tool.

## 2026-10-23 — Context menu and card deletion polish

- The custom right-button interception was removed after live testing showed it interfered with Excalidraw's first right-click. Excalidraw now owns right-click behavior again, so a single right-click opens its native context menu reliably.
- Added three-dot actions to session and workflow cards. Delete actions are confirmation-gated; deleting a workflow removes only its managed board elements, while deleting a session removes that session and selects the next available session.

## 2026-10-23 — Default canvas mode

- Removed the custom right-click gesture so Excalidraw owns all right-click behavior and its native context menu remains reliable.
- New or switched boards initialize with grid mode and zen mode enabled by default.
- Verified the first right-click menu is visible in the running browser, with no new runtime errors. Frontend TypeScript passes and the 46-test backend suite remains green.

## Phase 8 — Full voice workflow pipeline

- Added deterministic `backend/services/command_parser.py` and `POST /api/commands/parse`. Jarvis start markers support exact Arabic/English variants plus fuzzy matching only for the marker; end markers are exact and recognized only within the final three tokens.
- Voice recording now shows the raw ASR transcript and parsed Jarvis command. Demo auto-run is enabled by default with an `Auto-run voice commands` toggle for transcript review mode.
- Voice commands reuse existing routing, clarification candidates, planner, graph engine, workflow-scoped AI undo, and shared-board renderer.
- The UI records per-command ASR, planner, render, and total stop-to-diagram latency when a voice command completes, without displaying fake percentages.
- Parser coverage includes exact and misspelled markers, Arabic/English mixing, missing markers, marker-only input, and end markers in the middle of a sentence.
- Verification: backend `57 passed`; frontend TypeScript and production build passed; the live parser endpoint and browser UI loaded without console errors. Five-command microphone/ASR latency aggregates remain pending real recordings, while each completed command now reports its individual timings.

## Phase 8.1 — Persistent Jarvis wake listening

- Added an explicit always-listening control. After browser microphone permission, MediaRecorder captures continuous, independently decodable four-second chunks while local ASR checks for the Jarvis marker.
- `Jarvis` activates command capture. `Jarvis End` and `Jarvis Stop` terminate the accumulated command, which then enters the same routing/planning pipeline; listening automatically rearms afterward.
- Added an always-visible microphone status bar: off, starting, listening for Jarvis, command active, processing, or unavailable. Active listening uses a pulsing indicator and never silently claims microphone availability.
- The in-app browser used for automated inspection does not expose MediaRecorder, so it correctly shows the unsupported-browser error if enabled. Full wake-word audio validation requires Chrome/Edge or another browser exposing `getUserMedia` and MediaRecorder.

## Phase 8.2 — Friday wake phrase

- Replaced the Jarvis wake phrase with the more distinctive `Friday`, including fuzzy `Fridy` and Arabic ASR variants `فرايدي`, `فرايداي`, and `فرايدى`.
- Persistent commands now start with `Friday` and finish with `Friday End` or `Friday Stop`. User-facing branding, controls, listening states, transcript labels, planner identity, tests, and current README instructions use Friday.
- Existing `jarvis-*` storage keys and `customData.jarvis` metadata remain unchanged intentionally so saved sessions and managed whiteboard elements migrate without data loss.

## 2026-10-31 — False wakes, planner accuracy, client-ready diagrams

- Mark false wakes: "Mark" is now accepted only at the start of an utterance (≥300 ms of VAD silence before it, detected within 1.6 s of speech onset), so mid-sentence matches ("market", "remark", "مركز") and noise-only detections are ignored. The live Scribe transcript is replayed from the utterance onset; when its first words prove the match was part of a longer word, the recording is dropped silently. A wake followed by 6 s of silence is cancelled instead of recording for up to 10 minutes. All thresholds are env-tunable (`frontend/.env.example`). Real-microphone false-trigger rates are still unmeasured.
- Planner: fixed the ambiguity check that turned directed commands ("اربط A بـ B", "connect A to B") into clarifications; only symmetric phrasing ("اربط بين A و B", "link A and B") asks for direction now. New diagrams get one self-review pass when they have dead ends, unreachable nodes, unlabeled decision branches, or missing Start/End; the best valid draft is kept if the retry fails. The system prompt gained design-quality, label-style, single-language, and voice-transcript rules plus two worked examples.
- Diagrams: Nunito font at 22 px, colour-coded node types (green start, indigo steps, amber decisions, rose ends), green/red outcome arrows, purple dashed loops routed around the side they start on, a centred workflow title, and label space reserved in the layout. Saved boards re-render once (`dagre-v2`). Element IDs are now stable (`regenerateIds: false`) so `customData.nodeId/edgeId` survive.
- Undo / Redo / Undo-AI moved into Excalidraw's editing toolbar (Ctrl/⌘+Alt+Z undoes the last AI change).
- English only: the planner prompt now always answers in English (labels, titles, questions, replies), translating Arabic speech. The backend checks for Arabic script and asks the model to translate once before accepting.
- Vocus Studios theme: black stage with a red curtain glow behind a transparent Excalidraw canvas (dark UI, inversion filter disabled so colours are true), vocus·studios wordmark, red accents across sidebar, banners, voice widget, and toolbar. Diagram palette: red Start, black cards with red borders, amber decisions, deep-red End; saved boards re-render once (`dagre-v3-vocus`).
- No Start/End: the planner no longer creates boundary nodes, the backend strips any it still emits, and the renderer hides them on older boards. Every node is now a large rounded card (26 px text, 46 px title, 3 px arrows) with a numbered badge in reading order; decisions are amber cards with a "?" badge instead of diamonds. Card + badge are grouped per workflow; saved boards re-render once (`dagre-v4-cards`).
