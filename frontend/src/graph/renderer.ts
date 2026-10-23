import type { ExcalidrawElement } from "@excalidraw/excalidraw/element/types";
import type { Graph } from "./types";

export interface DiagramRenderer {
  render(graph: Graph, options?: { direction?: "TD" | "LR" }): Promise<ExcalidrawElement[]>;
}
