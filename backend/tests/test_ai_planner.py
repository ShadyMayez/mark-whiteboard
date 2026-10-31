import json
from pathlib import Path

import pytest
from pydantic import ValidationError

from models.ai_response import AIPlan
from models.graph import Graph
from services.ai_planner import AIPlanner, build_new_graph
from services.ollama import ModelPlan


def onboarding() -> Graph:
    return Graph.model_validate_json((Path(__file__).parent / "fixtures" / "onboarding.json").read_text())


class FakeModel:
    def __init__(self, responses: list[AIPlan | Exception]) -> None:
        self.responses = responses
        self.calls: list[str | None] = []

    def plan(self, transcript: str, graph: Graph, correction: str | None = None) -> ModelPlan:
        self.calls.append(correction)
        response = self.responses.pop(0)
        if isinstance(response, Exception):
            raise response
        return ModelPlan(plan=response, elapsed_ms=10, raw=response.model_dump_json())


def test_ai_plan_alias_schema_and_invalid_response() -> None:
    plan = AIPlan.model_validate({"intent": "modify_diagram", "operations": [{"op": "connect", "from": "A", "to": "B"}]})
    assert plan.operations[0].from_ref == "A" and plan.operations[0].to_ref == "B"
    with pytest.raises(ValidationError):
        AIPlan.model_validate({"intent": "wrong"})


def test_new_diagram_temporary_keys_become_backend_ids() -> None:
    plan = AIPlan.model_validate({"intent": "new_diagram", "title": "Flow", "new_nodes": [{"key": "a", "type": "start", "label": "Start"}, {"key": "b", "type": "end", "label": "End"}], "new_edges": [{"from": "a", "to": "b", "label": None}]})
    graph = build_new_graph(plan)
    assert [node.id for node in graph.nodes] == ["n1", "n2"]
    assert graph.edges[0].id == "e1" and graph.edges[0].source == "n1"


def test_new_diagram_rejects_missing_temporary_key() -> None:
    plan = AIPlan.model_validate({"intent": "new_diagram", "new_nodes": [{"key": "a", "type": "start", "label": "Start"}], "new_edges": [{"from": "a", "to": "missing"}]})
    with pytest.raises(ValueError, match="unknown temporary key"):
        build_new_graph(plan)


def test_new_diagram_rejects_duplicate_labels() -> None:
    plan = AIPlan.model_validate({"intent": "new_diagram", "new_nodes": [{"key": "a", "type": "process", "label": "Review"}, {"key": "b", "type": "process", "label": "REVIEW"}]})
    with pytest.raises(ValueError, match="duplicate node label"):
        build_new_graph(plan)


def test_one_retry_then_success() -> None:
    good = AIPlan.model_validate({"intent": "modify_diagram", "operations": [{"op": "rename", "ref": "Welcome Message", "label": "Send Welcome Message"}]})
    model = FakeModel([ValueError("bad JSON"), good])
    result = AIPlanner(model).interpret("rename", onboarding())
    assert result.status == "applied" and len(model.calls) == 2
    assert "bad JSON" in (model.calls[1] or "")


def test_clarification_returns_original_graph() -> None:
    graph = onboarding()
    plan = AIPlan(intent="clarification", question="Which profile step?")
    result = AIPlanner(FakeModel([plan])).interpret("profile", graph)
    assert result.status == "clarification" and result.graph == graph


def test_failed_retry_preserves_original_graph() -> None:
    graph = onboarding()
    original = graph.model_dump()
    invalid = AIPlan.model_validate({"intent": "modify_diagram", "operations": [{"op": "connect", "from": "Start", "to": "Start"}]})
    result = AIPlanner(FakeModel([invalid, invalid])).interpret("bad", graph)
    assert result.status == "rejected"
    assert result.graph.model_dump() == original and graph.model_dump() == original


@pytest.mark.parametrize(
    "transcript, expected",
    [
        ("اربط بين Step A و Step B", ("Step A", "Step B")),
        ("connect between Step A and Step B", ("Step A", "Step B")),
        ("link Step A and Step B", ("Step A", "Step B")),
        ("اربط Chapter One بـ Chapter Three", None),
        ("connect Step A to Step B", None),
        ("connect Step A and Step B to Step C", None),
        ("connect Step A to Step B and Step C", None),
        ("وصل Welcome Message بـ End", None),
    ],
)
def test_symmetric_connect_detection(transcript: str, expected: tuple[str, str] | None) -> None:
    from services.ai_planner import symmetric_connect_pair

    assert symmetric_connect_pair(transcript) == expected


def test_directed_arabic_connect_is_applied_not_questioned() -> None:
    graph = onboarding()
    labels = [node.label for node in graph.nodes if node.type == "process"]
    plan = AIPlan.model_validate({"intent": "modify_diagram", "operations": [{"op": "connect", "from": labels[-1], "to": labels[0]}]})
    result = AIPlanner(FakeModel([plan])).interpret(f"اربط {labels[-1]} بـ {labels[0]}", graph)
    assert result.status == "applied"


def _flow(edges: list[dict]) -> AIPlan:
    return AIPlan.model_validate({
        "intent": "new_diagram",
        "title": "Approval",
        "new_nodes": [
            {"key": "s", "type": "start", "label": "Start"},
            {"key": "a", "type": "process", "label": "Submit Request"},
            {"key": "d", "type": "decision", "label": "Approved?"},
            {"key": "p", "type": "process", "label": "Process Request"},
            {"key": "e", "type": "end", "label": "End"},
        ],
        "new_edges": edges,
    })


def test_new_diagram_with_design_issues_gets_one_self_review() -> None:
    sloppy = _flow([
        {"from": "s", "to": "a"}, {"from": "a", "to": "d"}, {"from": "d", "to": "p"}, {"from": "d", "to": "e"},
    ])
    clean = _flow([
        {"from": "s", "to": "a"}, {"from": "a", "to": "d"}, {"from": "d", "to": "p", "label": "Yes"},
        {"from": "d", "to": "a", "label": "No"}, {"from": "p", "to": "e"},
    ])
    model = FakeModel([sloppy, clean])
    result = AIPlanner(model).interpret("approval flow", Graph())
    assert result.status == "applied" and len(model.calls) == 2
    assert model.calls[1] is not None and "design issues" in model.calls[1]
    assert {edge.label for edge in result.graph.edges} >= {"Yes", "No"}


def test_self_review_failure_keeps_the_first_valid_diagram() -> None:
    sloppy = _flow([
        {"from": "s", "to": "a"}, {"from": "a", "to": "d"}, {"from": "d", "to": "p"}, {"from": "d", "to": "e"},
    ])
    model = FakeModel([sloppy, ValueError("bad JSON")])
    result = AIPlanner(model).interpret("approval flow", Graph())
    assert result.status == "applied" and len(result.graph.nodes) == 3


def test_start_and_end_nodes_are_removed_from_new_diagrams() -> None:
    plan = _flow([
        {"from": "s", "to": "a"}, {"from": "a", "to": "d"}, {"from": "d", "to": "p", "label": "Yes"},
        {"from": "d", "to": "a", "label": "No"}, {"from": "p", "to": "e"},
    ])
    graph = build_new_graph(plan)
    assert {node.type for node in graph.nodes} == {"process", "decision"}
    assert [node.label for node in graph.nodes] == ["Submit Request", "Approved?", "Process Request"]
    assert len(graph.edges) == 3 and all(edge.source != edge.target for edge in graph.edges)


def test_arabic_labels_trigger_an_english_retry() -> None:
    arabic = AIPlan.model_validate({"intent": "new_diagram", "title": "طلب إجازة", "new_nodes": [{"key": "s", "type": "start", "label": "البداية"}, {"key": "e", "type": "end", "label": "النهاية"}], "new_edges": [{"from": "s", "to": "e"}]})
    english = AIPlan.model_validate({"intent": "new_diagram", "title": "Leave Request", "new_nodes": [{"key": "s", "type": "start", "label": "Start"}, {"key": "e", "type": "end", "label": "End"}], "new_edges": [{"from": "s", "to": "e"}]})
    model = FakeModel([arabic, english])
    result = AIPlanner(model).interpret("اعمل فلو لطلب إجازة", Graph())
    assert result.status == "applied" and result.graph.title == "Leave Request"
    assert "not English" in (model.calls[1] or "")


def test_arabic_operation_label_is_retried_in_english() -> None:
    arabic = AIPlan.model_validate({"intent": "modify_diagram", "operations": [{"op": "rename", "ref": "Welcome Message", "label": "رسالة ترحيب"}]})
    english = AIPlan.model_validate({"intent": "modify_diagram", "operations": [{"op": "rename", "ref": "Welcome Message", "label": "Send Welcome Email"}]})
    model = FakeModel([arabic, english])
    result = AIPlanner(model).interpret("غير Welcome Message لـ رسالة ترحيب", onboarding())
    assert result.status == "applied" and any(node.label == "Send Welcome Email" for node in result.graph.nodes)
