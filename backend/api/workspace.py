"""Per-tenant workspace storage.

Each tenant runs in its own container with its own volume mounted at
MARK_DATA_DIR, so this file is that user's sessions, workflows and drawings.
"""

import json
import os
import tempfile
from pathlib import Path
from typing import Any

from fastapi import APIRouter, Body, HTTPException

router = APIRouter()

MAX_WORKSPACE_BYTES = 20 * 1024 * 1024


def _workspace_path() -> Path:
    return Path(os.getenv("MARK_DATA_DIR", Path(__file__).resolve().parents[1] / "data" / "local")) / "workspace.json"


@router.get("/workspace")
def read_workspace() -> dict[str, Any]:
    path = _workspace_path()
    if not path.is_file():
        return {"workspace": None}
    try:
        return {"workspace": json.loads(path.read_text(encoding="utf-8"))}
    except (OSError, json.JSONDecodeError):
        return {"workspace": None}


@router.put("/workspace")
def write_workspace(workspace: dict[str, Any] = Body(..., embed=True)) -> dict[str, Any]:
    payload = json.dumps(workspace, ensure_ascii=False, separators=(",", ":"))
    if len(payload.encode("utf-8")) > MAX_WORKSPACE_BYTES:
        raise HTTPException(status_code=413, detail="Workspace is too large to save.")
    path = _workspace_path()
    path.parent.mkdir(parents=True, exist_ok=True)
    # Write atomically so a crash mid-save never corrupts the user's board.
    with tempfile.NamedTemporaryFile("w", encoding="utf-8", dir=path.parent, delete=False, suffix=".tmp") as handle:
        handle.write(payload)
        temp_name = handle.name
    os.replace(temp_name, path)
    return {"saved": True, "bytes": len(payload)}
