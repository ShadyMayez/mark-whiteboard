// AUTO-GENERATED. DO NOT EDIT DIRECTLY.
// Source: backend/models/graph.py via shared/generate_schema.py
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
  next_node: number;
  next_edge: number;
}
