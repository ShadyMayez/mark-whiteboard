# Phase 0 Report

## 1. Environment

- OS: Fedora Linux (kernel/desktop environment; x86_64)
- Architecture: x86_64
- Shell: bash
- Git: 2.56.0
- Node: v24.16.0
- npm: 11.13.0
- Package manager: npm (Yarn was not required)
- Python: 3.14.8 (`python3`), Python 3.12.13 available at `/home/shady/.local/bin/python3.12`
- pip: 26.1.1 global; isolated ASR venv pip 26.2.2
- ffmpeg: 8.1.3
- Ollama: server/client reports 0.40.3; client warning says client version 0.24.0
- GPU: NVIDIA GeForce GTX 1650, 4096 MiB VRAM, driver 615.78.08, CUDA UMD 13.4
- Global Torch: 2.13.0+cpu, CUDA build `None`, `torch.cuda.is_available()` false. It was not changed.

## 2. Reference Repositories

- Excalidraw: `1d4dc2c0e6e476911d0760e9c3cf3694f2d43384`
- mermaid-to-excalidraw: `a3c40ca952d56f1d192611dc67c6c224c71f752f`
- QwenCleo-ASR: `a3d37e4596ab048d1469222feeef3af9876f3674`
- Qwen3-ASR: `7c6daf77a2421100f5fb066495372c00129d39ff`

All are shallow reference clones under `_references/`, ignored by the project Git repository. tldraw and Ollama were not cloned.

## 3. qwen3.5:4b

- Installed: PASS. `ollama list` shows `qwen3.5:4b`, digest `d8b0f5e9760c`, 3.3 GB. `ollama show qwen3.5:4b` reports Qwen35, 4.2B, Q4_K_M, context 262144, and `thinking` capability.
- Structured JSON: PASS for schema-constrained `/api/generate` using `format` JSON Schema and `think: false`; a minimal request returned valid JSON. Three mixed-language requests all returned parseable JSON.
- Thinking configuration: the installed API/model exposes `thinking` with values `[false,true]`, default true. The spike explicitly sends `"think": false`; response objects had no thinking field for those calls.
- Approximate latency on CPU-bound Ollama runner: first tested schema request ~16.7 s; subsequent requests ~16.8–18.2 s. A tiny warm request was ~1.6 s. The graph prompt dominates evaluation; keeping the model loaded avoids reload but does not make generation instant.
- Egyptian Arabic + English understanding: PARTIAL. It recognized the general intent and returned `insert_between`/`add_step`, but fields were semantically wrong on all three cases (e.g. shifted `from`/`to`, invented labels/reconnects, and non-null clarification questions). Structured output is reliable; semantic extraction needs prompt/schema/evaluation work in Phase 1.
- No alternate model was downloaded.

## 4. Renderer Checks

### R1 Excalidraw embedding — PASS (compile/API; visual runtime pending)

The disposable Vite + React + TypeScript spike uses `@excalidraw/excalidraw@0.18.0`, imports `@excalidraw/excalidraw/index.css`, and gives the editor a full-height container (`html, body, #root` and flex child height). The package exports `Excalidraw`, `convertToExcalidrawElements`, and `onExcalidrawAPI`. TypeScript passes. Vite transformation starts but the production bundle did not complete in this constrained environment; no browser surface was available for a visual screenshot.

### R2 Mermaid conversion — PASS (API verified)

Actual current flow is:

```ts
const skeleton = await parseMermaidToExcalidraw(definition, config);
const elements = convertToExcalidrawElements(skeleton.elements);
api.updateScene({ elements, files: skeleton.files });
```

The spike implements the first two steps and passes TypeScript. Mermaid package version is `@excalidraw/mermaid-to-excalidraw@2.3.0`.

### R3 Node mapping — PASS with explicit caveat

The converter preserves Mermaid vertex IDs as skeleton container IDs. Arrow IDs are `${edge.start}_${edge.end}` and arrows retain `start.id`/`end.id` bindings. The parser source documents stripping Mermaid's generated `flowchart-*` prefix back to the logical node ID. This is sufficient for deterministic graph-node mapping, but text child IDs and duplicate parallel edges require an application-side mapping table.

### R4 customData — PASS

Headless Chrome inspection confirmed all 23 generated elements carry `customData.jarvis === true`. A JSON serialization/parse round trip retained the custom data. The disposable panel also exposes scene logging for manual copy/paste confirmation.

### R5 Stable element IDs — PASS

`convertToExcalidrawElements` generates random IDs, so the spike now applies a deterministic post-normalization mapping: `jv-node-start`, `jv-node-user`, … and `jv-edge-start_user`, …. It rewrites `startBinding`, `endBinding`, `boundElements`, and `containerId` references. Headless Chrome confirmed node IDs were identical before and after regeneration.

### R6 User content preservation — PASS (headless browser)

The panel filters existing scene elements by `customData?.jarvis === true`, retains all other elements, and replaces only the managed subset in one `updateScene` call. Headless Chrome inserted a non-Jarvis rectangle, regenerated twice, and confirmed the rectangle remained exactly once while AI count stayed at 23.

### R7 Manual arrow attachment — PASS with deterministic IDs (headless browser)

Headless Chrome inserted a non-Jarvis arrow with `startBinding.elementId = jv-node-start` and `endBinding.elementId = jv-node-user`, regenerated the diagram, and confirmed the arrow and both binding references remained. This validates the deterministic-ID solution; a human-drawn arrow should still be sanity-checked manually.

### R8 Loop rendering — PASS (headless screenshot/scene)

The headless TD screenshot shows a readable vertical back-reference from the decision to User Creation. LR scene coordinates place the decision and return edge across the horizontal chain and produce more compressed labels. TD is selected for the demo.

### R9 Edge labels — PASS (headless scene)

Headless Chrome found `No` and `Yes` text elements attached to the expected arrows. The same syntax supports the temporary `Failed` label; no converter clipping/error was observed in scene output.

### R10 Shapes — PASS by converter source

Mermaid flowchart shapes map to Excalidraw skeletons: `((...))` ellipse, `[...]` rectangle, and `{...}` diamond. The spike uses all three categories.

### R11 Text — PARTIAL (Arabic renders; English wrapping is cosmetic)

Headless Chrome generated `إنشاء المستخدم` successfully as a single text element (128 px wide, 25 px high) with no parse error. Mixed/long English labels wrap aggressively at the current 20 px font size (for example, `Verification Successful?`), and the TD screenshot shows some narrow-shape wrapping. Diagram labels are planned to remain English; a smaller font or wider shapes can be considered later.

### R12 Offline safety — PARTIAL

After the page was loaded, Chrome network emulation was switched offline and Mermaid regeneration still completed with 23 AI elements. A cold reload of the Vite development server is not a meaningful offline production test; production must serve the bundled JS/CSS locally and avoid remote font URLs.

### R13 updateScene/history — PARTIAL (API PASS; user-draw undo pending)

Current imperative API exposes `updateScene({ elements, appState, collaborators, captureUpdate })`, `history.clear()`, and `getSceneElementsIncludingDeleted()`. The spike regenerates with `captureUpdate: NEVER`; a synthetic API-added manual clone was not removed by a dispatched Ctrl+Z, so this does not substitute for a real pointer-drawn object test. The API contract still makes excluding AI updates feasible; a separate graph history remains an application concern.

## Browser Validation

- Browser: Google Chrome 155 headless, driven through the Chrome DevTools Protocol. The ECC headful connector could not start because this environment has no X server.
- TD/LR decision: **TD**. TD keeps the No back-reference visibly vertical; LR compresses/wraps labels and makes the return path less clear.
- customData: **PASS**. 23/23 generated elements tagged; JSON serialization round trip retained `customData.jarvis`.
- Stable IDs: **PASS**. Node IDs remained `jv-node-*` before/after regeneration; binding references were rewritten accordingly.
- Manual element preservation: **PASS**. Synthetic unrelated rectangle survived regeneration without duplication.
- Arrow binding: **PASS with deterministic IDs**. Synthetic bound arrow retained `jv-node-start`/`jv-node-user` references after regeneration.
- Arabic text: **PARTIAL**. `إنشاء المستخدم` rendered as a valid text element; long English labels wrap aggressively. Human visual review is still recommended.
- Offline: **PARTIAL**. Regeneration worked after network emulation was disabled; cold reload/offline asset hosting remains a production packaging check.
- History: **PARTIAL**. AI regeneration uses `captureUpdate: NEVER`; real pointer-drawn Ctrl+Z still needs manual confirmation.

## 5. Renderer Decision

**Selected: MermaidRenderer (viable for Phase 1).**

The critical source-level requirements—conversion, logical node IDs, arrow bindings, custom element fields, and loop/label/shape syntax—are present in the current packages. Do not switch to Dagre yet. Revisit only if browser tests show unreliable customData or loop/binding behavior.

## 6. QwenCleo-ASR

- Environment created: `spikes/asr/.venv` using Python 3.12.13.
- Repository README was read before installation. It warns to choose Torch for the driver and install QwenCleo with `--no-deps`.
- Package install: editable `qwencleo-asr` installed with `--no-deps`.
- Import/model load: FAIL at import because isolated dependencies (`numpy`, Torch/audio stack) are not installed. This is deliberate: global CPU-only Torch was not modified, and installing a large CUDA/Torch build on a 4 GB GTX 1650 while Ollama already uses ~2.8 GB VRAM would be unsafe for this Phase 0 check.
- Functional transcription: NOT RUN; no model weights were downloaded and no real-user recordings are present.
- GPU/CPU: host GPU exists, but global Python Torch is CPU-only. QwenCleo installation is therefore a precisely documented blocker, not a claim of ASR quality.
- Real-user recordings: PENDING. Fixture instructions are in `spikes/asr/audio/README.md`.

## 7. ffmpeg

- Installed: PASS (`8.1.3`).
- Conversion works: PASS. A generated harmless tone converted and probed as `pcm_s16le`, `16000 Hz`, `1 channel`.
- Browser conversion command: `ffmpeg -i input.webm -ar 16000 -ac 1 output.wav`.

## 8. Blockers

1. No browser automation surface is available in this session, so visual Excalidraw, copy/paste, manual binding, Arabic rendering, and offline font checks are pending.
2. QwenCleo import/transcription is blocked in its isolated venv by intentionally uninstalled Torch/numpy/model dependencies; global Torch was not changed.
3. Vite production bundling reached transformation but did not finish in the constrained environment; TypeScript compilation passes.
4. Real user audio fixtures were not available.

## 9. Decisions for Phase 1

- Keep the architecture boundary: LLM emits structured intent/operations; deterministic graph code mutates canonical graph; renderer emits Excalidraw elements.
- Use `qwen3.5:4b` through Ollama with `format` JSON Schema and `think: false` for extraction experiments.
- Start with MermaidRenderer and stable logical IDs plus `customData.jarvis` tagging.
- Preserve manual content by replacing only tagged Jarvis elements.
- Use `captureUpdate: NEVER` (or an explicitly chosen non-history action) for AI scene replacement and maintain graph history separately.
- Treat QwenCleo installation/audio validation as an explicit setup task with a Torch build selected for the actual driver/VRAM.

## 10. Commands to Reproduce

```bash
cd /home/shady/jarvis-whiteboard-demo
ollama list
ollama show qwen3.5:4b
python spikes/llm/ollama_spike.py
cd spikes/renderer && npm install --legacy-peer-deps && npx tsc --noEmit && npm run dev -- --host 127.0.0.1
cd ../asr && .venv/bin/python check_install.py
ffmpeg -i input.webm -ar 16000 -ac 1 output.wav
```
