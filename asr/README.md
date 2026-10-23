# Isolated Egyptian Arabic ASR

This directory is intentionally separate from `backend/.venv`. The active provider is the CPU-only Qwen3-ASR C runtime; the isolated QwenCleo experiment remains documented below but inactive.

## Active CPU provider

Build the ignored reference checkout with `make blas`, download only `Qwen3-ASR-0.6B` to the ignored `models/qwen3-asr-0.6b/` directory, then run:

```bash
ASR_PROVIDER=qwen3_c backend/.venv/bin/uvicorn server:app --app-dir asr --host 127.0.0.1 --port 8002
```

The service checks that the binary and five required model files exist without loading or transcribing on every health request. Each transcription invokes the offline CLI once using a subprocess argument array.

## Inactive QwenCleo experiment

```bash
python3.12 -m venv .venv
.venv/bin/pip install torch==2.5.1 torchaudio==2.5.1 --index-url https://download.pytorch.org/whl/cu121
.venv/bin/pip install qwencleo-asr==0.2.1 --no-deps
.venv/bin/pip install 'qwen-asr>=0.0.6' numpy soundfile huggingface_hub fastapi uvicorn
.venv/bin/uvicorn server:app --host 127.0.0.1 --port 8002
```

The service loads QwenCleo once at startup, exposes `/health`, and accepts raw 16 kHz mono WAV at `/transcribe`. Do not install vLLM or serving extras for this phase.
