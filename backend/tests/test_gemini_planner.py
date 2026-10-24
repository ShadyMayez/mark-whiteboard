import json
from unittest.mock import MagicMock, patch
import pytest

from models.ai_response import AIPlan
from models.graph import Graph
from models.workflow import WorkflowMetadata, WorkflowRoute
from services.gemini_planner import GeminiPlannerService, GeminiWorkflowRouter
from services.ollama import PlanValidationError


SAMPLE_PLAN_JSON = json.dumps({
    "intent": "new_diagram",
    "title": "Onboarding",
    "new_nodes": [
        {"key": "n1", "type": "start", "label": "Start"},
        {"key": "n2", "type": "process", "label": "Step 1"},
        {"key": "n3", "type": "end", "label": "End"},
    ],
    "new_edges": [
        {"from": "n1", "to": "n2", "label": None},
        {"from": "n2", "to": "n3", "label": None},
    ],
    "operations": [],
    "question": None,
    "reply": "Created onboarding flow",
})


def test_gemini_plan_success():
    service = GeminiPlannerService(api_key="test-gemini-key")
    with patch.object(service, "_execute_request", return_value=(SAMPLE_PLAN_JSON, 120.0)):
        result = service.plan("create onboarding flow", Graph(title="Empty", nodes=[], edges=[]))
        assert result.plan.intent == "new_diagram"
        assert result.plan.title == "Onboarding"
        assert len(result.plan.new_nodes) == 3
        assert len(result.plan.new_edges) == 2
        assert result.elapsed_ms == 120.0


def test_gemini_plan_clean_json_markdown():
    service = GeminiPlannerService(api_key="test-gemini-key")
    markdown_wrapped = f"```json\n{SAMPLE_PLAN_JSON}\n```"
    with patch.object(service, "_execute_request", return_value=(markdown_wrapped, 150.0)):
        result = service.plan("create onboarding flow", Graph(title="Empty", nodes=[], edges=[]))
        assert result.plan.intent == "new_diagram"
        assert result.plan.title == "Onboarding"


def test_gemini_plan_failure():
    service = GeminiPlannerService(api_key="test-gemini-key")
    with patch.object(service, "_execute_request", side_effect=Exception("API Error")):
        with pytest.raises(PlanValidationError) as exc_info:
            service.plan("create flow", Graph(title="Empty", nodes=[], edges=[]))
        assert "API Error" in str(exc_info.value)


def test_gemini_workflow_router():
    router = GeminiWorkflowRouter(api_key="test-gemini-key")
    mock_resp = {
        "candidates": [
            {
                "content": {
                    "parts": [
                        {"text": json.dumps({"action": "new_workflow", "workflow_id": None, "question": None, "candidates": []})}
                    ]
                }
            }
        ]
    }
    with patch("urllib.request.urlopen") as mock_url:
        mock_cm = MagicMock()
        mock_cm.read.return_value = json.dumps(mock_resp).encode()
        mock_cm.__enter__.return_value = mock_cm
        mock_url.return_value = mock_cm

        route = router.route("اعمل workflow جديد", [])
        assert route.action == "new_workflow"
        assert route.method == "llm"
