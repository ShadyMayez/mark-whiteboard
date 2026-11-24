import type { NodeType } from "./types";

/** Excalidraw font family ids (0.18): 6 = Nunito — rounded, friendly, and readable on client screens. */
export const DIAGRAM_FONT_FAMILY = 6;
export const DIAGRAM_FONT_CSS = `Nunito, "IBM Plex Sans Arabic", "Segoe UI", system-ui, sans-serif`;

export const NODE_FONT_SIZE = 30;
export const EDGE_FONT_SIZE = 20;
export const TITLE_FONT_SIZE = 46;
export const BADGE_SIZE = 46;
export const BADGE_FONT_SIZE = 22;
/** Excalidraw's line height for Nunito. */
export const LINE_HEIGHT_RATIO = 1.25;

export interface NodeStyle {
  backgroundColor: string;
  strokeColor: string;
  textColor: string;
  badgeColor: string;
  badgeTextColor: string;
}

/** Vocus Studios stage palette: black cards, red light, warm white text. */
export const NODE_STYLES: Record<NodeType, NodeStyle> = {
  // start / end are hidden on the board; kept for completeness.
  start: { backgroundColor: "#e8411f", strokeColor: "#ff8a6b", textColor: "#ffffff", badgeColor: "#ff8a6b", badgeTextColor: "#1a0505" },
  // White cards with black text read best on the dark stage and on a projector.
  process: { backgroundColor: "#ffffff", strokeColor: "#e8411f", textColor: "#111111", badgeColor: "#e8411f", badgeTextColor: "#ffffff" },
  decision: { backgroundColor: "#ffffff", strokeColor: "#f5a524", textColor: "#111111", badgeColor: "#f5a524", badgeTextColor: "#2a1205" },
  end: { backgroundColor: "#7a1010", strokeColor: "#ff5a4f", textColor: "#ffffff", badgeColor: "#ff5a4f", badgeTextColor: "#ffffff" },
};

export const EDGE_COLORS = {
  neutral: "#c9b2ad",
  positive: "#4ade80",
  negative: "#ff5a4f",
  loop: "#fb923c",
} as const;

export const TITLE_COLOR = "#ffffff";
/** Excalidraw canvas background: transparent so the CSS stage shows through. */
export const BOARD_BACKGROUND = "transparent";
/** Default colour for things people draw by hand on the dark stage. */
export const MANUAL_STROKE_COLOR = "#f6ecea";

const POSITIVE = /^(yes|y|ok|okay|true|success|successful|succeeded|pass|passed|approved|accept|accepted|valid|paid|done|confirmed|verified|convinced|نعم|اه|أيوه|ايوه|نجح|نجاح|موافق|تمت الموافقة|مقبول|صح)$/iu;
const NEGATIVE = /^(no|n|false|fail|failed|failure|error|rejected|reject|declined|denied|invalid|unpaid|cancel|cancelled|canceled|timeout|retry|not convinced|لا|لأ|فشل|فشلت|مرفوض|رفض|خطأ|غلط|إلغاء|الغاء)$/iu;

export type EdgeTone = keyof typeof EDGE_COLORS;

export function edgeTone(label: string | null | undefined, isBackEdge: boolean): EdgeTone {
  const normalized = (label ?? "").trim().replace(/[.!?؟]+$/u, "");
  if (normalized && POSITIVE.test(normalized)) return "positive";
  if (normalized && NEGATIVE.test(normalized)) return "negative";
  return isBackEdge ? "loop" : "neutral";
}
