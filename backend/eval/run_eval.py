import json
import statistics
import sys
from pathlib import Path

BACKEND = Path(__file__).resolve().parents[1]
ROOT = BACKEND.parent
sys.path.insert(0, str(BACKEND))

from models.graph import Graph  # noqa: E402
from services.ai_planner import AIPlanner  # noqa: E402
from services.ollama import OllamaService  # noqa: E402


class RecordingModel:
    def __init__(self) -> None:
        self.service = OllamaService()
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
    model = RecordingModel()
    planner = AIPlanner(model)
    passed = 0
    latencies: list[float] = []
    failures = []
    for index, case in enumerate(cases, 1):
        result = planner.interpret(case["transcript"], load_graph(case["graph"]))
        latency = result.timings_ms.get("llm", 0.0)
        latencies.append(latency)
        errors = check(result, case["expect"])
        ok = not errors
        passed += int(ok)
        print(f"[{index:02}/{len(cases)}] {'PASS' if ok else 'FAIL'} {case['id']} ({latency/1000:.2f}s)", flush=True)
        if errors:
            failures.append((case, errors, model.last_raw, result))
    rate = passed / len(cases) * 100
    print(f"\nTotal cases: {len(cases)}\nPassed: {passed}\nFailed: {len(cases)-passed}\nPass rate: {rate:.1f}%")
    print(f"Average LLM latency: {statistics.mean(latencies):.0f} ms\np50 latency: {percentile(latencies, .50):.0f} ms\np95 latency: {percentile(latencies, .95):.0f} ms")
    for case, errors, raw, result in failures:
        print(f"\nFAILED {case['id']}\nTranscript: {case['transcript']}\nExpected: {json.dumps(case['expect'], ensure_ascii=False)}\nErrors: {errors}\nPlan: {raw}\nResult errors: {result.errors}")
    return 0 if rate >= 85 else 1


if __name__ == "__main__":
    raise SystemExit(main())
