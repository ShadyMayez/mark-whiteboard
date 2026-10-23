import { validateGraph } from "./validateGraph";
import type { Graph, GraphNode } from "./types";

export type MermaidDirection = "TD" | "LR";

function safeLabel(value: string): string {
  return value.replace(/[\r\n]+/g, " ").replace(/\\/g, "\\\\").replace(/"/g, "#quot;").trim().slice(0, 120);
}

function nodeShape(node: GraphNode): string {
  const label = safeLabel(node.label);
  if (node.type === "start" || node.type === "end") return `${node.id}(("${label}"))`;
  if (node.type === "decision") return `${node.id}{"${label}"}`;
  return `${node.id}["${label}"]`;
}

export function graphToMermaid(graph: Graph, direction: MermaidDirection = "TD"): string {
  const validation = validateGraph(graph);
  if (!validation.valid) throw new Error(`Invalid graph: ${validation.errors.join("; ")}`);
  const lines = [`flowchart ${direction}`, ...graph.nodes.map(nodeShape)];
  for (const edge of graph.edges) {
    const label = edge.label === undefined || edge.label === null ? "" : `|"${safeLabel(edge.label)}"|`;
    lines.push(`  ${edge.source} -->${label} ${edge.target}`);
  }
  return lines.join("\n");
}
