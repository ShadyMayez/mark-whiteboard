import os
import time

from fastapi import FastAPI, HTTPException, Request

app = FastAPI(title="Jarvis local ASR")
provider = None
load_error: str | None = None
load_ms: float | None = None


@app.on_event("startup")
def load_provider() -> None:
    global provider, load_error, load_ms
    started = time.perf_counter()
    try:
        from qwencleo_asr import QwenCleoASR
        provider = QwenCleoASR(language="Arabic")
        load_ms = (time.perf_counter() - started) * 1000
    except Exception as exc:  # startup remains inspectable even when optional ASR deps are absent
        load_error = str(exc)


@app.get("/health")
def health() -> dict[str, object]:
    return {"status": "ready" if provider else "unavailable", "provider": "qwencleo", "device": os.getenv("QWENCLEO_DEVICE", "cuda"), "model_load_ms": load_ms, "error": load_error}


@app.post("/transcribe")
async def transcribe(request: Request) -> dict[str, str]:
    if provider is None:
        raise HTTPException(status_code=503, detail="QwenCleo is unavailable")
    data = await request.body()
    path = "/tmp/jarvis-asr-input.wav"
    with open(path, "wb") as handle:
        handle.write(data)
    result = provider.transcribe(path)
    return {"text": result.text, "provider": "qwencleo"}
