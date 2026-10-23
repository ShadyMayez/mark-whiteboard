# Isolated Egyptian Arabic ASR

This environment is intentionally separate from `backend/.venv`. It is for the local QwenCleo one-shot ASR service only.

```bash
python3.12 -m venv .venv
.venv/bin/pip install torch==2.5.1 torchaudio==2.5.1 --index-url https://download.pytorch.org/whl/cu121
.venv/bin/pip install qwencleo-asr==0.2.1 --no-deps
.venv/bin/pip install 'qwen-asr>=0.0.6' numpy soundfile huggingface_hub fastapi uvicorn
.venv/bin/uvicorn server:app --host 127.0.0.1 --port 8002
```

The service loads QwenCleo once at startup, exposes `/health`, and accepts raw 16 kHz mono WAV at `/transcribe`. Do not install vLLM or serving extras for this phase.
