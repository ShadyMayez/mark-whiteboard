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
    plan = AIPlan.model_validate({"intent": "new_diagram", "new_nodes": [{"key": "a", "type": "start", "label": "Start"}, {"key": "b", "type": "process", "label": "START"}]})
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
