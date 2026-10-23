import dagre from "@dagrejs/dagre";
import { convertToExcalidrawElements } from "@excalidraw/excalidraw";
import type { ExcalidrawElement } from "@excalidraw/excalidraw/element/types";
import type { DiagramRenderer } from "./renderer";
import type { Graph, GraphNode } from "./types";
import { validateGraph } from "./validateGraph";
import { findBackEdgeIds } from "./backEdges";
import { sizeNode, type NodeSize } from "./nodeSizing";

type Point = { x: number; y: number };
type LayoutNode = NodeSize & { x: number; y: number; node: GraphNode };

function shapeFor(node: GraphNode): "rectangle" | "diamond" | "ellipse" {
  if (node.type === "decision") return "diamond";
  if (node.type === "start" || node.type === "end") return "ellipse";
  return "rectangle";
}

function routeBackEdge(source: LayoutNode, target: LayoutNode, outsideX: number, side: "left" | "right"): Point[] {
  const direction = side === "left" ? -1 : 1;
  const start = { x: source.x + direction * source.width / 2, y: source.y };
  const end = { x: target.x + direction * target.width / 2, y: target.y };
  return [start, { x: outsideX, y: start.y }, { x: outsideX, y: end.y }, end];
}

export class DagreRenderer implements DiagramRenderer {
  async render(graph: Graph): Promise<ExcalidrawElement[]> {
    const validation = validateGraph(graph);
    if (!validation.valid) throw new Error(`Invalid graph: ${validation.errors.join("; ")}`);
    const layout = new dagre.graphlib.Graph({ multigraph: true });
    layout.setGraph({ rankdir: "TB", ranksep: 92, nodesep: 72, edgesep: 32, marginx: 50, marginy: 50 });
    layout.setDefaultEdgeLabel(() => ({}));
    const sizes = new Map<string, NodeSize>();
    graph.nodes.forEach((node) => {
      const size = sizeNode(node); sizes.set(node.id, size);
      layout.setNode(node.id, { width: size.width, height: size.height });
    });
    const backEdges = findBackEdgeIds(graph);
    // Cyclic edges are routed explicitly after layout. Excluding them here keeps
    // Dagre's ranks focused on the readable top-to-bottom forward flow.
    graph.edges.filter((edge) => !backEdges.has(edge.id)).forEach((edge) => layout.setEdge(edge.source, edge.target, { id: edge.id }, edge.id));
    dagre.layout(layout);
    const positioned = new Map<string, LayoutNode>();
    graph.nodes.forEach((node) => {
      const placed = layout.node(node.id); const size = sizes.get(node.id)!;
      positioned.set(node.id, { node, ...size, x: placed.x, y: placed.y });
    });
    const bounds = [...positioned.values()].reduce((acc, item) => ({
      left: Math.min(acc.left, item.x - item.width / 2), right: Math.max(acc.right, item.x + item.width / 2),
    }), { left: Infinity, right: -Infinity });
    let loopIndex = 0;
    const skeleton: any[] = [];
    graph.nodes.forEach((node) => {
      const item = positioned.get(node.id)!;
      skeleton.push({
        type: shapeFor(node), id: `jv-node-${node.id}`, x: item.x - item.width / 2, y: item.y - item.height / 2,
        width: item.width, height: item.height, backgroundColor: node.type === "decision" ? "#fff4d6" : node.type === "start" || node.type === "end" ? "#f1f3f4" : "#e8f1fb",
        fillStyle: "solid", strokeColor: "#3c4043", strokeWidth: 2, roughness: 1,
        label: { text: item.lines.join("\n"), fontSize: item.fontSize, textAlign: "center", verticalAlign: "middle" },
      });
    });
    graph.edges.forEach((edge) => {
      const source = positioned.get(edge.source)!; const target = positioned.get(edge.target)!;
      let points: Point[];
      if (backEdges.has(edge.id)) {
        const side = loopIndex++ % 2 === 0 ? "left" : "right";
        const outsideX = side === "left" ? bounds.left - 110 - loopIndex * 18 : bounds.right + 110 + loopIndex * 18;
        points = routeBackEdge(source, target, outsideX, side);
      } else {
        const dagrePoints = (layout.edge({ v: edge.source, w: edge.target, name: edge.id })?.points ?? []) as Point[];
        points = dagrePoints.length >= 2 ? dagrePoints : [
          { x: source.x, y: source.y + source.height / 2 }, { x: target.x, y: target.y - target.height / 2 },
        ];
      }
      const first = points[0];
      skeleton.push({
        type: "arrow", id: `jv-edge-${edge.id}`, x: first.x, y: first.y,
        points: points.map((point) => [point.x - first.x, point.y - first.y]),
        start: { id: `jv-node-${edge.source}` }, end: { id: `jv-node-${edge.target}` },
        endArrowhead: "arrow", strokeWidth: 2, strokeColor: "#3c4043", strokeStyle: backEdges.has(edge.id) ? "dashed" : "solid",
        ...(edge.label ? { label: { text: edge.label, fontSize: 15 } } : {}),
      });
    });
    const converted = convertToExcalidrawElements(skeleton) as ExcalidrawElement[];
    const nodes = new Set(graph.nodes.map((node) => `jv-node-${node.id}`));
    const edges = new Set(graph.edges.map((edge) => `jv-edge-${edge.id}`));
    return converted.map((raw) => {
      const element: any = raw;
      const containerId = element.containerId as string | null;
      const nodeId = nodes.has(element.id) ? element.id.slice(8) : containerId && nodes.has(containerId) ? containerId.slice(8) : undefined;
      const edgeId = edges.has(element.id) ? element.id.slice(8) : containerId && edges.has(containerId) ? containerId.slice(8) : undefined;
      return { ...element, customData: { jarvis: true, source: "dagre", ...(nodeId ? { nodeId } : {}), ...(edgeId ? { edgeId } : {}) } } as ExcalidrawElement;
    });
  }
}

export const dagreRenderer = new DagreRenderer();
