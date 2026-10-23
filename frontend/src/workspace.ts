import type { ExcalidrawElement } from "@excalidraw/excalidraw/element/types";
import type { Graph } from "./graph/types";

export const WORKSPACE_STORAGE_KEY = "jarvis-whiteboard-workspace-v3";
export const BOARD_V2_STORAGE_KEY = "jarvis-whiteboard-board-v2";
export const BOARD_V1_STORAGE_KEY = "jarvis-whiteboard-board-v1";
export const MAX_HISTORY = 20;

export interface Workflow {
  id: string;
  title: string;
  summary: string;
  graph: Graph;
  graphHistory: Graph[];
  elements: ExcalidrawElement[];
  createdAt: string;
  updatedAt: string;
}

export interface Workspace {
  version: 3;
  activeWorkflowId: string | null;
  nextWorkflow: number;
  workflows: Workflow[];
}

export const emptyGraph = (): Graph => ({ version: 1, title: "", nodes: [], edges: [], next_node: 1, next_edge: 1 });

export function isGraph(value: unknown): value is Graph {
  if (!value || typeof value !== "object") return false;
  const graph = value as Partial<Graph>;
  return graph.version === 1 && typeof graph.title === "string" && Array.isArray(graph.nodes) && Array.isArray(graph.edges)
    && typeof graph.next_node === "number" && typeof graph.next_edge === "number";
}

export function summarizeGraph(graph: Graph): string {
  const path = graph.nodes.slice(0, 8).map((node) => node.label).join(" → ");
  const decisions = graph.nodes.filter((node) => node.type === "decision").map((node) => node.label).slice(0, 2);
  const edgeLabels = [...new Set(graph.edges.map((edge) => edge.label).filter(Boolean))].slice(0, 4);
  const detail = decisions.length ? ` Decisions: ${decisions.join(", ")}${edgeLabels.length ? ` (${edgeLabels.join("/")})` : ""}.` : "";
  return `${path || "Empty workflow."}.${detail}`.replace("..", ".").slice(0, 300);
}

function createWorkflow(id: string, graph: Graph, graphHistory: Graph[], elements: ExcalidrawElement[]): Workflow {
  const now = new Date().toISOString();
  return { id, title: graph.title || "Untitled Workflow", summary: summarizeGraph(graph), graph, graphHistory: graphHistory.slice(-MAX_HISTORY), elements, createdAt: now, updatedAt: now };
}

export function loadWorkspace(): Workspace {
  try {
    const stored = localStorage.getItem(WORKSPACE_STORAGE_KEY);
    if (stored) {
      const parsed = JSON.parse(stored) as Partial<Workspace>;
      if (parsed.version === 3 && Array.isArray(parsed.workflows) && typeof parsed.nextWorkflow === "number") {
        const workflows = parsed.workflows.filter((item): item is Workflow => Boolean(item && isGraph(item.graph) && Array.isArray(item.graphHistory) && Array.isArray(item.elements)));
        return { version: 3, activeWorkflowId: workflows.some((item) => item.id === parsed.activeWorkflowId) ? parsed.activeWorkflowId! : workflows[0]?.id ?? null, nextWorkflow: parsed.nextWorkflow, workflows };
      }
    }
    const v2 = localStorage.getItem(BOARD_V2_STORAGE_KEY);
    if (v2) {
      const parsed = JSON.parse(v2) as { graph?: unknown; graphHistory?: unknown; elements?: unknown };
      if (isGraph(parsed.graph) && Array.isArray(parsed.graphHistory) && Array.isArray(parsed.elements) && (parsed.graph.nodes.length > 0 || parsed.elements.length > 0)) {
        return { version: 3, activeWorkflowId: "w1", nextWorkflow: 2, workflows: [createWorkflow("w1", parsed.graph, parsed.graphHistory.filter(isGraph), parsed.elements as ExcalidrawElement[])] };
      }
    }
    const v1 = localStorage.getItem(BOARD_V1_STORAGE_KEY);
    if (v1) {
      const elements = JSON.parse(v1);
      if (Array.isArray(elements) && elements.length > 0) return { version: 3, activeWorkflowId: "w1", nextWorkflow: 2, workflows: [createWorkflow("w1", emptyGraph(), [], elements)] };
    }
  } catch { /* corrupt storage starts as an empty workspace */ }
  return { version: 3, activeWorkflowId: null, nextWorkflow: 1, workflows: [] };
}

export function newWorkflow(workspace: Workspace, graph: Graph, elements: ExcalidrawElement[]): { workspace: Workspace; workflow: Workflow } {
  const workflow = createWorkflow(`w${workspace.nextWorkflow}`, graph, [], elements);
  return { workflow, workspace: { ...workspace, activeWorkflowId: workflow.id, nextWorkflow: workspace.nextWorkflow + 1, workflows: [...workspace.workflows, workflow] } };
}
