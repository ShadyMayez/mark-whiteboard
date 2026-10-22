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
