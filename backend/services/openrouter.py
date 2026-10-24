"""OpenRouter API client for fast cloud LLM workflow planning."""

import json
import logging
import re
import time
import urllib.error
import urllib.request
from pathlib import Path

from config import OPENROUTER_API_KEY, OPENROUTER_MODEL, OPENROUTER_URL
from models.ai_response import AIPlan
from models.graph import Graph
from models.workflow import WorkflowMetadata, WorkflowRoute
from services.graph_prompt import serialize_graph_for_prompt
from services.ollama import ModelPlan, PlanValidationError

logger = logging.getLogger(__name__)

FALLBACK_MODELS = [
    "openrouter/free",
]

_openrouter_rate_limited_until: float = 0.0


def is_openrouter_rate_limited() -> bool:
    return time.time() < _openrouter_rate_limited_until


def mark_openrouter_rate_limited(cooldown_seconds: float = 60.0) -> None:
    global _openrouter_rate_limited_until
    _openrouter_rate_limited_until = time.time() + cooldown_seconds


def _clean_json_output(raw: str) -> str:
    cleaned = raw.strip()
    cleaned = re.sub(r"^```(?:json)?\s*", "", cleaned, flags=re.IGNORECASE)
    cleaned = re.sub(r"\s*```$", "", cleaned).strip()
    first_brace = cleaned.find("{")
    last_brace = cleaned.rfind("}")
    if first_brace != -1 and last_brace != -1 and last_brace > first_brace:
        cleaned = cleaned[first_brace : last_brace + 1]
    return cleaned


class OpenRouterService:
    def __init__(
        self,
        model: str = OPENROUTER_MODEL,
        api_key: str = OPENROUTER_API_KEY,
        base_url: str = OPENROUTER_URL,
    ) -> None:
        self.model = model
        self.api_key = api_key
        self.base_url = base_url.rstrip("/")
        self.system_prompt = (
            Path(__file__).parents[1] / "prompts" / "graph_system_prompt.txt"
        ).read_text(encoding="utf-8")

    def _execute_request(self, payload: dict) -> tuple[str, float, dict]:
        req = urllib.request.Request(
            f"{self.base_url}/chat/completions",
            data=json.dumps(payload).encode("utf-8"),
            headers={
                "Authorization": f"Bearer {self.api_key}",
                "Content-Type": "application/json",
                "HTTP-Referer": "http://localhost:5173",
                "X-Title": "Mark Whiteboard",
            },
        )
        started = time.perf_counter()
        with urllib.request.urlopen(req, timeout=45) as response:
            body = json.load(response)
        elapsed = (time.perf_counter() - started) * 1000
        raw = body["choices"][0]["message"].get("content", "")
        usage = body.get("usage", {})
        return raw, elapsed, usage

    def _call_openrouter(self, messages: list[dict], model: str) -> tuple[str, float]:
        payload = {
            "model": model,
            "messages": messages,
            "response_format": {"type": "json_object"},
            "provider": {
                "require_parameters": True,
            },
            "temperature": 0.0,
            "include_reasoning": False,
        }
        raw, elapsed, usage = self._execute_request(payload)
        logger.info(
            "OpenRouter response model=%s elapsed=%.1fms prompt_tokens=%s completion_tokens=%s",
            model,
            elapsed,
            usage.get("prompt_tokens", 0),
            usage.get("completion_tokens", 0),
        )
        return raw, elapsed


    def plan(self, transcript: str, graph: Graph, correction: str | None = None) -> ModelPlan:
        prompt = f"{serialize_graph_for_prompt(graph)}\n\nUSER INSTRUCTION\n{transcript}"
        if correction:
            prompt += f"\n\nCORRECTION REQUIRED\n{correction}\nCorrect the plan. Return valid structured JSON only. Do not explain."

        schema = json.dumps(AIPlan.model_json_schema(by_alias=True))
        system = f"{self.system_prompt}\n\nOutput only valid JSON according to this schema:\n{schema}"
        messages = [
            {"role": "system", "content": system},
            {"role": "user", "content": prompt},
        ]

        if is_openrouter_rate_limited():
            raise PlanValidationError("OpenRouter is in rate-limit cooldown (429)", "")

        models_to_try = [self.model] + [m for m in FALLBACK_MODELS if m != self.model]
        last_error = None
        raw = ""
        elapsed = 0.0

        for candidate_model in models_to_try:
            try:
                raw, elapsed = self._call_openrouter(messages, candidate_model)
                cleaned = _clean_json_output(raw)
                plan = AIPlan.model_validate_json(cleaned)
                return ModelPlan(plan=plan, elapsed_ms=elapsed, raw=raw)
            except Exception as exc:
                last_error = exc
                logger.warning("OpenRouter model %s failed: %s", candidate_model, exc)
                if "429" in str(exc):
                    mark_openrouter_rate_limited(60.0)
                    break
                continue

        if last_error:
            raise PlanValidationError(str(last_error), raw) from last_error
        raise PlanValidationError("All OpenRouter models failed to respond", raw)


class OpenRouterWorkflowRouter:
    def __init__(
        self,
        model: str = OPENROUTER_MODEL,
        api_key: str = OPENROUTER_API_KEY,
        base_url: str = OPENROUTER_URL,
    ) -> None:
        self.model = model
        self.api_key = api_key
        self.base_url = base_url.rstrip("/")

    def route(self, transcript: str, workflows: list[WorkflowMetadata]) -> WorkflowRoute:
        allowed = [workflow.id for workflow in workflows]
        metadata = "\n\n".join(
            f"[{item.id}]\nTitle: {item.title}\nSummary: {item.summary}\nNodes: {', '.join(item.node_labels)}"
            for item in workflows
        )
        system = (
            "Classify the command as an existing workflow, a new workflow, or clarification. "
            "Select only a supplied workflow_id. If multiple workflows are plausible, ask for clarification. "
            "Return structured JSON only according to the schema: "
            f"{json.dumps(WorkflowRoute.model_json_schema())}"
        )
        prompt = f"WORKFLOWS\n{metadata}\n\nUSER COMMAND\n{transcript}"
        payload = {
            "model": self.model,
            "messages": [
                {"role": "system", "content": system},
                {"role": "user", "content": prompt},
            ],
            "response_format": {"type": "json_object"},
            "temperature": 0.0,
            "include_reasoning": False,
        }
        req = urllib.request.Request(
            f"{self.base_url}/chat/completions",
            data=json.dumps(payload).encode("utf-8"),
            headers={
                "Authorization": f"Bearer {self.api_key}",
                "Content-Type": "application/json",
                "HTTP-Referer": "http://localhost:5173",
                "X-Title": "Mark Whiteboard",
            },
        )
        with urllib.request.urlopen(req, timeout=30) as response:
            body = json.load(response)
        raw = body["choices"][0]["message"].get("content", "")
        cleaned = _clean_json_output(raw)
        route = WorkflowRoute.model_validate_json(cleaned)
        route.method = "llm"
        if route.action == "existing_workflow" and route.workflow_id not in allowed:
            return WorkflowRoute(
                action="clarification",
                question="Which workflow do you want to update?",
                candidates=allowed,
                method="llm",
            )
        return route
