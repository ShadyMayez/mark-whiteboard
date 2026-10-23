from fastapi import APIRouter

from models.workflow import WorkflowRoute, WorkflowRouteRequest
from services.workflow_router import WorkflowRouter

router = APIRouter()
workflow_router = WorkflowRouter()


@router.post("/workflows/route", response_model=WorkflowRoute)
def route_workflow(request: WorkflowRouteRequest) -> WorkflowRoute:
    return workflow_router.route(request.transcript, request.workflows, request.active_workflow_id)
