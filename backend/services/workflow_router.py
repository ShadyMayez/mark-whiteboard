import json
import re
import urllib.request
from typing import Protocol

from config import LLM_PROVIDER, LLM_KEEP_ALIVE, LLM_MODEL, OLLAMA_URL
from models.workflow import WorkflowMetadata, WorkflowRoute
from services.openrouter import OpenRouterWorkflowRouter
from services.reference_resolver import normalize_reference

ROUTE_THRESHOLD = 0.34
ROUTE_MARGIN = 0.12
# A command with no vocabulary overlap is a new workflow by default. The
# router should not force unrelated work into the currently open card.
LLM_FALLBACK_MIN_SCORE = 0.15
NEW_FLOW_PATTERN = re.compile(
    r"(?:"
    r"create\s+(?:a\s+)?new\s+(?:flow|workflow|diagram)|"
    r"new\s+(?:flow|workflow|diagram)|"
    r"(?:flow|workflow|diagram)\s+جديد|"
    r"(?:اعمل|عايز|عاوز|أنشئ|انشئ|ابد[اأ]|كريت)\s+(?:flow|workflow|diagram|فلو|ورك\s*فلو|مخطط|دياجرام)|"
    r"(?:أبحث|ابحث|دور)\s+عن\s+(?:flow|workflow|فلو|ورك\s*فلو)"
    r")",
    re.IGNORECASE,
)


class RouterModel(Protocol):
    def route(self, transcript: str, workflows: list[WorkflowMetadata]) -> WorkflowRoute: ...


def _tokens(text: str) -> set[str]:
    return {token for token in normalize_reference(text).split() if len(token) > 2}


def _score(transcript: str, workflow: WorkflowMetadata) -> float:
    query = _tokens(transcript)
    if not query:
        return 0.0
    norm_transcript = normalize_reference(transcript)
    title = _tokens(workflow.title)
    summary = _tokens(workflow.summary)
    labels = _tokens(" ".join(workflow.node_labels))
    title_score = len(query & title) / len(query)
    summary_score = len(query & summary) / len(query)
    label_score = len(query & labels) / len(query)
    exact_title_bonus = 0.35 if workflow.title and normalize_reference(workflow.title) in norm_transcript else 0.0
    exact_label_bonus = 0.25 if any(normalize_reference(label) in norm_transcript for label in workflow.node_labels) else 0.0
    return min(1.0, max(title_score, summary_score, label_score) + exact_title_bonus + exact_label_bonus)



class OllamaWorkflowRouter:
    def route(self, transcript: str, workflows: list[WorkflowMetadata]) -> WorkflowRoute:
        allowed = [workflow.id for workflow in workflows]
        metadata = "\n\n".join(
            f"[{item.id}]\nTitle: {item.title}\nSummary: {item.summary}\nNodes: {', '.join(item.node_labels)}" for item in workflows
        )
        system = "Classify the command as an existing workflow, a new workflow, or clarification. Select only a supplied workflow_id. If multiple workflows are plausible, ask for clarification. Return structured JSON only."
        schema = WorkflowRoute.model_json_schema()
        schema["required"] = list(schema["properties"])
        payload = {
            "model": LLM_MODEL, "system": system, "prompt": f"WORKFLOWS\n{metadata}\n\nUSER COMMAND\n{transcript}",
            "stream": False, "format": schema, "think": False, "keep_alive": LLM_KEEP_ALIVE,
            "options": {"temperature": 0, "seed": 7, "num_predict": 180},
        }
        request = urllib.request.Request(f"{OLLAMA_URL.rstrip('/')}/api/generate", data=json.dumps(payload).encode(), headers={"Content-Type": "application/json"})
        with urllib.request.urlopen(request, timeout=120) as response:
            body = json.load(response)
        route = WorkflowRoute.model_validate_json(body.get("response", ""))
        route.method = "llm"
        if route.action == "existing_workflow" and route.workflow_id not in allowed:
            return WorkflowRoute(action="clarification", question="Which workflow do you want to update?", candidates=allowed, method="llm")
        return route


class WorkflowRouter:
    def __init__(self, model: RouterModel | None = None) -> None:
        if model is not None:
            self.model = model
        elif LLM_PROVIDER == "gemini":
            from services.gemini_planner import GeminiWorkflowRouter
            self.model = GeminiWorkflowRouter()
        elif LLM_PROVIDER == "openrouter":
            self.model = OpenRouterWorkflowRouter()
        else:
            self.model = OllamaWorkflowRouter()

    def route(self, transcript: str, workflows: list[WorkflowMetadata], active_workflow_id: str | None = None) -> WorkflowRoute:
        if not workflows or NEW_FLOW_PATTERN.search(transcript):
            return WorkflowRoute(action="new_workflow", method="rule")
        ranked = sorted(((_score(transcript, workflow), workflow) for workflow in workflows), key=lambda item: (-item[0], item[1].id))
        best_score, best = ranked[0]
        second_score = ranked[1][0] if len(ranked) > 1 else 0.0
        if best_score >= ROUTE_THRESHOLD and best_score - second_score >= ROUTE_MARGIN:
            return WorkflowRoute(action="existing_workflow", workflow_id=best.id, method="deterministic")
        if len(ranked) > 1 and best_score >= ROUTE_THRESHOLD and best_score - second_score < ROUTE_MARGIN:
            candidates = [item.id for score, item in ranked if best_score - score < ROUTE_MARGIN]
            return WorkflowRoute(action="clarification", question="Which workflow do you want to update?", candidates=candidates, method="deterministic")
        if best_score < LLM_FALLBACK_MIN_SCORE:
            return WorkflowRoute(action="new_workflow", method="rule")
        try:
            route = self.model.route(transcript, workflows)
        except Exception:
            return WorkflowRoute(action="new_workflow", method="rule")
        if route.action == "existing_workflow" and route.workflow_id not in {item.id for item in workflows}:
            return WorkflowRoute(action="clarification", question="Which workflow do you want to update?", candidates=[item.id for item in workflows], method="llm")
        return route
