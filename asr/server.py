import os
import time
import tempfile
import shutil
from pathlib import Path

from fastapi import FastAPI, HTTPException, Request

app = FastAPI(title="Jarvis local ASR")
provider = None
load_error: str | None = None
load_ms: float | None = None


@app.on_event("startup")
def load_provider() -> None:
    global provider, load_error, load_ms
    started = time.perf_counter()
    provider_name = os.getenv("ASR_PROVIDER", "qwen3_c")
    try:
        if provider_name == "qwen3_c":
            from providers import Qwen3CProvider

            candidate = Qwen3CProvider()
            error = candidate.readiness_error()
            if error:
                raise RuntimeError(error)
            provider = candidate
        elif provider_name == "qwencleo":
            from qwencleo_asr import QwenCleoASR

            provider = QwenCleoASR(language="Arabic")
        else:
            raise RuntimeError(f"Unknown ASR provider: {provider_name}")
        load_ms = (time.perf_counter() - started) * 1000
    except Exception as exc:  # startup remains inspectable even when optional ASR deps are absent
        load_error = str(exc)


@app.get("/health")
def health() -> dict[str, object]:
    return {"status": "ready" if provider else "unavailable", "provider": getattr(provider, "name", os.getenv("ASR_PROVIDER", "qwen3_c")), "device": getattr(provider, "device", os.getenv("QWENCLEO_DEVICE", "cuda")), "model_load_ms": load_ms, "error": load_error}


@app.post("/transcribe")
async def transcribe(request: Request) -> dict[str, object]:
    if provider is None:
        raise HTTPException(status_code=503, detail="QwenCleo is unavailable")
    data = await request.body()
    if not data:
        raise HTTPException(status_code=400, detail="Audio is empty")
    path = None
    try:
        with tempfile.NamedTemporaryFile(prefix="jarvis-asr-", suffix=".wav", delete=False) as handle:
            handle.write(data)
            path = handle.name
        capture_dir = os.getenv("ASR_EVAL_CAPTURE_DIR")
        if capture_dir:
            destination = Path(capture_dir)
            destination.mkdir(parents=True, exist_ok=True)
            names = ("onboarding-create.wav", "insert-profile.wav", "failed-profile-loop.wav")
            name = next((candidate for candidate in names if not (destination / candidate).exists()), f"extra-{int(time.time())}.wav")
            shutil.copy2(path, destination / name)
        result = provider.transcribe(path)
        return {"text": result.text, "provider": getattr(provider, "name", "unknown"), "duration_ms": result.duration_ms}
    except RuntimeError as exc:
        raise HTTPException(status_code=503, detail=str(exc)) from exc
    finally:
        if path:
            Path(path).unlink(missing_ok=True)
