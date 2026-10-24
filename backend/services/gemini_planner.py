"""Gemini API client for ultra-fast, high-accuracy cloud LLM workflow planning."""

import json
import logging
import re
import time
import urllib.error
import urllib.request
from pathlib import Path

from config import GEMINI_API_KEY, GEMINI_MODEL
from models.ai_response import AIPlan
from models.graph import Graph
from models.workflow import WorkflowMetadata, WorkflowRoute
from services.graph_prompt import serialize_graph_for_prompt
from services.ollama import ModelPlan, PlanValidationError

logger = logging.getLogger(__name__)

FALLBACK_MODELS = [
    "gemini-3.1-flash-lite",
    "gemini-3.5-flash",
    "gemini-3-flash-preview",
]


def _clean_json_output(raw: str) -> str:
    cleaned = raw.strip()
    cleaned = re.sub(r"^```(?:json)?\s*", "", cleaned, flags=re.IGNORECASE)
    cleaned = re.sub(r"\s*```$", "", cleaned).strip()
    first_brace = cleaned.find("{")
    last_brace = cleaned.rfind("}")
    if first_brace != -1 and last_brace != -1 and last_brace > first_brace:
        cleaned = cleaned[first_brace : last_brace + 1]
    return cleaned


class GeminiPlannerService:
    def __init__(
        self,
        model: str = GEMINI_MODEL,
        api_key: str = GEMINI_API_KEY,
    ) -> None:
        self.model = model
        self.api_key = api_key
        self.system_prompt = (
            Path(__file__).parents[1] / "prompts" / "graph_system_prompt.txt"
        ).read_text(encoding="utf-8")

    def _execute_request(self, model: str, payload: dict) -> tuple[str, float]:
        url = f"https://generativelanguage.googleapis.com/v1beta/models/{model}:generateContent?key={self.api_key}"
        req = urllib.request.Request(
            url,
            data=json.dumps(payload).encode("utf-8"),
            headers={"Content-Type": "application/json"},
        )
        started = time.perf_counter()
        with urllib.request.urlopen(req, timeout=30) as response:
            body = json.load(response)
        elapsed = (time.perf_counter() - started) * 1000

        candidates = body.get("candidates", [])
        if not candidates:
            raise ValueError(f"Gemini returned no candidates: {body}")
        parts = candidates[0].get("content", {}).get("parts", [])
        if not parts:
            raise ValueError(f"Gemini candidate has no parts: {candidates[0]}")
        raw = parts[0].get("text", "")
        return raw, elapsed

    def _call_gemini(self, system_instruction: str, user_content: str, model: str) -> tuple[str, float]:
        payload = {
            "system_instruction": {"parts": [{"text": system_instruction}]},
            "contents": [{"role": "user", "parts": [{"text": user_content}]}],
            "generationConfig": {
                "responseMimeType": "application/json",
                "temperature": 0.0,
            },
        }
        raw, elapsed = self._execute_request(model, payload)
        logger.info(
            "Gemini response model=%s elapsed=%.1fms chars=%d",
            model,
            elapsed,
            len(raw),
        )
        return raw, elapsed

    def plan(self, transcript: str, graph: Graph, correction: str | None = None) -> ModelPlan:
        prompt = f"{serialize_graph_for_prompt(graph)}\n\nUSER INSTRUCTION\n{transcript}"
        if correction:
            prompt += f"\n\nCORRECTION REQUIRED\n{correction}\nCorrect the plan. Return valid structured JSON only. Do not explain."

        schema = json.dumps(AIPlan.model_json_schema(by_alias=True))
        system = f"{self.system_prompt}\n\nOutput only valid JSON according to this schema:\n{schema}"

        models_to_try = [self.model] + [m for m in FALLBACK_MODELS if m != self.model]
        last_error = None
        raw = ""
        elapsed = 0.0

        for candidate_model in models_to_try:
            try:
                raw, elapsed = self._call_gemini(system, prompt, candidate_model)
                cleaned = _clean_json_output(raw)
                plan = AIPlan.model_validate_json(cleaned)
                return ModelPlan(plan=plan, elapsed_ms=elapsed, raw=raw)
            except Exception as exc:
                last_error = exc
                logger.warning("Gemini model %s failed: %s", candidate_model, exc)
                continue

        if last_error:
            raise PlanValidationError(str(last_error), raw) from last_error
        raise PlanValidationError("All Gemini models failed to respond", raw)


class GeminiWorkflowRouter:
    def __init__(
        self,
        model: str = GEMINI_MODEL,
        api_key: str = GEMINI_API_KEY,
    ) -> None:
        self.model = model
        self.api_key = api_key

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
            "system_instruction": {"parts": [{"text": system}]},
            "contents": [{"role": "user", "parts": [{"text": prompt}]}],
            "generationConfig": {
                "responseMimeType": "application/json",
                "temperature": 0.0,
            },
        }
        url = f"https://generativelanguage.googleapis.com/v1beta/models/{self.model}:generateContent?key={self.api_key}"
        req = urllib.request.Request(
            url,
            data=json.dumps(payload).encode("utf-8"),
            headers={"Content-Type": "application/json"},
        )
        with urllib.request.urlopen(req, timeout=30) as response:
            body = json.load(response)
        raw = body["candidates"][0]["content"]["parts"][0].get("text", "")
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
