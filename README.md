# Jarvis Voice-to-Whiteboard Demo

Current status: **Phase 0 — workspace bootstrap and technical spikes**.

This is a local demo investigation. Phase 0 verifies the renderer, local Qwen model, Egyptian Arabic ASR environment, and media conversion before any production application work begins.

## Run the spikes

```bash
cd spikes/renderer && npm install && npm run dev
python spikes/llm/ollama_spike.py
source spikes/asr/.venv/bin/activate  # after the ASR environment is created
python spikes/asr/check_install.py
```

Reference repositories live under `_references/` and are intentionally ignored by Git.

