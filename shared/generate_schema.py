"""Generate the shared Graph JSON Schema and frontend TypeScript types."""

import json
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT / "backend"))

from models.graph import Graph  # noqa: E402


def main() -> None:
    schema_path = ROOT / "shared" / "graph.schema.json"
    types_path = ROOT / "frontend" / "src" / "graph" / "types.ts"
    schema = Graph.model_json_schema()
    schema_path.write_text(json.dumps(schema, indent=2, ensure_ascii=False) + "\n", encoding="utf-8")
    # This small generator consumes the canonical schema's enum/default/required
    # metadata. It deliberately targets only this stable graph boundary.
    node_type = schema["$defs"]["Node"]["properties"]["type"]["enum"]
    output = f'''// AUTO-GENERATED. DO NOT EDIT DIRECTLY.
// Source: backend/models/graph.py via shared/generate_schema.py
export type NodeType = {" | ".join(json.dumps(value) for value in node_type)};

export interface GraphNode {{
  id: string;
  type: NodeType;
  label: string;
}}

export interface GraphEdge {{
  id: string;
  source: string;
  target: string;
  label?: string | null;
}}

export interface Graph {{
  version: number;
  title: string;
  nodes: GraphNode[];
  edges: GraphEdge[];
  next_node: number;
  next_edge: number;
}}
'''
    types_path.write_text(output, encoding="utf-8")


if __name__ == "__main__":
    main()
