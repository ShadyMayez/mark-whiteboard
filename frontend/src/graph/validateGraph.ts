import type { Graph, NodeType } from "./types";

export interface GraphValidationResult {
  valid: boolean;
  errors: string[];
}

const allowedNodeTypes = new Set<NodeType>(["start", "process", "decision", "end"]);
const MAX_DEMO_NODES = 50;

export function validateGraph(graph: Graph): GraphValidationResult {
  const errors: string[] = [];
  if (!graph || !Array.isArray(graph.nodes) || !Array.isArray(graph.edges)) {
    return { valid: false, errors: ["Graph must contain nodes and edges arrays"] };
  }
  if (graph.nodes.length > MAX_DEMO_NODES) errors.push(`Graph cannot exceed ${MAX_DEMO_NODES} nodes`);
  const nodeIds = new Set<string>();
  for (const node of graph.nodes) {
    if (!node.id) errors.push("Every node must have an id");
    else if (!/^[A-Za-z_][A-Za-z0-9_-]*$/.test(node.id)) errors.push(`Unsafe node id: ${node.id}`);
    if (nodeIds.has(node.id)) errors.push(`Duplicate node id: ${node.id}`);
    nodeIds.add(node.id);
    if (!allowedNodeTypes.has(node.type)) errors.push(`Invalid node type for ${node.id}: ${node.type}`);
    if (!node.label?.trim()) errors.push(`Node ${node.id || "<unknown>"} must have a non-empty label`);
  }
  const edgeIds = new Set<string>();
  for (const edge of graph.edges) {
    if (!edge.id) errors.push("Every edge must have an id");
    else if (!/^[A-Za-z_][A-Za-z0-9_-]*$/.test(edge.id)) errors.push(`Unsafe edge id: ${edge.id}`);
    if (edgeIds.has(edge.id)) errors.push(`Duplicate edge id: ${edge.id}`);
    edgeIds.add(edge.id);
    if (!nodeIds.has(edge.source)) errors.push(`Edge ${edge.id} references missing source: ${edge.source}`);
    if (!nodeIds.has(edge.target)) errors.push(`Edge ${edge.id} references missing target: ${edge.target}`);
    if (edge.label !== undefined && edge.label !== null && !edge.label.trim()) errors.push(`Edge ${edge.id} has an empty label`);
  }
  return { valid: errors.length === 0, errors };
}
