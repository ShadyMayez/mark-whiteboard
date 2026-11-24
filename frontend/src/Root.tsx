import { useCallback, useEffect, useRef, useState } from "react";
import { App } from "./App";
import { LoginScreen } from "./components/LoginScreen";
import { fetchServerWorkspace, getSession, prepareWorkspaceContainer, saveServerWorkspace, signOut, type AccountUser } from "./services/auth";
import { emptyWorkspace, loadWorkspace, parseWorkspace, WORKSPACE_STORAGE_KEY, type Workspace } from "./workspace";

type Phase =
  | { name: "checking" }
  | { name: "login" }
  | { name: "preparing"; user: AccountUser }
  | { name: "ready"; user: AccountUser | null; workspace: Workspace }
  | { name: "error"; message: string };

/** Saves the latest workspace to the user's container, never more than one request at a time. */
function useServerSaver() {
  const inFlight = useRef(false);
  const pending = useRef<Workspace | null>(null);
  const flush = useCallback(async () => {
    if (inFlight.current || !pending.current) return;
    inFlight.current = true;
    const next = pending.current;
    pending.current = null;
    try {
      await saveServerWorkspace(next);
    } catch (reason) {
      console.error("Workspace save failed", reason);
      pending.current ??= next;
    } finally {
      inFlight.current = false;
      if (pending.current) window.setTimeout(() => void flush(), 1500);
    }
  }, []);
  return useCallback((workspace: Workspace) => { pending.current = workspace; void flush(); }, [flush]);
}

const saveLocal = (workspace: Workspace) => {
  try { localStorage.setItem(WORKSPACE_STORAGE_KEY, JSON.stringify(workspace)); } catch { /* storage full or blocked */ }
};

export function Root() {
  const [phase, setPhase] = useState<Phase>({ name: "checking" });
  const saveServer = useServerSaver();

  const enterAccount = useCallback(async (user: AccountUser) => {
    setPhase({ name: "preparing", user });
    try {
      await prepareWorkspaceContainer();
      const stored = await fetchServerWorkspace();
      setPhase({ name: "ready", user, workspace: parseWorkspace(stored) ?? emptyWorkspace() });
    } catch (reason) {
      setPhase({ name: "error", message: reason instanceof Error ? reason.message : "Your workspace could not be opened." });
    }
  }, []);

  const resolveSession = useCallback(async () => {
    try {
      const session = await getSession();
      if (session.mode === "local") setPhase({ name: "ready", user: null, workspace: loadWorkspace() });
      else if (session.mode === "signed-out") setPhase({ name: "login" });
      else await enterAccount(session.user);
    } catch {
      setPhase({ name: "error", message: "The Mark server is not reachable right now." });
    }
  }, [enterAccount]);

  useEffect(() => { void resolveSession(); }, [resolveSession]);

  if (phase.name === "login") return <LoginScreen onSignedIn={() => void resolveSession()} />;
  if (phase.name === "ready") {
    return (
      <App
        initialWorkspace={phase.workspace}
        persistWorkspace={phase.user ? saveServer : saveLocal}
        account={phase.user ? { email: phase.user.email, onSignOut: async () => { await signOut(); window.location.reload(); } } : undefined}
      />
    );
  }
  return (
    <main className="login-stage">
      <section className="login-card loading-card" aria-live="polite">
        <span className="vocus-logo" aria-label="vocus studios"><b>vocus</b><i /><em>studios</em></span>
        {phase.name === "error" ? (
          <>
            <p className="login-error">{phase.message}</p>
            <button type="button" className="login-submit" onClick={() => { setPhase({ name: "checking" }); void resolveSession(); }}>Try again</button>
          </>
        ) : (
          <>
            <div className="loading-ring" aria-hidden="true" />
            <p className="login-sub">{phase.name === "preparing" ? "Preparing your private workspace…" : "Loading Mark…"}</p>
          </>
        )}
      </section>
    </main>
  );
}
