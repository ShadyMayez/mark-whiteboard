import json
from pathlib import Path

from fastapi.testclient import TestClient

from main import app


def test_graph_apply_endpoint() -> None:
    graph = json.loads((Path(__file__).parent / "fixtures" / "onboarding.json").read_text())
    response = TestClient(app).post("/api/graph/apply", json={"graph": graph, "operations": [{"op": "rename", "ref": "Welcome Message", "label": "Send Welcome Message"}]})
    assert response.status_code == 200
    body = response.json()
    assert body["status"] == "applied"
    assert next(node for node in body["graph"]["nodes"] if node["id"] == "n6")["label"] == "Send Welcome Message"
