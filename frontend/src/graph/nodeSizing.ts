import type { GraphNode } from "./types";
import { DIAGRAM_FONT_CSS, LINE_HEIGHT_RATIO, NODE_FONT_SIZE } from "./theme";

export interface NodeSize {
  width: number;
  height: number;
  lines: string[];
  fontSize: number;
}

// Measurements are padded slightly so labels never touch the card border
// if the diagram font finishes loading after we measured.
const MEASURE_SLACK = 1.06;
let measureContext: CanvasRenderingContext2D | null | undefined;

export function textWidth(text: string, fontSize = NODE_FONT_SIZE): number {
  if (measureContext === undefined) {
    measureContext = typeof document === "undefined" ? null : document.createElement("canvas").getContext("2d");
  }
  if (!measureContext) return text.length * fontSize * 0.58;
  measureContext.font = `${fontSize}px ${DIAGRAM_FONT_CSS}`;
  return measureContext.measureText(text).width * MEASURE_SLACK;
}

export function measureAndWrapLabel(label: string, maxTextWidth: number, fontSize = NODE_FONT_SIZE): string[] {
  const words = label.trim().split(/\s+/).filter(Boolean);
  if (words.length === 0) return [""];
  const lines: string[] = [];
  let line = words[0];
  for (const word of words.slice(1)) {
    const candidate = `${line} ${word}`;
    if (textWidth(candidate, fontSize) <= maxTextWidth) line = candidate;
    else { lines.push(line); line = word; }
  }
  lines.push(line);
  return lines;
}

/** Every node is a soft rounded card; decisions are told apart by colour and their "?" badge. */
export function sizeNode(node: GraphNode): NodeSize {
  const fontSize = NODE_FONT_SIZE;
  const lineHeight = fontSize * LINE_HEIGHT_RATIO;
  const isDecision = node.type === "decision";
  const lines = measureAndWrapLabel(node.label, isDecision ? 330 : 350, fontSize);
  const measured = Math.max(...lines.map((line) => textWidth(line, fontSize)), 0);
  const width = Math.max(isDecision ? 310 : 300, Math.ceil(measured + 96));
  const height = Math.max(124, Math.ceil(lines.length * lineHeight + 68));
  return { width, height, lines, fontSize };
}
