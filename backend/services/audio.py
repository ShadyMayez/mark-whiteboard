import subprocess
import tempfile
from pathlib import Path

MAX_AUDIO_BYTES = 5 * 1024 * 1024


class AudioInputError(ValueError):
    pass


def convert_upload(data: bytes, suffix: str = ".webm") -> tuple[str, tempfile.TemporaryDirectory[str]]:
    if not data:
        raise AudioInputError("Audio is empty")
    if len(data) > MAX_AUDIO_BYTES:
        raise AudioInputError("Audio file is too large")
    directory = tempfile.TemporaryDirectory(prefix="jarvis-audio-")
    source = Path(directory.name) / f"input{suffix if suffix.startswith('.') else '.' + suffix}"
    output = Path(directory.name) / "audio.wav"
    source.write_bytes(data)
    try:
        subprocess.run(["ffmpeg", "-hide_banner", "-loglevel", "error", "-y", "-i", str(source), "-ar", "16000", "-ac", "1", "-c:a", "pcm_s16le", str(output)], check=True, capture_output=True, timeout=30)
    except FileNotFoundError as exc:
        directory.cleanup()
        raise RuntimeError("ffmpeg is not installed") from exc
    except (subprocess.CalledProcessError, subprocess.TimeoutExpired) as exc:
        directory.cleanup()
        raise AudioInputError("Audio format could not be converted") from exc
    return str(output), directory
