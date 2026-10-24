from __future__ import annotations

import os
import subprocess
import time
from dataclasses import dataclass
from pathlib import Path


PROJECT_ROOT = Path(__file__).resolve().parents[2]


@dataclass(frozen=True)
class Transcription:
    text: str
    duration_ms: float


class Qwen3CProvider:
    name = "qwen3_c"
    device = "cpu"

    def __init__(self, binary: str | Path | None = None, model_dir: str | Path | None = None) -> None:
        self.binary = Path(binary or os.getenv("QWEN3_C_BINARY", PROJECT_ROOT / "_references/qwen-asr-c/qwen_asr")).resolve()
        self.model_dir = Path(model_dir or os.getenv("QWEN3_C_MODEL_DIR", PROJECT_ROOT / "models/qwen3-asr-0.6b")).resolve()

    def readiness_error(self) -> str | None:
        if not self.binary.is_file() or not os.access(self.binary, os.X_OK):
            return f"qwen_asr binary is missing or not executable: {self.binary}"
        required = ("config.json", "generation_config.json", "model.safetensors", "vocab.json", "merges.txt")
        missing = [name for name in required if not (self.model_dir / name).is_file()]
        if missing:
            return f"Qwen3-ASR model is incomplete ({', '.join(missing)}): {self.model_dir}"
        return None

    def transcribe(self, wav_path: str | Path) -> Transcription:
        error = self.readiness_error()
        if error:
            raise RuntimeError(error)
        started = time.perf_counter()
        env = os.environ.copy()
        runtime_lib = PROJECT_ROOT / ".cache/openblas/sysroot/usr/lib64"
        if runtime_lib.is_dir():
            env["LD_LIBRARY_PATH"] = f"{runtime_lib}:{env.get('LD_LIBRARY_PATH', '')}".rstrip(":")
        try:
            process = subprocess.run(
                [str(self.binary), "-d", str(self.model_dir), "-i", str(Path(wav_path).resolve()), "-S", "10", "--silent"],
                check=False,
                capture_output=True,
                text=True,
                timeout=600,
                env=env,
            )
        except (OSError, subprocess.TimeoutExpired) as exc:
            raise RuntimeError(f"qwen_asr execution failed: {exc}") from exc
        if process.returncode != 0:
            detail = process.stderr.strip()[-500:] or f"exit code {process.returncode}"
            raise RuntimeError(f"qwen_asr failed: {detail}")
        text = process.stdout.strip()
        if not text:
            raise RuntimeError("qwen_asr returned no transcript")
        return Transcription(text=text, duration_ms=(time.perf_counter() - started) * 1000)
