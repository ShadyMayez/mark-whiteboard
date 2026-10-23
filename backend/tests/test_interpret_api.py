from fastapi.testclient import TestClient

import api.interpret as interpret_api
from main import app
from models.ai_response import InterpretResult
from models.graph import Graph


class FakePlanner:
    def interpret(self, transcript: str, graph: Graph) -> InterpretResult:
        return InterpretResult(status="clarification", graph=graph, question="Which step?")


def test_interpret_endpoint_with_fake_planner(monkeypatch) -> None:
    monkeypatch.setattr(interpret_api, "planner", FakePlanner())
    response = TestClient(app).post("/api/interpret", json={"transcript": "profile", "graph": {}})
    assert response.status_code == 200
    assert response.json()["status"] == "clarification"
    assert response.json()["question"] == "Which step?"
