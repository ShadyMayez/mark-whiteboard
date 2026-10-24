import json
import logging
import time
import urllib.error
import urllib.request
from collections import deque
from fastapi import APIRouter, HTTPException

from config import ELEVENLABS_API_KEY

logger = logging.getLogger(__name__)
router = APIRouter()

# Rate limiting: max 60 tokens per minute
_token_requests: deque[float] = deque()
RATE_LIMIT_WINDOW = 60.0
MAX_REQUESTS_PER_WINDOW = 60


def _check_rate_limit() -> None:
    now = time.time()
    while _token_requests and _token_requests[0] < now - RATE_LIMIT_WINDOW:
        _token_requests.popleft()
    if len(_token_requests) >= MAX_REQUESTS_PER_WINDOW:
        raise HTTPException(
            status_code=429,
            detail="Rate limit exceeded for transcription token generation. Please wait a moment.",
        )
    _token_requests.append(now)


@router.post("/stt/token")
def create_stt_token() -> dict[str, object]:
    """Generate a single-use token for ElevenLabs Scribe v2 Realtime WebSocket."""
    if not ELEVENLABS_API_KEY or not ELEVENLABS_API_KEY.strip():
        raise HTTPException(
            status_code=503,
            detail="ElevenLabs API key is not configured on the backend. Please set ELEVENLABS_API_KEY in .env.",
        )

    _check_rate_limit()

    url = "https://api.elevenlabs.io/v1/single-use-token/realtime_scribe"
    headers = {
        "xi-api-key": ELEVENLABS_API_KEY.strip(),
        "Content-Type": "application/json",
    }
    req = urllib.request.Request(url, data=b"{}", headers=headers, method="POST")

    try:
        with urllib.request.urlopen(req, timeout=15) as resp:
            data = json.loads(resp.read().decode("utf-8"))
    except urllib.error.HTTPError as exc:
        logger.warning("ElevenLabs token request failed: %s %s", exc.code, exc.reason)
        if exc.code == 401:
            raise HTTPException(status_code=401, detail="Invalid ElevenLabs API key.") from exc
        if exc.code == 429:
            raise HTTPException(status_code=429, detail="ElevenLabs rate limit or quota exceeded.") from exc
        raise HTTPException(
            status_code=502,
            detail=f"ElevenLabs service returned HTTP {exc.code} while generating token.",
        ) from exc
    except (urllib.error.URLError, TimeoutError, OSError) as exc:
        logger.warning("Network error contacting ElevenLabs: %s", exc)
        raise HTTPException(
            status_code=503,
            detail="Unable to connect to ElevenLabs token service. Please check network connectivity.",
        ) from exc

    token = data.get("token")
    if not isinstance(token, str) or not token:
        raise HTTPException(status_code=502, detail="Invalid token response from ElevenLabs.")

    return {"token": token, "expires_in_seconds": 900}
