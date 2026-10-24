import json
import statistics
import sys
from pathlib import Path

BACKEND = Path(__file__).resolve().parents[1]
ROOT = BACKEND.parent
sys.path.insert(0, str(BACKEND))

from config import LLM_PROVIDER  # noqa: E402
from models.graph import Graph  # noqa: E402
from services.ai_planner import AIPlanner  # noqa: E402
from services.ollama import OllamaService  # noqa: E402
from services.openrouter import OpenRouterService  # noqa: E402


class RecordingModel:
    def __init__(self, provider: str = LLM_PROVIDER) -> None:
        self.service = OpenRouterService() if provider == "openrouter" else OllamaService()
        self.last_raw = ""

    def plan(self, transcript, graph, correction=None):
        result = self.service.plan(transcript, graph, correction)
        self.last_raw = result.raw
        return result



def load_graph(name: str) -> Graph:
    if name == "empty":
        return Graph()
    filename = "onboarding.json" if name == "onboarding" else f"{name}.json"
    base = BACKEND / "tests" / "fixtures" if name == "onboarding" else BACKEND / "eval" / "fixtures"
    return Graph.model_validate_json((base / filename).read_text())


def check(result, expect: dict) -> list[str]:
    errors: list[str] = []
    if result.status != expect["status"]:
        return [f"status {result.status} != {expect['status']}"]
    if result.status != "applied" or result.graph is None:
        return errors
    graph = result.graph
    by_label = {node.label: node.id for node in graph.nodes}
    edges = {(next((n.label for n in graph.nodes if n.id == e.source), e.source), next((n.label for n in graph.nodes if n.id == e.target), e.target), e.label) for e in graph.edges}
    for label in expect.get("has_node", []):
        if label not in by_label:
            errors.append(f"missing node {label}")
    for label in expect.get("lacks_node", []):
        if label in by_label:
            errors.append(f"unexpected node {label}")
    for item in expect.get("has_edge", []):
        wanted = tuple(item)
        if len(wanted) == 2 and not any(edge[:2] == wanted for edge in edges):
            errors.append(f"missing edge {wanted}")
        if len(wanted) == 3 and wanted not in edges:
            errors.append(f"missing labelled edge {wanted}")
    for item in expect.get("no_edge", []):
        wanted = tuple(item)
        if any(edge[:2] == wanted for edge in edges):
            errors.append(f"unexpected edge {wanted}")
    for label, node_id in expect.get("node_id", {}).items():
        if by_label.get(label) != node_id:
            errors.append(f"node {label} id {by_label.get(label)} != {node_id}")
    if expect.get("unique_labels") and len(by_label) != len(graph.nodes):
        errors.append("graph contains duplicate node labels")
    return errors


def percentile(values: list[float], fraction: float) -> float:
    ordered = sorted(values)
    return ordered[min(len(ordered) - 1, round((len(ordered) - 1) * fraction))]


def main() -> int:
    cases = [json.loads(line) for line in (BACKEND / "eval" / "cases.jsonl").read_text().splitlines() if line.strip()]
    provider = LLM_PROVIDER
    if "--provider" in sys.argv:
        idx = sys.argv.index("--provider")
        if idx + 1 < len(sys.argv):
            provider = sys.argv[idx + 1]
    if "--case" in sys.argv:
        idx = sys.argv.index("--case")
        if idx + 1 < len(sys.argv):
            cid = sys.argv[idx + 1]
            cases = [c for c in cases if c["id"] == cid]
    if "--limit" in sys.argv:
        idx = sys.argv.index("--limit")
        if idx + 1 < len(sys.argv):
            cases = cases[: int(sys.argv[idx + 1])]

    model = RecordingModel(provider)
    planner = AIPlanner(model)
    passed = 0
    latencies: list[float] = []
    failures = []

    req_nodes_total = 0
    req_nodes_found = 0
    req_edges_total = 0
    req_edges_found = 0
    branch_labels_total = 0
    branch_labels_found = 0
    clarify_total = 0
    clarify_correct = 0
    apply_total = 0
    apply_success = 0

    for index, case in enumerate(cases, 1):
        result = planner.interpret(case["transcript"], load_graph(case["graph"]))
        latency = result.timings_ms.get("llm", 0.0)
        latencies.append(latency)
        errors = check(result, case["expect"])
        ok = not errors
        passed += int(ok)

        exp = case.get("expect", {})
        if exp.get("status") == "clarification":
            clarify_total += 1
            if result.status == "clarification":
                clarify_correct += 1
        else:
            apply_total += 1
            if result.status == "applied":
                apply_success += 1

        if result.graph:
            by_label = {node.label: node.id for node in result.graph.nodes}
            edges = {(next((n.label for n in result.graph.nodes if n.id == e.source), e.source), next((n.label for n in result.graph.nodes if n.id == e.target), e.target), e.label) for e in result.graph.edges}
            for n_lab in exp.get("has_node", []):
                req_nodes_total += 1
                if n_lab in by_label:
                    req_nodes_found += 1
            for e_item in exp.get("has_edge", []):
                req_edges_total += 1
                wanted = tuple(e_item)
                if len(wanted) == 2 and any(edge[:2] == wanted for edge in edges):
                    req_edges_found += 1
                elif len(wanted) == 3 and wanted in edges:
                    req_edges_found += 1
                if len(wanted) == 3:
                    branch_labels_total += 1
                    if wanted in edges:
                        branch_labels_found += 1

        print(f"[{index:02}/{len(cases)}] {'PASS' if ok else 'FAIL'} {case['id']} ({latency/1000:.2f}s)", flush=True)
        if errors:
            failures.append((case, errors, model.last_raw, result))

    rate = passed / len(cases) * 100
    node_recall = (req_nodes_found / req_nodes_total * 100) if req_nodes_total else 100.0
    edge_recall = (req_edges_found / req_edges_total * 100) if req_edges_total else 100.0
    branch_acc = (branch_labels_found / branch_labels_total * 100) if branch_labels_total else 100.0
    clarify_acc = (clarify_correct / clarify_total * 100) if clarify_total else 100.0
    apply_acc = (apply_success / apply_total * 100) if apply_total else 100.0

    print(f"\n================ EVALUATION METRICS ================")
    print(f"Total cases evaluated: {len(cases)}")
    print(f"Overall Pass Rate:     {rate:.1f}% ({passed}/{len(cases)})")
    print(f"Required-Node Recall:  {node_recall:.1f}% ({req_nodes_found}/{req_nodes_total})")
    print(f"Required-Edge Recall:  {edge_recall:.1f}% ({req_edges_found}/{req_edges_total})")
    print(f"Branch-Label Accuracy: {branch_acc:.1f}% ({branch_labels_found}/{branch_labels_total})")
    print(f"Clarification Accuracy:{clarify_acc:.1f}% ({clarify_correct}/{clarify_total})")
    print(f"Engine Apply Success:  {apply_acc:.1f}% ({apply_success}/{apply_total})")
    print(f"Average Latency:       {statistics.mean(latencies):.0f} ms")
    print(f"p50 Latency:           {percentile(latencies, .50):.0f} ms")
    print(f"p95 Latency:           {percentile(latencies, .95):.0f} ms")
    print(f"====================================================\n")

    for case, errors, raw, result in failures:
        print(f"\nFAILED {case['id']}\nTranscript: {case['transcript']}\nExpected: {json.dumps(case['expect'], ensure_ascii=False)}\nErrors: {errors}\nPlan: {raw}\nResult errors: {result.errors}")
    return 0 if rate >= 85 else 1


if __name__ == "__main__":
    raise SystemExit(main())
