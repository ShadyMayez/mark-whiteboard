import os
from pathlib import Path


def _load_env_file(path: Path) -> None:
    if not path.is_file():
        return
    for line in path.read_text(encoding="utf-8").splitlines():
        line = line.strip()
        if not line or line.startswith("#") or "=" not in line:
            continue
        key, _, val = line.partition("=")
        key, val = key.strip(), val.strip()
        if val.startswith(('"', "'")) and val.endswith(('"', "'")) and len(val) >= 2:
            val = val[1:-1]
        if key not in os.environ:
            os.environ[key] = val


_env_path = Path(__file__).resolve().parents[1] / ".env"
_load_env_file(_env_path)

OPENROUTER_API_KEY = os.getenv("OPENROUTER_API_KEY", "")
OPENROUTER_URL = os.getenv("OPENROUTER_URL", "https://openrouter.ai/api/v1")
OPENROUTER_MODEL = os.getenv("OPENROUTER_MODEL", os.getenv("JARVIS_LLM_MODEL", "openrouter/free"))

ELEVENLABS_API_KEY = os.getenv("ELEVENLABS_API_KEY", "")
STT_PROVIDER = os.getenv("STT_PROVIDER", "elevenlabs")
ELEVENLABS_STT_MODEL = os.getenv("ELEVENLABS_STT_MODEL", "scribe_v2_realtime")

OLLAMA_URL = os.getenv("JARVIS_OLLAMA_URL", "http://127.0.0.1:11434")
OLLAMA_MODEL = os.getenv("OLLAMA_MODEL", "qwen3.5:4b")
LLM_KEEP_ALIVE = os.getenv("JARVIS_LLM_KEEP_ALIVE", "15m")

GEMINI_API_KEY = os.getenv("GEMINI_API_KEY", "")
GEMINI_MODEL = os.getenv("GEMINI_MODEL", "gemini-3.1-flash-lite")

LLM_PROVIDER = os.getenv("JARVIS_LLM_PROVIDER", "gemini" if GEMINI_API_KEY else "openrouter")
LLM_MODEL = GEMINI_MODEL if LLM_PROVIDER == "gemini" else OPENROUTER_MODEL
