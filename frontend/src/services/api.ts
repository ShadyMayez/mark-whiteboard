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
  choices?: string[];
  operations_applied: Array<Record<string, unknown>>;
  errors: string[];
  timings_ms: Record<string, number>;
}

export interface TranscriptionResponse { text: string; duration_ms: number; provider?: string; }
export interface ParsedCommandResponse { raw_transcript: string; command: string; start_found: boolean; end_found: boolean; clarification: string | null; }

export interface WorkflowMetadata { id: string; title: string; summary: string; node_labels: string[]; }
export interface WorkflowRouteResponse {
  action: "existing_workflow" | "new_workflow" | "clarification";
  workflow_id: string | null;
  question: string | null;
  candidates: string[];
  method: "rule" | "deterministic" | "llm";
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

export async function routeWorkflow(transcript: string, workflows: WorkflowMetadata[], activeWorkflowId: string | null): Promise<WorkflowRouteResponse> {
  const response = await fetch("/api/workflows/route", {
    method: "POST", headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ transcript, workflows, active_workflow_id: activeWorkflowId }),
  });
  if (!response.ok) throw new Error(`Workflow routing failed (${response.status})`);
  return response.json() as Promise<WorkflowRouteResponse>;
}

export async function transcribeAudio(audio: Blob, allowEmpty = false): Promise<TranscriptionResponse> {
  const form = new FormData();
  form.append("audio", audio, audio.type === "audio/wav" ? "recording.wav" : "recording.webm");
  const response = await fetch(`/api/transcribe${allowEmpty ? "?allow_empty=true" : ""}`, { method: "POST", body: form });
  if (!response.ok) throw new Error(response.status === 503 ? "Voice transcription is unavailable. You can still type your command." : "Transcription failed");
  return response.json() as Promise<TranscriptionResponse>;
}

export async function parseCommand(transcript: string): Promise<ParsedCommandResponse> {
  const response = await fetch("/api/commands/parse", {
    method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ transcript }),
  });
  if (!response.ok) throw new Error(`Command parsing failed (${response.status})`);
  return response.json() as Promise<ParsedCommandResponse>;
}
