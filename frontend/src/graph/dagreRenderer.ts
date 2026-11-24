import dagre from "@dagrejs/dagre";
import { convertToExcalidrawElements } from "@excalidraw/excalidraw";
import type { ExcalidrawElement } from "@excalidraw/excalidraw/element/types";
import type { DiagramRenderer } from "./renderer";
import type { Graph, GraphNode } from "./types";
import { validateGraph } from "./validateGraph";
import { findBackEdgeIds } from "./backEdges";
import { sizeNode, textWidth, type NodeSize } from "./nodeSizing";
import {
  DIAGRAM_FONT_CSS,
  DIAGRAM_FONT_FAMILY,
  EDGE_COLORS,
  BADGE_FONT_SIZE,
  BADGE_SIZE,
  EDGE_FONT_SIZE,
  NODE_FONT_SIZE,
  NODE_STYLES,
  TITLE_COLOR,
  TITLE_FONT_SIZE,
  edgeTone,
} from "./theme";

/** Bump when the visual style changes so saved boards are re-rendered with it. */
export const RENDERER_SOURCE = "dagre-v5-white-cards";

type Point = { x: number; y: number };
type LayoutNode = NodeSize & { x: number; y: number; node: GraphNode };

/**
 * Start / End boundary nodes are not shown: clients see only real business steps.
 * Edges that pass through a hidden node are dropped with it.
 */
export function withoutBoundaryNodes(graph: Graph): Graph {
  const hidden = new Set(graph.nodes.filter((node) => node.type === "start" || node.type === "end").map((node) => node.id));
  if (hidden.size === 0 || hidden.size === graph.nodes.length) return graph;
  return {
    ...graph,
    nodes: graph.nodes.filter((node) => !hidden.has(node.id)),
    edges: graph.edges.filter((edge) => !hidden.has(edge.source) && !hidden.has(edge.target)),
  };
}

/** Steps are numbered in reading order (top to bottom, then left to right). */
function badgeTexts(positioned: Map<string, LayoutNode>): Map<string, string> {
  const ordered = [...positioned.values()].sort((a, b) => (Math.abs(a.y - b.y) > 10 ? a.y - b.y : a.x - b.x));
  const texts = new Map<string, string>();
  let step = 0;
  for (const item of ordered) texts.set(item.node.id, item.node.type === "decision" ? "?" : String(++step));
  return texts;
}

function routeBackEdge(source: LayoutNode, target: LayoutNode, outsideX: number, side: "left" | "right"): Point[] {
  const direction = side === "left" ? -1 : 1;
  const start = { x: source.x + direction * source.width / 2, y: source.y };
  const end = { x: target.x + direction * target.width / 2, y: target.y };
  return [start, { x: outsideX, y: start.y }, { x: outsideX, y: end.y }, end];
}

/** Make sure the diagram font is ready so measured label widths match what Excalidraw draws. */
async function ensureDiagramFont(): Promise<void> {
  if (typeof document === "undefined" || !document.fonts?.load) return;
  try {
    await Promise.race([
      document.fonts.load(`${NODE_FONT_SIZE}px ${DIAGRAM_FONT_CSS}`),
      new Promise((resolve) => setTimeout(resolve, 600)),
    ]);
  } catch {
    // Measuring with the fallback font is acceptable; sizes include slack.
  }
}

export class DagreRenderer implements DiagramRenderer {
  async render(source: Graph): Promise<ExcalidrawElement[]> {
    const validation = validateGraph(source);
    if (!validation.valid) throw new Error(`Invalid graph: ${validation.errors.join("; ")}`);
    const graph = withoutBoundaryNodes(source);
    await ensureDiagramFont();
    const layout = new dagre.graphlib.Graph({ multigraph: true });
    layout.setGraph({ rankdir: "TB", ranksep: 76, nodesep: 110, edgesep: 44, marginx: 70, marginy: 70 });
    layout.setDefaultEdgeLabel(() => ({}));
    const sizes = new Map<string, NodeSize>();
    graph.nodes.forEach((node) => {
      const size = sizeNode(node); sizes.set(node.id, size);
      layout.setNode(node.id, { width: size.width, height: size.height });
    });
    const backEdges = findBackEdgeIds(graph);
    // Cyclic edges are routed explicitly after layout. Excluding them here keeps
    // Dagre's ranks focused on the readable top-to-bottom forward flow.
    // Labeled edges reserve room so "Yes" / "No" never sit on top of a shape.
    graph.edges.filter((edge) => !backEdges.has(edge.id)).forEach((edge) => layout.setEdge(edge.source, edge.target, {
      id: edge.id,
      ...(edge.label ? { width: textWidth(edge.label, EDGE_FONT_SIZE) + 24, height: EDGE_FONT_SIZE * 1.6, labelpos: "c" } : {}),
    }, edge.id));
    dagre.layout(layout);
    const positioned = new Map<string, LayoutNode>();
    graph.nodes.forEach((node) => {
      const placed = layout.node(node.id); const size = sizes.get(node.id)!;
      positioned.set(node.id, { node, ...size, x: placed.x, y: placed.y });
    });
    const bounds = [...positioned.values()].reduce((acc, item) => ({
      left: Math.min(acc.left, item.x - item.width / 2), right: Math.max(acc.right, item.x + item.width / 2),
      top: Math.min(acc.top, item.y - item.height / 2),
    }), { left: Infinity, right: -Infinity, top: Infinity });
    const centerX = (bounds.left + bounds.right) / 2;
    const loopsPerSide = { left: 0, right: 0 };
    const skeleton: any[] = [];
    if (graph.title.trim()) {
      const title = graph.title.trim();
      const width = textWidth(title, TITLE_FONT_SIZE);
      skeleton.push({
        type: "text",
        id: "jv-title",
        x: (bounds.left + bounds.right) / 2 - width / 2,
        y: bounds.top - TITLE_FONT_SIZE * 2.4,
        text: title,
        fontSize: TITLE_FONT_SIZE,
        fontFamily: DIAGRAM_FONT_FAMILY,
        strokeColor: TITLE_COLOR,
        textAlign: "center",
      });
    }
    const badges = badgeTexts(positioned);
    graph.nodes.forEach((node) => {
      const item = positioned.get(node.id)!;
      const style = NODE_STYLES[node.type];
      const groupIds = [`jv-card-${node.id}`];
      skeleton.push({
        type: "rectangle",
        id: `jv-node-${node.id}`,
        groupIds,
        x: item.x - item.width / 2,
        y: item.y - item.height / 2,
        width: item.width,
        height: item.height,
        backgroundColor: style.backgroundColor,
        fillStyle: "solid",
        strokeColor: style.strokeColor,
        strokeWidth: 2.5,
        roughness: 0,
        roundness: { type: 3 },
        label: {
          text: item.lines.join("\n"),
          fontSize: item.fontSize,
          fontFamily: DIAGRAM_FONT_FAMILY,
          strokeColor: style.textColor,
          textAlign: "center",
          verticalAlign: "middle",
        },
      });
      // Friendly numbered badge on the card's top-left corner ("?" for decisions).
      skeleton.push({
        type: "ellipse",
        id: `jv-badge-${node.id}`,
        groupIds,
        x: item.x - item.width / 2 - BADGE_SIZE / 3,
        y: item.y - item.height / 2 - BADGE_SIZE / 3,
        width: BADGE_SIZE,
        height: BADGE_SIZE,
        backgroundColor: style.badgeColor,
        fillStyle: "solid",
        strokeColor: style.badgeColor,
        strokeWidth: 1,
        roughness: 0,
        label: { text: badges.get(node.id) ?? "", fontSize: BADGE_FONT_SIZE, fontFamily: DIAGRAM_FONT_FAMILY, strokeColor: style.badgeTextColor, textAlign: "center", verticalAlign: "middle" },
      });
    });
    graph.edges.forEach((edge) => {
      const source = positioned.get(edge.source)!; const target = positioned.get(edge.target)!;
      const isBack = backEdges.has(edge.id);
      let points: Point[];
      if (isBack) {
        // Loop around the side the source sits on, so the arrow never cuts through the flow.
        const side = (source.x + target.x) / 2 > centerX ? "right" : "left";
        const lane = loopsPerSide[side]++;
        const outsideX = side === "left" ? bounds.left - 70 - lane * 36 : bounds.right + 70 + lane * 36;
        points = routeBackEdge(source, target, outsideX, side);
      } else {
        const dagrePoints = (layout.edge({ v: edge.source, w: edge.target, name: edge.id })?.points ?? []) as Point[];
        points = dagrePoints.length >= 2 ? dagrePoints : [
          { x: source.x, y: source.y + source.height / 2 }, { x: target.x, y: target.y - target.height / 2 },
        ];
      }
      const first = points[0];
      const color = EDGE_COLORS[edgeTone(edge.label, isBack)];
      skeleton.push({
        type: "arrow",
        id: `jv-edge-${edge.id}`,
        x: first.x,
        y: first.y,
        points: points.map((point) => [point.x - first.x, point.y - first.y]),
        start: { id: `jv-node-${edge.source}` },
        end: { id: `jv-node-${edge.target}` },
        endArrowhead: "triangle",
        strokeWidth: 3,
        strokeColor: color,
        strokeStyle: isBack ? "dashed" : "solid",
        roughness: 0,
        roundness: isBack ? null : { type: 2 },
        ...(edge.label ? { label: { text: edge.label, fontSize: EDGE_FONT_SIZE, fontFamily: DIAGRAM_FONT_FAMILY, strokeColor: color } } : {}),
      });
    });
    if (graph.nodes.length === 0) return [];
    const converted = convertToExcalidrawElements(skeleton, { regenerateIds: false }) as ExcalidrawElement[];
    const nodes = new Set(graph.nodes.map((node) => `jv-node-${node.id}`));
    const edges = new Set(graph.edges.map((edge) => `jv-edge-${edge.id}`));
    return converted.map((raw) => {
      const element: any = raw;
      const containerId = element.containerId as string | null;
      const badgeOf = typeof element.id === "string" && element.id.startsWith("jv-badge-") ? element.id.slice(9) : undefined;
      const nodeId = badgeOf ?? (nodes.has(element.id) ? element.id.slice(8) : containerId && nodes.has(containerId) ? containerId.slice(8) : undefined);
      const edgeId = edges.has(element.id) ? element.id.slice(8) : containerId && edges.has(containerId) ? containerId.slice(8) : undefined;
      element.roughness = 0;
      // Center the title on the diagram using the width Excalidraw actually measured.
      if (element.id === "jv-title") element.x = centerX - element.width / 2;
      if (element.fontFamily !== undefined || element.type === "text") {
        element.fontFamily = DIAGRAM_FONT_FAMILY;
      }
      return { ...element, customData: { jarvis: true, source: RENDERER_SOURCE, ...(nodeId ? { nodeId } : {}), ...(edgeId ? { edgeId } : {}), ...(element.id === "jv-title" ? { role: "title" } : {}) } } as ExcalidrawElement;
    });
  }
}

export const dagreRenderer = new DagreRenderer();
