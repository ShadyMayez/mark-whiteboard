"""End-to-end verification of the 3 commands specified in PART F."""

import json
import time
import urllib.request

BASE_URL = "http://127.0.0.1:8001"

def route_workflow(transcript: str, workflows: list[dict], active_workflow_id: str | None = None) -> dict:
    url = f"{BASE_URL}/api/workflows/route"
    payload = {
        "transcript": transcript,
        "workflows": workflows,
        "active_workflow_id": active_workflow_id,
    }
    req = urllib.request.Request(
        url,
        data=json.dumps(payload).encode("utf-8"),
        headers={"Content-Type": "application/json"},
    )
    t0 = time.perf_counter()
    with urllib.request.urlopen(req) as resp:
        res = json.load(resp)
    res["total_time_ms"] = (time.perf_counter() - t0) * 1000
    return res

def interpret(transcript: str, graph: dict) -> dict:
    url = f"{BASE_URL}/api/interpret"
    payload = {
        "transcript": transcript,
        "graph": graph,
    }
    req = urllib.request.Request(
        url,
        data=json.dumps(payload).encode("utf-8"),
        headers={"Content-Type": "application/json"},
    )
    t0 = time.perf_counter()
    with urllib.request.urlopen(req) as resp:
        res = json.load(resp)
    res["total_time_ms"] = (time.perf_counter() - t0) * 1000
    return res

def make_summary(graph: dict) -> str:
    title = graph.get("title", "")
    nodes = [n.get("label", "") for n in graph.get("nodes", [])]
    return f"{title}: {' -> '.join(nodes[:5])}"

def main():
    print("=== END-TO-END VERIFICATION: 3 REAL COMMANDS (PART F) ===")

    workflows = []
    active_workflow_id = None

    # Command 1: New workflow
    cmd1 = (
        "اعمل flow جديد اسمه Customer Onboarding "
        "البداية Create Account "
        "بعد كده Email Verification "
        "لو verification failed يرجع لـ Create Account "
        "ولو success نعمل Account Activation "
        "وبعدها Send Welcome Message "
        "وبعد كده النهاية"
    )
    print("\n--- Command 1: Create New Workflow ---")
    print(f"Transcript: {cmd1}")
    route1 = route_workflow(cmd1, workflows, active_workflow_id)
    print(f"Route action: {route1.get('action')} (method: {route1.get('method')})")
    assert route1.get("action") == "new_workflow", f"Expected new_workflow, got {route1.get('action')}"
    assert route1.get("method") == "rule", f"Expected rule fast path, got {route1.get('method')}"

    # Interpret on empty graph
    empty_graph = {"title": "Customer Onboarding", "nodes": [], "edges": []}
    res1 = interpret(cmd1, empty_graph)
    print(f"Interpret status: {res1.get('status')}")
    print(f"Reply: {res1.get('reply')}")
    print(f"LLM latency: {res1.get('timings_ms', {}).get('llm', 0):.0f}ms, Total latency: {res1.get('total_time_ms'):.0f}ms")
    graph1 = res1.get("graph", {})
    nodes1 = [n.get("label") for n in graph1.get("nodes", [])]
    edges1 = [(e.get("source"), e.get("target"), e.get("label")) for e in graph1.get("edges", [])]
    print(f"Nodes ({len(nodes1)}): {nodes1}")
    print(f"Edges ({len(edges1)}): {edges1}")
    assert res1.get("status") == "applied", f"Expected applied, got {res1.get('status')}"
    assert "Create Account" in nodes1, "Missing Create Account"

    # Save workflow metadata as workspace does
    wf_id = "wf_customer_onboarding"
    active_workflow_id = wf_id
    workflows.append({
        "id": wf_id,
        "title": graph1.get("title", "Customer Onboarding"),
        "summary": make_summary(graph1),
        "node_labels": nodes1,
    })

    # Command 2: Insert between
    cmd2 = "بين Account Activation و Send Welcome Message ضيف Create Customer Profile"
    print("\n--- Command 2: Insert Between ---")
    print(f"Transcript: {cmd2}")
    route2 = route_workflow(cmd2, workflows, active_workflow_id)
    print(f"Route action: {route2.get('action')} target={route2.get('workflow_id')} (method: {route2.get('method')})")
    assert route2.get("action") == "existing_workflow"
    assert route2.get("workflow_id") == wf_id
    assert route2.get("method") in ("rule", "deterministic"), f"Expected deterministic, got {route2.get('method')}"

    res2 = interpret(cmd2, graph1)
    print(f"Interpret status: {res2.get('status')}")
    print(f"Reply: {res2.get('reply')}")
    print(f"LLM latency: {res2.get('timings_ms', {}).get('llm', 0):.0f}ms, Total latency: {res2.get('total_time_ms'):.0f}ms")
    graph2 = res2.get("graph", {})
    nodes2 = [n.get("label") for n in graph2.get("nodes", [])]
    print(f"Nodes ({len(nodes2)}): {nodes2}")
    assert res2.get("status") == "applied", f"Expected applied, got {res2.get('status')}"
    assert any("Customer Profile" in n for n in nodes2), "Missing Create Customer Profile"

    workflows[0]["node_labels"] = nodes2
    workflows[0]["summary"] = make_summary(graph2)

    # Command 3: Connect back-edge
    cmd3 = "لو Create Customer Profile فشل رجعه للـ Account Activation"
    print("\n--- Command 3: Connect Back-Edge on Failure ---")
    print(f"Transcript: {cmd3}")
    route3 = route_workflow(cmd3, workflows, active_workflow_id)
    print(f"Route action: {route3.get('action')} target={route3.get('workflow_id')} (method: {route3.get('method')})")
    assert route3.get("action") == "existing_workflow"
    assert route3.get("workflow_id") == wf_id

    res3 = interpret(cmd3, graph2)
    print(f"Interpret status: {res3.get('status')}")
    print(f"Reply: {res3.get('reply')}")
    print(f"LLM latency: {res3.get('timings_ms', {}).get('llm', 0):.0f}ms, Total latency: {res3.get('total_time_ms'):.0f}ms")
    graph3 = res3.get("graph", {})
    edges3 = [(e.get("source"), e.get("target"), e.get("label")) for e in graph3.get("edges", [])]
    print(f"Edges ({len(edges3)}): {edges3}")
    assert res3.get("status") == "applied", f"Expected applied, got {res3.get('status')}"

    print("\n ALL 3 END-TO-END COMMANDS PASSED SUCCESSFULLY!")

if __name__ == "__main__":
    main()
