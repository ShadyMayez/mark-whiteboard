/**
 * Client for the deployment gateway (fastapi-users cookie auth + per-user containers).
 * When the app runs without the gateway (local `npm run dev` against the plain
 * backend) the auth routes return 404 and the app runs in single-user mode.
 */

export interface AccountUser {
  id: string;
  email: string;
}

export type SessionState =
  | { mode: "signed-in"; user: AccountUser }
  | { mode: "signed-out" }
  | { mode: "local" };

async function detail(response: Response, fallback: string): Promise<string> {
  try {
    const body = await response.json();
    const value = body?.detail;
    if (value === "LOGIN_BAD_CREDENTIALS") return "Wrong email or password.";
    if (value === "REGISTER_USER_ALREADY_EXISTS") return "An account with this email already exists. Sign in instead.";
    if (value === "LOGIN_USER_NOT_VERIFIED") return "This account is not verified yet.";
    if (typeof value === "string") return value;
    if (value?.code === "REGISTER_INVALID_PASSWORD") return value.reason ?? "Choose a stronger password.";
    if (Array.isArray(value) && value[0]?.msg) return String(value[0].msg).replace(/^value is not a valid email address: /i, "");
  } catch {
    // fall through
  }
  return fallback;
}

export async function getSession(): Promise<SessionState> {
  const response = await fetch("/auth/users/me", { credentials: "include" });
  // No gateway (plain dev server answers with the SPA's HTML or 404): single-user local mode.
  if (response.status === 404 || !(response.headers.get("content-type") ?? "").includes("json")) return { mode: "local" };
  if (!response.ok) return { mode: "signed-out" };
  const user = await response.json();
  return { mode: "signed-in", user: { id: user.id, email: user.email } };
}

export async function signIn(email: string, password: string): Promise<void> {
  const response = await fetch("/auth/login", {
    method: "POST",
    credentials: "include",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({ username: email, password }),
  });
  if (!response.ok) throw new Error(await detail(response, "Could not sign in. Please try again."));
}

export async function signUp(email: string, password: string, accessCode: string): Promise<void> {
  const response = await fetch("/auth/register", {
    method: "POST",
    credentials: "include",
    headers: { "Content-Type": "application/json", ...(accessCode.trim() ? { "X-Access-Code": accessCode.trim() } : {}) },
    body: JSON.stringify({ email, password }),
  });
  if (!response.ok) throw new Error(await detail(response, "Could not create the account. Please try again."));
  await signIn(email, password);
}

export async function signOut(): Promise<void> {
  await fetch("/auth/logout", { method: "POST", credentials: "include" }).catch(() => undefined);
}

/** Starts (or wakes) the signed-in user's private container and waits until it answers. */
export async function prepareWorkspaceContainer(): Promise<void> {
  const response = await fetch("/auth/tenant", { method: "POST", credentials: "include" });
  if (!response.ok) throw new Error(await detail(response, "Your private workspace could not be started."));
}

export async function fetchServerWorkspace(): Promise<unknown> {
  const response = await fetch("/api/workspace", { credentials: "include" });
  if (!response.ok) throw new Error(await detail(response, "Could not load your workspace."));
  const body = await response.json();
  return body.workspace ?? null;
}

export async function saveServerWorkspace(workspace: unknown): Promise<void> {
  const response = await fetch("/api/workspace", {
    method: "PUT",
    credentials: "include",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ workspace }),
  });
  if (!response.ok) throw new Error(await detail(response, "Could not save your workspace."));
}
