from typing import Literal

from pydantic import BaseModel, ConfigDict, Field


class WorkflowMetadata(BaseModel):
    id: str
    title: str
    summary: str
    node_labels: list[str] = Field(default_factory=list)


class WorkflowRouteRequest(BaseModel):
    transcript: str
    workflows: list[WorkflowMetadata] = Field(default_factory=list)
    active_workflow_id: str | None = None


class WorkflowRoute(BaseModel):
    model_config = ConfigDict(extra="forbid")
    action: Literal["existing_workflow", "new_workflow", "clarification"]
    workflow_id: str | None = None
    question: str | None = None
    candidates: list[str] = Field(default_factory=list)
    method: Literal["rule", "deterministic", "llm"] = "rule"
