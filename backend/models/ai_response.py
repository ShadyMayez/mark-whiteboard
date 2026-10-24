from typing import Literal

from pydantic import BaseModel, ConfigDict, Field

from models.graph import Graph, NodeType
from models.operations import GraphOperation, OperationType


class PlannedOperation(BaseModel):
    model_config = ConfigDict(populate_by_name=True, extra="forbid")
    op: OperationType = Field(description="The single requested graph operation")
    ref: str | None = Field(default=None, description="Existing target node label; use only for rename or remove")
    from_ref: str | None = Field(default=None, alias="from", description="Existing source/predecessor node label; required for add_step, insert_between, connect, disconnect, and set_edge_label")
    to_ref: str | None = Field(default=None, alias="to", description="Existing destination/successor node label; required for insert_between, connect, disconnect, and set_edge_label")
    label: str | None = Field(default=None, description="New node label for add_step/insert_between, or replacement node label for rename; never an edge label")
    node_type: NodeType | None = Field(default=None, description="Type of a newly added node; normally process")
    edge_label: str | None = Field(default=None, description="Arrow label for connect or set_edge_label, such as Failed, Retry, Yes, or No")
    reconnect: bool | None = Field(default=None, description="For remove only: whether to reconnect predecessors to successors")


class PlannedNewNode(BaseModel):
    model_config = ConfigDict(extra="forbid")
    key: str
    type: NodeType
    label: str


class PlannedNewEdge(BaseModel):
    model_config = ConfigDict(populate_by_name=True, extra="forbid")
    from_key: str = Field(alias="from")
    to_key: str = Field(alias="to")
    label: str | None = None


class AIPlan(BaseModel):
    model_config = ConfigDict(extra="forbid")
    intent: Literal["new_diagram", "modify_diagram", "clarification"]
    title: str | None = None
    new_nodes: list[PlannedNewNode] = Field(default_factory=list)
    new_edges: list[PlannedNewEdge] = Field(default_factory=list)
    operations: list[PlannedOperation] = Field(default_factory=list)
    question: str | None = None
    reply: str | None = None
    choices: list[str] = Field(default_factory=list)


class InterpretRequest(BaseModel):
    transcript: str
    graph: Graph


class InterpretResult(BaseModel):
    status: Literal["applied", "clarification", "rejected"]
    graph: Graph | None = None
    summary: str | None = None
    reply: str | None = None
    question: str | None = None
    choices: list[str] = Field(default_factory=list)
    operations_applied: list[GraphOperation] = Field(default_factory=list)
    errors: list[str] = Field(default_factory=list)
    timings_ms: dict[str, float] = Field(default_factory=dict)
