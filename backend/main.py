from fastapi import FastAPI

from api.health import router as health_router

app = FastAPI(title="Jarvis Voice-to-Whiteboard Backend")
app.include_router(health_router, prefix="/api")
