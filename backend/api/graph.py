from fastapi import APIRouter

from models.operations import ApplyResult, GraphApplyRequest
from services.graph_engine import apply_operations

router = APIRouter()


@router.post("/graph/apply", response_model=ApplyResult)
def apply_graph_operations(request: GraphApplyRequest) -> ApplyResult:
    return apply_operations(request.graph, request.operations)
