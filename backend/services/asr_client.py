import json
import time
import urllib.error
import urllib.request
from dataclasses import dataclass


@dataclass
class ASRResult:
    text: str
    provider: str
    duration_ms: float


class ASRUnavailable(RuntimeError):
    pass


class ASRClient:
    def __init__(self, base_url: str = "http://127.0.0.1:8002") -> None:
        self.base_url = base_url.rstrip("/")

    def transcribe(self, wav_path: str, allow_empty: bool = False) -> ASRResult:
        data = open(wav_path, "rb").read()
        request = urllib.request.Request(f"{self.base_url}/transcribe", data=data, headers={"Content-Type": "audio/wav"})
        started = time.perf_counter()
        try:
            with urllib.request.urlopen(request, timeout=300) as response:
                payload = json.load(response)
        except (urllib.error.URLError, TimeoutError, OSError) as exc:
            raise ASRUnavailable("Voice transcription is unavailable") from exc
        text = payload.get("text") if isinstance(payload, dict) else None
        if not isinstance(text, str) or (not text.strip() and not allow_empty):
            raise ASRUnavailable("ASR returned no transcript")
        return ASRResult(text=text.strip() if isinstance(text, str) else "", provider=str(payload.get("provider", "unknown")), duration_ms=(time.perf_counter() - started) * 1000)
