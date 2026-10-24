import json
import time
import urllib.request
from dataclasses import dataclass
from pathlib import Path

from config import LLM_KEEP_ALIVE, OLLAMA_MODEL, OLLAMA_URL
from models.ai_response import AIPlan
from models.graph import Graph
from services.graph_prompt import serialize_graph_for_prompt


@dataclass
class ModelPlan:
    plan: AIPlan
    elapsed_ms: float
    raw: str


class PlanValidationError(ValueError):
    def __init__(self, message: str, raw: str) -> None:
        super().__init__(message)
        self.raw = raw


def _strict_output_schema() -> dict:
    """Require the flat plan envelope so Ollama cannot omit empty arrays/nulls."""
    schema = AIPlan.model_json_schema(by_alias=True)
    schema["required"] = list(schema["properties"])
    return schema


class OllamaService:
    def __init__(self, model: str = OLLAMA_MODEL, base_url: str = OLLAMA_URL) -> None:
        self.model = model
        self.base_url = base_url.rstrip("/")
        self.system_prompt = (Path(__file__).parents[1] / "prompts" / "graph_system_prompt.txt").read_text(encoding="utf-8")

    def plan(self, transcript: str, graph: Graph, correction: str | None = None) -> ModelPlan:
        prompt = f"{serialize_graph_for_prompt(graph)}\n\nUSER INSTRUCTION\n{transcript}"
        if correction:
            prompt += f"\n\nCORRECTION REQUIRED\n{correction}\nCorrect the plan. Return valid structured output only. Do not explain."
        payload = {
            "model": self.model,
            "system": self.system_prompt,
            "prompt": prompt,
            "stream": False,
            "format": _strict_output_schema(),
            "think": False,
            "keep_alive": LLM_KEEP_ALIVE,
            "options": {"temperature": 0, "seed": 7, "num_predict": 1200},
        }
        request = urllib.request.Request(
            f"{self.base_url}/api/generate",
            data=json.dumps(payload).encode(),
            headers={"Content-Type": "application/json"},
        )
        started = time.perf_counter()
        with urllib.request.urlopen(request, timeout=240) as response:
            body = json.load(response)
        elapsed = (time.perf_counter() - started) * 1000
        raw = body.get("response", "")
        try:
            plan = AIPlan.model_validate_json(raw)
        except Exception as exc:
            raise PlanValidationError(str(exc), raw) from exc
        return ModelPlan(plan=plan, elapsed_ms=elapsed, raw=raw)
