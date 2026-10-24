import json
import socket
import urllib.error
from unittest.mock import MagicMock, patch

import pytest

from models.ai_response import AIPlan
from models.graph import Edge, Graph, Node
from models.workflow import WorkflowMetadata, WorkflowRoute
from services.ai_planner import AIPlanner
from services.openrouter import OpenRouterService, OpenRouterWorkflowRouter, _clean_json_output
from services.workflow_router import WorkflowRouter


def test_clean_json_output():
    raw_markdown = """```json
    {"intent": "new_diagram", "title": "Test Flow"}
    ```"""
    cleaned = _clean_json_output(raw_markdown)
    data = json.loads(cleaned)
    assert data["intent"] == "new_diagram"
    assert data["title"] == "Test Flow"

    raw_with_text = """Some preamble text before json
    {"intent": "clarification", "question": "Which step?"}
    Some trailing notes"""
    cleaned2 = _clean_json_output(raw_with_text)
    data2 = json.loads(cleaned2)
    assert data2["intent"] == "clarification"


def test_openrouter_service_plan():
    service = OpenRouterService(api_key="test-key")
    expected_response = {
        "choices": [
            {
                "message": {
                    "content": json.dumps({
                        "intent": "new_diagram",
                        "title": "Onboarding Flow",
                        "new_nodes": [
                            {"key": "a", "type": "start", "label": "Start"},
                            {"key": "b", "type": "end", "label": "End"}
                        ],
                        "new_edges": [
                            {"from": "a", "to": "b", "label": None}
                        ],
                        "operations": [],
                        "question": None,
                        "reply": "Created workflow"
                    })
                }
            }
        ]
    }

    mock_resp = MagicMock()
    mock_resp.__enter__.return_value = mock_resp

    with patch("urllib.request.urlopen", return_value=mock_resp):
        with patch("json.load", return_value=expected_response):
            model_plan = service.plan("create onboarding", Graph(title="Empty", nodes=[], edges=[]))
            assert model_plan.plan.intent == "new_diagram"
            assert model_plan.plan.title == "Onboarding Flow"
            assert len(model_plan.plan.new_nodes) == 2


def test_openrouter_malformed_response():
    service = OpenRouterService(api_key="test-key")
    bad_response = {
        "choices": [{"message": {"content": "This is completely invalid non-json output"}}]
    }
    mock_resp = MagicMock()
    mock_resp.__enter__.return_value = mock_resp

    with patch("urllib.request.urlopen", return_value=mock_resp):
        with patch("json.load", return_value=bad_response):
            with pytest.raises(Exception):
                service.plan("create flow", Graph(title="Empty", nodes=[], edges=[]))


def test_openrouter_timeout():
    service = OpenRouterService(api_key="test-key")

    with patch("urllib.request.urlopen", side_effect=socket.timeout("Request timed out")):
        with pytest.raises(Exception):
            service.plan("create flow", Graph(title="Empty", nodes=[], edges=[]))


def test_openrouter_http_error():
    service = OpenRouterService(api_key="test-key")
    err = urllib.error.HTTPError(
        url="https://openrouter.ai/api/v1/chat/completions",
        code=500,
        msg="Internal Server Error",
        hdrs={},
        fp=MagicMock(),
    )

    with patch("urllib.request.urlopen", side_effect=err):
        with pytest.raises(Exception):
            service.plan("create flow", Graph(title="Empty", nodes=[], edges=[]))


def test_openrouter_schema_rejection_and_one_retry():
    original_graph = Graph(
        title="User Flow",
        nodes=[Node(id="n1", type="start", label="Start"), Node(id="n2", type="end", label="End")],
        edges=[Edge(id="e1", source="n1", target="n2")],
    )

    mock_model = MagicMock()
    mock_model.plan.side_effect = [
        # Attempt 1 returns modify_diagram with empty operations (schema error)
        MagicMock(
            plan=AIPlan(
                intent="modify_diagram",
                title="User Flow",
                operations=[],
            ),
            elapsed_ms=500.0,
            raw="{}",
        ),
        # Attempt 2 returns valid modify operation
        MagicMock(
            plan=AIPlan(
                intent="modify_diagram",
                title="User Flow",
                operations=[{"op": "add_step", "from": "Start", "label": "Login", "node_type": "process"}],
            ),
            elapsed_ms=500.0,
            raw="{}",
        ),
    ]

    planner = AIPlanner(mock_model)
    result = planner.interpret("بعد Start ضيف Login", original_graph)

    assert result.status == "applied"
    assert any(n.label == "Login" for n in result.graph.nodes)
    assert mock_model.plan.call_count == 2
    # Verify correction was passed on attempt 2
    assert "Exact error:" in mock_model.plan.call_args_list[1][0][2]


def test_graph_unchanged_on_failure():
    original_graph = Graph(
        title="Protected Flow",
        nodes=[Node(id="n1", type="start", label="Start"), Node(id="n2", type="end", label="End")],
        edges=[Edge(id="e1", source="n1", target="n2")],
    )

    mock_model = MagicMock()
    # Fails repeatedly
    mock_model.plan.side_effect = Exception("All OpenRouter models failed to respond")

    planner = AIPlanner(mock_model)
    result = planner.interpret("invalid instructions", original_graph)

    assert result.status == "rejected"
    assert result.graph.model_dump() == original_graph.model_dump()
    assert "AI planner is unavailable." in result.errors


def test_deterministic_routing_avoids_llm_route_call():
    mock_llm = MagicMock()
    router = WorkflowRouter(mock_llm)

    workflows = [
        WorkflowMetadata(
            id="w1",
            title="User Onboarding",
            summary="Create Account -> Email Verification",
            node_labels=["Create Account", "Email Verification"],
        ),
        WorkflowMetadata(
            id="w2",
            title="Payment Processing",
            summary="Charge Card -> Receipt",
            node_labels=["Charge Card", "Receipt"],
        ),
    ]

    # Obvious match for User Onboarding
    route = router.route("في الـ User Onboarding ضيف خطوة SMS", workflows)
    assert route.action == "existing_workflow"
    assert route.workflow_id == "w1"
    assert route.method == "deterministic"
    # LLM router should NOT have been called
    assert mock_llm.route.call_count == 0


def test_new_workflow_fast_path():
    mock_llm = MagicMock()
    router = WorkflowRouter(mock_llm)

    workflows = [
        WorkflowMetadata(
            id="w1",
            title="Existing Flow",
            summary="Step 1 -> Step 2",
            node_labels=["Step 1", "Step 2"],
        )
    ]

    for transcript in [
        "اعمل flow جديد اسمه Customer Portal",
        "اعمل workflow جديد للـ Invoicing",
        "create new workflow for Inventory",
        "new flow called Checkout",
    ]:
        route = router.route(transcript, workflows)
        assert route.action == "new_workflow"
        assert route.method == "rule"

    assert mock_llm.route.call_count == 0


def test_openrouter_workflow_router():
    router = OpenRouterWorkflowRouter(api_key="test-key")
    expected_response = {
        "choices": [
            {
                "message": {
                    "content": json.dumps({
                        "action": "existing_workflow",
                        "workflow_id": "wf-1",
                        "question": None,
                        "candidates": []
                    })
                }
            }
        ]
    }

    mock_resp = MagicMock()
    mock_resp.__enter__.return_value = mock_resp

    with patch("urllib.request.urlopen", return_value=mock_resp):
        with patch("json.load", return_value=expected_response):
            workflows = [
                WorkflowMetadata(id="wf-1", title="Support Ticket", summary="Handle tickets", node_labels=["Receive", "Resolve"])
            ]
            route = router.route("add verification", workflows)
            assert route.action == "existing_workflow"
            assert route.workflow_id == "wf-1"
            assert route.method == "llm"
