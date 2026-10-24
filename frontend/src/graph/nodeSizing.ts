import type { GraphNode } from "./types";

export interface NodeSize {
  width: number;
  height: number;
  lines: string[];
  fontSize: number;
}

const FONT_SIZE = 16;
const FONT = `${FONT_SIZE}px -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, "Helvetica Neue", Arial, sans-serif`;
const LINE_HEIGHT = 22;

function textWidth(text: string): number {
  if (typeof document === "undefined") return text.length * FONT_SIZE * 0.56;
  const canvas = document.createElement("canvas");
  const context = canvas.getContext("2d");
  if (!context) return text.length * FONT_SIZE * 0.56;
  context.font = FONT;
  return context.measureText(text).width;
}

export function measureAndWrapLabel(label: string, maxTextWidth: number): string[] {
  const words = label.trim().split(/\s+/).filter(Boolean);
  if (words.length === 0) return [""];
  const lines: string[] = [];
  let line = words[0];
  for (const word of words.slice(1)) {
    const candidate = `${line} ${word}`;
    if (textWidth(candidate) <= maxTextWidth) line = candidate;
    else { lines.push(line); line = word; }
  }
  lines.push(line);
  return lines;
}

export function sizeNode(node: GraphNode): NodeSize {
  const isDecision = node.type === "decision";
  const isTerminal = node.type === "start" || node.type === "end";
  const minWidth = isDecision ? 210 : isTerminal ? 140 : 160;
  const maxWidth = isDecision ? 300 : isTerminal ? 260 : 290;
  const horizontalPadding = isDecision ? 76 : isTerminal ? 48 : 48;
  const availableAtMax = maxWidth - horizontalPadding;
  const lines = measureAndWrapLabel(node.label, availableAtMax);
  const measured = Math.max(...lines.map(textWidth), 0);
  const width = Math.min(maxWidth, Math.max(minWidth, Math.ceil(measured + horizontalPadding)));
  const baseHeight = isDecision ? 112 : isTerminal ? 72 : 68;
  const verticalPadding = isDecision ? 54 : 30;
  const height = Math.max(baseHeight, lines.length * LINE_HEIGHT + verticalPadding);
  return { width, height, lines, fontSize: FONT_SIZE };
}
