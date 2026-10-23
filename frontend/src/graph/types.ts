// TODO: generate these types from the backend Pydantic Graph schema once that
// schema exists. They are frontend-owned only for the Phase 3 renderer.
export type NodeType = "start" | "process" | "decision" | "end";

export interface GraphNode {
  id: string;
  type: NodeType;
  label: string;
}

export interface GraphEdge {
  id: string;
  source: string;
  target: string;
  label?: string | null;
}

export interface Graph {
  version: number;
  title: string;
  nodes: GraphNode[];
  edges: GraphEdge[];
}
