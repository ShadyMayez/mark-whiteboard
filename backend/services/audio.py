import struct
import subprocess
import tempfile
from pathlib import Path

MAX_AUDIO_BYTES = 100 * 1024 * 1024


class AudioInputError(ValueError):
    pass


def is_valid_16k_mono_pcm_wav(data: bytes) -> bool:
    if len(data) < 44 or data[:4] != b"RIFF" or data[8:12] != b"WAVE" or data[12:16] != b"fmt ":
        return False
    try:
        fmt, channels, rate = struct.unpack_from("<HHI", data, 20)
        bits = struct.unpack_from("<H", data, 34)[0]
        return fmt == 1 and channels == 1 and rate == 16000 and bits == 16
    except Exception:
        return False


def convert_upload(data: bytes, suffix: str = ".webm") -> tuple[str, tempfile.TemporaryDirectory[str]]:
    if not data:
        raise AudioInputError("Audio is empty")
    if len(data) > MAX_AUDIO_BYTES:
        raise AudioInputError("Audio file is too large")
    directory = tempfile.TemporaryDirectory(prefix="jarvis-audio-")
    output = Path(directory.name) / "audio.wav"

    # Fast path: If the audio is already 16kHz mono 16-bit PCM WAV, bypass ffmpeg entirely
    if is_valid_16k_mono_pcm_wav(data):
        output.write_bytes(data)
        return str(output), directory

    source = Path(directory.name) / f"input{suffix if suffix.startswith('.') else '.' + suffix}"
    source.write_bytes(data)
    try:
        subprocess.run(["ffmpeg", "-hide_banner", "-loglevel", "error", "-y", "-i", str(source), "-ar", "16000", "-ac", "1", "-c:a", "pcm_s16le", str(output)], check=True, capture_output=True, timeout=120)
    except FileNotFoundError as exc:
        directory.cleanup()
        raise RuntimeError("ffmpeg is not installed") from exc
    except (subprocess.CalledProcessError, subprocess.TimeoutExpired) as exc:
        directory.cleanup()
        raise AudioInputError("Audio format could not be converted") from exc
    return str(output), directory

