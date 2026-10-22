export interface HealthResponse {
  status: "ok";
  service: string;
  phase: number;
}

export async function getHealth(): Promise<HealthResponse> {
  const response = await fetch("/api/health");
  if (!response.ok) throw new Error(`Health request failed (${response.status})`);
  return response.json() as Promise<HealthResponse>;
}
