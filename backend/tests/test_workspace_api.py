from fastapi.testclient import TestClient

from main import app


def test_workspace_round_trip(tmp_path, monkeypatch) -> None:
    monkeypatch.setenv("MARK_DATA_DIR", str(tmp_path))
    client = TestClient(app)
    assert client.get("/api/workspace").json() == {"workspace": None}
    workspace = {"version": 4, "sessions": [{"id": "s1", "title": "Demo"}], "activeSessionId": "s1"}
    assert client.put("/api/workspace", json={"workspace": workspace}).json()["saved"] is True
    assert client.get("/api/workspace").json() == {"workspace": workspace}
    assert (tmp_path / "workspace.json").is_file()


def test_corrupt_workspace_reads_as_empty(tmp_path, monkeypatch) -> None:
    monkeypatch.setenv("MARK_DATA_DIR", str(tmp_path))
    (tmp_path / "workspace.json").write_text("{not json", encoding="utf-8")
    assert TestClient(app).get("/api/workspace").json() == {"workspace": None}
