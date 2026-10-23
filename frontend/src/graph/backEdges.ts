import type { Graph } from "./types";

export function findBackEdgeIds(graph: Graph): Set<string> {
  const outgoing = new Map<string, typeof graph.edges>();
  graph.nodes.forEach((node) => outgoing.set(node.id, []));
  graph.edges.forEach((edge) => outgoing.get(edge.source)?.push(edge));
  const visited = new Set<string>();
  const active = new Set<string>();
  const backEdges = new Set<string>();
  const visit = (nodeId: string) => {
    if (visited.has(nodeId)) return;
    visited.add(nodeId); active.add(nodeId);
    for (const edge of outgoing.get(nodeId) ?? []) {
      if (active.has(edge.target)) backEdges.add(edge.id);
      else visit(edge.target);
    }
    active.delete(nodeId);
  };
  graph.nodes.forEach((node) => visit(node.id));
  return backEdges;
}
