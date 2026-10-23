from typing import Literal

from pydantic import BaseModel, Field

NodeType = Literal["start", "process", "decision", "end"]


class Node(BaseModel):
    id: str
    type: NodeType
    label: str


class Edge(BaseModel):
    id: str
    source: str
    target: str
    label: str | None = None


class Graph(BaseModel):
    version: int = 1
    title: str = ""
    nodes: list[Node] = Field(default_factory=list)
    edges: list[Edge] = Field(default_factory=list)
    next_node: int = 1
    next_edge: int = 1
