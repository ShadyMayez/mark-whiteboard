from typing import Literal

from pydantic import BaseModel, Field

from models.graph import Graph, NodeType

OperationType = Literal["add_step", "insert_between", "connect", "disconnect", "rename", "remove", "set_edge_label"]


class GraphOperation(BaseModel):
    op: OperationType
    ref: str | None = None
    from_ref: str | None = None
    to_ref: str | None = None
    label: str | None = None
    node_type: NodeType | None = None
    edge_label: str | None = None
    reconnect: bool | None = None


class ValidationResult(BaseModel):
    valid: bool
    errors: list[str] = Field(default_factory=list)
    warnings: list[str] = Field(default_factory=list)


class ApplyResult(BaseModel):
    status: Literal["applied", "rejected"]
    graph: Graph
    summary: str = ""
    errors: list[str] = Field(default_factory=list)
    warnings: list[str] = Field(default_factory=list)


class GraphApplyRequest(BaseModel):
    graph: Graph
    operations: list[GraphOperation]
