import time

from fastapi import APIRouter, File, HTTPException, UploadFile

from services.asr_client import ASRClient, ASRUnavailable
from services.audio import AudioInputError, convert_upload

router = APIRouter()
asr_client = ASRClient()


@router.post("/transcribe")
async def transcribe(audio: UploadFile = File(...), allow_empty: bool = False) -> dict[str, object]:
    data = await audio.read()
    suffix = ".webm" if "webm" in (audio.content_type or "") else ".ogg" if "ogg" in (audio.content_type or "") else ".bin"
    directory = None
    started = time.perf_counter()
    try:
        wav_path, directory = convert_upload(data, suffix)
        result = asr_client.transcribe(wav_path, allow_empty=allow_empty)
        return {"text": result.text, "duration_ms": round((time.perf_counter() - started) * 1000, 1), "provider": result.provider}
    except AudioInputError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc
    except ASRUnavailable as exc:
        raise HTTPException(status_code=503, detail="Voice transcription is unavailable. You can still type your command.") from exc
    finally:
        if directory is not None:
            directory.cleanup()
