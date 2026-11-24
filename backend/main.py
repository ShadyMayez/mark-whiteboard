from fastapi import FastAPI

from api.health import router as health_router
from api.graph import router as graph_router
from api.interpret import router as interpret_router
from api.transcribe import router as transcribe_router
from api.workflows import router as workflows_router
from api.commands import router as commands_router
from api.stt import router as stt_router
from api.workspace import router as workspace_router

app = FastAPI(title="Friday Voice-to-Whiteboard Backend")
app.include_router(health_router, prefix="/api")
app.include_router(graph_router, prefix="/api")
app.include_router(interpret_router, prefix="/api")
app.include_router(transcribe_router, prefix="/api")
app.include_router(workflows_router, prefix="/api")
app.include_router(commands_router, prefix="/api")
app.include_router(stt_router, prefix="/api")
app.include_router(workspace_router, prefix="/api")
