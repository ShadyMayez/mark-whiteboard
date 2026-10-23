import { convertToExcalidrawElements } from "@excalidraw/excalidraw";
import type { ExcalidrawElement } from "@excalidraw/excalidraw/element/types";
import { parseMermaidToExcalidraw } from "@excalidraw/mermaid-to-excalidraw";
import { graphToMermaid } from "./graphToMermaid";
import { validateGraph } from "./validateGraph";
import type { Graph } from "./types";
import type { DiagramRenderer } from "./renderer";

const shapeTypes = new Set(["ellipse", "rectangle", "diamond"]);

export class MermaidRenderer implements DiagramRenderer {
  async render(graph: Graph, options: { direction?: "TD" | "LR" } = {}): Promise<ExcalidrawElement[]> {
    const validation = validateGraph(graph);
    if (!validation.valid) throw new Error(`Invalid graph: ${validation.errors.join("; ")}`);
    const direction = options.direction ?? "TD";
    const definition = graphToMermaid(graph, direction);
    const skeleton = await parseMermaidToExcalidraw(definition, {
      flowchart: { curve: "basis" },
      themeVariables: { fontSize: "20px" },
    });
    const converted = convertToExcalidrawElements(skeleton.elements as any) as ExcalidrawElement[];
    return stabilize(converted, skeleton.elements as any[], graph);
  }
}

function stabilize(converted: ExcalidrawElement[], skeleton: any[], graph: Graph): ExcalidrawElement[] {
  const oldToNew = new Map<string, string>();
  const shapeSkeleton = skeleton.filter((element) => shapeTypes.has(element.type));
  const arrowSkeleton = skeleton.filter((element) => element.type === "arrow");
  const shapes = converted.filter((element) => shapeTypes.has(element.type));
  const arrows = converted.filter((element) => element.type === "arrow");
  shapes.forEach((element, index) => {
    const logicalId = graph.nodes[index]?.id ?? shapeSkeleton[index]?.id;
    if (logicalId) oldToNew.set(element.id, `jv-node-${logicalId}`);
  });
  arrows.forEach((element, index) => {
    const edgeId = graph.edges[index]?.id ?? arrowSkeleton[index]?.id;
    if (edgeId) oldToNew.set(element.id, `jv-edge-${edgeId}`);
  });
  const nodeById = new Map(graph.nodes.map((node) => [node.id, node]));
  const edgeById = new Map(graph.edges.map((edge) => [edge.id, edge]));
  return converted.map((rawElement) => {
    const element: any = rawElement;
    const id = oldToNew.get(element.id) ?? element.id;
    const containerId = element.containerId ? oldToNew.get(element.containerId) ?? element.containerId : undefined;
    const startBinding = element.startBinding ? { ...element.startBinding, elementId: oldToNew.get(element.startBinding.elementId) ?? element.startBinding.elementId } : undefined;
    const endBinding = element.endBinding ? { ...element.endBinding, elementId: oldToNew.get(element.endBinding.elementId) ?? element.endBinding.elementId } : undefined;
    const boundElements = element.boundElements?.map((binding: any) => ({ ...binding, id: oldToNew.get(binding.id) ?? binding.id }));
    const nodeId = id.startsWith("jv-node-") ? id.slice("jv-node-".length) : containerId?.startsWith("jv-node-") ? containerId.slice("jv-node-".length) : undefined;
    const edgeId = id.startsWith("jv-edge-") ? id.slice("jv-edge-".length) : containerId?.startsWith("jv-edge-") ? containerId.slice("jv-edge-".length) : undefined;
    const customData: Record<string, unknown> = { jarvis: true, source: "phase3-mermaid" };
    if (nodeId && nodeById.has(nodeId)) customData.nodeId = nodeId;
    if (edgeId && edgeById.has(edgeId)) customData.edgeId = edgeId;
    const style = nodeId ? nodeById.get(nodeId) : undefined;
    const backgroundColor = style?.type === "decision" ? "#fff4d6" : style?.type === "start" || style?.type === "end" ? "#f1f3f4" : style ? "#e8f1fb" : undefined;
    return {
      ...element,
      id,
      ...(containerId ? { containerId } : {}),
      ...(startBinding ? { startBinding } : {}),
      ...(endBinding ? { endBinding } : {}),
      boundElements: boundElements ?? null,
      customData,
      ...(backgroundColor && shapeTypes.has(element.type) ? { backgroundColor } : {}),
    } as ExcalidrawElement;
  });
}

export const mermaidRenderer = new MermaidRenderer();
