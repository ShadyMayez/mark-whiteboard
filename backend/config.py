import os

OLLAMA_URL = os.getenv("JARVIS_OLLAMA_URL", "http://127.0.0.1:11434")
LLM_MODEL = os.getenv("JARVIS_LLM_MODEL", "qwen3.5:4b")
LLM_KEEP_ALIVE = os.getenv("JARVIS_LLM_KEEP_ALIVE", "15m")
