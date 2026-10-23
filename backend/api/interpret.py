from fastapi import APIRouter

from models.ai_response import InterpretRequest, InterpretResult
from services.ai_planner import AIPlanner

router = APIRouter()
planner = AIPlanner()


@router.post("/interpret", response_model=InterpretResult)
def interpret(request: InterpretRequest) -> InterpretResult:
    return planner.interpret(request.transcript, request.graph)
