import type { Graph } from "../graph/types";

export interface HealthResponse {
  status: "ok";
  service: string;
  phase: number;
}

export interface InterpretResponse {
  status: "applied" | "clarification" | "rejected";
  graph: Graph | null;
  summary: string | null;
  reply: string | null;
  question: string | null;
  operations_applied: Array<Record<string, unknown>>;
  errors: string[];
  timings_ms: Record<string, number>;
}

export async function getHealth(): Promise<HealthResponse> {
  const response = await fetch("/api/health");
  if (!response.ok) throw new Error(`Health request failed (${response.status})`);
  return response.json() as Promise<HealthResponse>;
}

export async function interpretCommand(transcript: string, graph: Graph): Promise<InterpretResponse> {
  const response = await fetch("/api/interpret", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ transcript, graph }),
  });
  if (!response.ok) throw new Error(`Interpret request failed (${response.status})`);
  return response.json() as Promise<InterpretResponse>;
}
