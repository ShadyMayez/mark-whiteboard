import json
import logging
import time
import urllib.error
import urllib.request
from dataclasses import dataclass
from pathlib import Path

from config import ELEVENLABS_API_KEY

logger = logging.getLogger(__name__)


@dataclass
class ASRResult:
    text: str
    provider: str
    duration_ms: float


class ASRUnavailable(RuntimeError):
    pass


class ASRClient:
    def __init__(self, api_key: str = ELEVENLABS_API_KEY) -> None:
        self.api_key = api_key

    def transcribe(self, wav_path: str, allow_empty: bool = False) -> ASRResult:
        if not self.api_key:
            raise ASRUnavailable("ElevenLabs API key is not configured")

        data = Path(wav_path).read_bytes()
        boundary = "----ElevenLabsBoundary7MA4YWxkTrZu0gW"
        body = (
            f"--{boundary}\r\n"
            f'Content-Disposition: form-data; name="model_id"\r\n\r\n'
            f"scribe_v2\r\n"
            f"--{boundary}\r\n"
            f'Content-Disposition: form-data; name="file"; filename="audio.wav"\r\n'
            f"Content-Type: audio/wav\r\n\r\n"
        ).encode("utf-8") + data + f"\r\n--{boundary}--\r\n".encode("utf-8")

        request = urllib.request.Request(
            "https://api.elevenlabs.io/v1/speech-to-text",
            data=body,
            headers={
                "xi-api-key": self.api_key.strip(),
                "Content-Type": f"multipart/form-data; boundary={boundary}",
            },
            method="POST",
        )

        started = time.perf_counter()
        try:
            with urllib.request.urlopen(request, timeout=60) as response:
                payload = json.load(response)
        except urllib.error.HTTPError as exc:
            logger.warning("ElevenLabs STT HTTP error: %s %s", exc.code, exc.reason)
            raise ASRUnavailable(f"ElevenLabs STT service returned HTTP {exc.code}") from exc
        except (urllib.error.URLError, TimeoutError, OSError) as exc:
            logger.warning("ElevenLabs STT network error: %s", exc)
            raise ASRUnavailable("Voice transcription service is unavailable") from exc

        text = payload.get("text") if isinstance(payload, dict) else None
        if not isinstance(text, str) or (not text.strip() and not allow_empty):
            if allow_empty:
                return ASRResult(text="", provider="elevenlabs", duration_ms=(time.perf_counter() - started) * 1000)
            raise ASRUnavailable("ASR returned no transcript")

        return ASRResult(
            text=text.strip(),
            provider="elevenlabs",
            duration_ms=(time.perf_counter() - started) * 1000,
        )
