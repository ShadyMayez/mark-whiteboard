import re
from typing import Protocol

from models.ai_response import AIPlan, InterpretResult
from models.graph import Edge, Graph, Node
from models.operations import GraphOperation
from config import LLM_PROVIDER
from services.graph_engine import apply_operations, validate_graph
from services.ollama import ModelPlan
from services.openrouter import OpenRouterService


_SYMMETRIC_CONNECT_PATTERNS = (
    # "اربط بين A و B" / "وصل بين A و B"
    re.compile(r"(?:اربط|وصل|وصّل)\s+بين\s+(.+?)\s+و\s*(.+?)\s*(?:[.!?؟،,]|$)"),
    # "connect between A and B" / "link between A and B"
    re.compile(r"\b(?:connect|link|join)\s+between\s+(.+?)\s+and\s+(.+?)\s*(?:[.!?,]|$)", re.IGNORECASE),
    # "link A and B" with no explicit "to" / "with" target
    re.compile(r"\b(?:connect|link|join)\s+(?!between\b)(.+?)\s+and\s+(.+?)\s*(?:[.!?,]|$)", re.IGNORECASE),
)


def symmetric_connect_pair(transcript: str) -> tuple[str, str] | None:
    """Return (A, B) when the command connects two nodes without saying which way the arrow goes.

    Directed phrasing such as "اربط A بـ B", "connect A to B" or "connect A and B to C"
    is explicit and must never be turned into a clarification.
    """
    text = " ".join(transcript.split())
    for pattern in _SYMMETRIC_CONNECT_PATTERNS:
        match = pattern.search(text)
        if not match:
            continue
        first, second = match.group(1).strip(), match.group(2).strip()
        if re.search(r"\b(?:to|into|with)\b|\bبـ|\bب\s|\bل[ـل]|\bالى\b|\bإلى\b", f"{first} {second}", re.IGNORECASE):
            continue
        if first and second:
            return first, second
    return None


_ARABIC = re.compile(r"[\u0600-\u06ff\u0750-\u077f\ufb50-\ufdff\ufe70-\ufeff]")


def non_english_texts(texts: list[str | None]) -> list[str]:
    """Output must be English only; return any text that still contains Arabic script."""
    return [text for text in texts if text and _ARABIC.search(text)]


def design_issues(graph: Graph) -> list[str]:
    """Structural problems that make a generated diagram incomplete or misleading for a client."""
    issues = list(validate_graph(graph).warnings)
    for text in non_english_texts([graph.title, *(node.label for node in graph.nodes), *(edge.label for edge in graph.edges)]):
        issues.append(f'"{text}" is not English; translate it to professional English')
    by_id = {node.id: node for node in graph.nodes}
    outgoing: dict[str, list[Edge]] = {node.id: [] for node in graph.nodes}
    for edge in graph.edges:
        outgoing.setdefault(edge.source, []).append(edge)
    incoming = {edge.target for edge in graph.edges}
    entries = [node for node in graph.nodes if node.id not in incoming]
    if len(graph.nodes) > 1 and len(entries) > 1:
        issues.append("Diagram has several disconnected starting steps: " + ", ".join(f'"{node.label}"' for node in entries) + "; connect them into one flow")
    for node in graph.nodes:
        edges = outgoing.get(node.id, [])
        if node.type == "decision" and not edges:
            issues.append(f'Decision "{node.label}" has no outcomes')
        if node.type == "decision":
            unlabeled = [edge for edge in edges if not (edge.label or "").strip()]
            if unlabeled:
                issues.append(f'Decision "{node.label}" has unlabeled outcome arrows; label every branch (e.g. Yes / No)')
            targets = [by_id[edge.target].label for edge in edges if edge.target in by_id]
            if len(targets) != len(set(targets)):
                issues.append(f'Decision "{node.label}" sends two branches to the same step')
    return issues


class PlannerModel(Protocol):
    def plan(self, transcript: str, graph: Graph, correction: str | None = None) -> ModelPlan: ...


def build_new_graph(plan: AIPlan) -> Graph:
    if plan.intent != "new_diagram":
        raise ValueError("Plan is not a new diagram")
    if not plan.new_nodes:
        raise ValueError("New diagram requires at least one node")
    # Diagrams show only business steps: drop Start/End boundary nodes the model may still emit.
    boundary = {planned.key for planned in plan.new_nodes if planned.type in {"start", "end"}}
    if boundary and len(boundary) < len(plan.new_nodes):
        plan = plan.model_copy(update={
            "new_nodes": [planned for planned in plan.new_nodes if planned.key not in boundary],
            "new_edges": [planned for planned in plan.new_edges if planned.from_key not in boundary and planned.to_key not in boundary],
        })
    keys: dict[str, str] = {}
    labels: set[str] = set()
    nodes: list[Node] = []
    for index, planned in enumerate(plan.new_nodes, 1):
        if not planned.key or planned.key in keys:
            raise ValueError(f"Duplicate or empty temporary node key: {planned.key}")
        keys[planned.key] = f"n{index}"
        label = " ".join(planned.label.split())[:40]
        if not label:
            raise ValueError("New node label must not be empty")
        normalized_label = label.casefold()
        if normalized_label in labels:
            raise ValueError(f'New diagram contains duplicate node label: "{label}"; reuse its temporary key for loops')
        labels.add(normalized_label)
        nodes.append(Node(id=f"n{index}", type=planned.type, label=label))
    edges: list[Edge] = []
    seen_edges: set[tuple[str, str, str | None]] = set()
    for index, planned in enumerate(plan.new_edges, 1):
        if planned.from_key not in keys or planned.to_key not in keys:
            raise ValueError(f"Edge references unknown temporary key: {planned.from_key} -> {planned.to_key}")
        label = " ".join(planned.label.split())[:40] if planned.label is not None else None
        source_id = keys[planned.from_key]
        target_id = keys[planned.to_key]
        edge_key = (source_id, target_id, label)
        if edge_key in seen_edges:
            raise ValueError(f"Duplicate edge from {source_id} to {target_id}")
        seen_edges.add(edge_key)
        edges.append(Edge(id=f"e{index}", source=source_id, target=target_id, label=label))
    graph = Graph(title=(plan.title or "")[:80], nodes=nodes, edges=edges, next_node=len(nodes) + 1, next_edge=len(edges) + 1)
    validation = validate_graph(graph)
    if not validation.valid:
        raise ValueError("; ".join(validation.errors))
    return graph


class AIPlanner:
    def __init__(self, model: PlannerModel | None = None) -> None:
        if model is not None:
            self.model = model
        elif LLM_PROVIDER == "gemini":
            from services.gemini_planner import GeminiPlannerService
            self.model = GeminiPlannerService()
        else:
            self.model = OpenRouterService()

    def interpret(self, transcript: str, graph: Graph) -> InterpretResult:
        original = graph.model_copy(deep=True)
        total_llm = 0.0
        correction: str | None = None
        last_error = "Planner failed"
        previous_raw = "(no structured output was returned)"
        # Best structurally-valid new diagram seen so far, with its outstanding design issues.
        drafted: tuple[InterpretResult, list[str]] | None = None
        for attempt in range(2):
            try:
                model_result = self.model.plan(transcript, original, correction)
                total_llm += model_result.elapsed_ms
                previous_raw = model_result.raw
                plan = model_result.plan
                if plan.intent == "clarification":
                    if plan.new_nodes or plan.new_edges or plan.operations:
                        raise ValueError("Clarification plan must not contain nodes, edges, or operations")
                    if not plan.question:
                        raise ValueError("Clarification plan requires a question")
                    choices = getattr(plan, "choices", []) or []
                    if not choices and plan.question:
                        q_match = re.search(r"(?:connect\s+from|from)\s+(.+?)\s+to\s+(.+?),\s+or\s+(?:from\s+)?(.+?)\s+to\s+(.+?)(?:\?|$)", plan.question, re.IGNORECASE)
                        if q_match:
                            choices = [f"{q_match.group(1).strip()} → {q_match.group(2).strip()}", f"{q_match.group(3).strip()} → {q_match.group(4).strip()}"]
                    return InterpretResult(status="clarification", graph=original, question=plan.question, reply=plan.reply, choices=choices, timings_ms={"llm": total_llm})
                if plan.intent == "new_diagram":
                    if plan.operations:
                        raise ValueError("New diagram plan must not contain modify operations")
                    updated = build_new_graph(plan)
                    candidate = InterpretResult(status="applied", graph=updated, summary=plan.reply or f'Created "{updated.title}".', reply=plan.reply, timings_ms={"llm": total_llm})
                    issues = design_issues(updated)
                    if drafted is None or len(issues) < len(drafted[1]):
                        drafted = (candidate, issues)
                    if not issues or attempt == 1:
                        break
                    # One self-review pass: hand the concrete design issues back to the model.
                    previous_raw = model_result.raw
                    correction = (
                        f"Previous AI output:\n{previous_raw}\n\nThe diagram is valid JSON but has design issues:\n- "
                        + "\n- ".join(issues)
                        + "\nFix only these issues and keep everything else the user asked for."
                    )
                    continue
                if plan.new_nodes or plan.new_edges:
                    raise ValueError("Modify plan must not contain new_nodes or new_edges; use operations only")
                operations = [GraphOperation.model_validate(item.model_dump()) for item in plan.operations]
                if not operations:
                    raise ValueError("Modify plan requires at least one operation")
                arabic = non_english_texts([text for op in operations for text in (op.label, op.edge_label)])
                if arabic and attempt == 0:
                    previous_raw = model_result.raw
                    correction = (
                        f"Previous AI output:\n{previous_raw}\n\nNew labels must be English only. Translate: "
                        + ", ".join(f'"{text}"' for text in arabic)
                    )
                    continue
                symmetric = symmetric_connect_pair(transcript)
                if symmetric and any(op.op == "connect" for op in operations):
                    n1, n2 = symmetric
                    choices = [f"{n1} → {n2}", f"{n2} → {n1}"]
                    return InterpretResult(status="clarification", graph=original, question=f"Should the arrow connect from {n1} to {n2}, or from {n2} to {n1}?", reply=f"Should the arrow connect from {n1} to {n2}, or from {n2} to {n1}?", choices=choices, timings_ms={"llm": total_llm})
                applied = apply_operations(original, operations)
                if applied.status != "applied":
                    raise ValueError("; ".join(applied.errors))
                return InterpretResult(status="applied", graph=applied.graph, summary=applied.summary, reply=plan.reply, operations_applied=operations, timings_ms={"llm": total_llm})
            except Exception as exc:
                if drafted is not None:
                    break
                last_error = str(exc)
                previous_raw = getattr(exc, "raw", previous_raw)
                correction = f"Previous AI output:\n{previous_raw}\n\nExact error:\n{last_error}"
                if "429" in last_error or "All OpenRouter" in last_error or "rate-limit" in last_error or "401" in last_error:
                    break

        if drafted is not None:
            result = drafted[0]
            result.timings_ms = {"llm": total_llm}
            return result
        if "OpenRouter" in last_error or "Gemini" in last_error or "HTTP" in last_error or "URL" in last_error or "429" in last_error or "401" in last_error or "404" in last_error or "rate-limit" in last_error:
            provider_label = "Gemini" if LLM_PROVIDER == "gemini" else "OpenRouter"
            return InterpretResult(status="rejected", graph=original, reply=f"AI planner is temporarily unavailable via {provider_label}. Please try again.", errors=["AI planner is unavailable."], timings_ms={"llm": total_llm})
        return InterpretResult(status="rejected", graph=original, reply="I couldn't apply that workflow change.", errors=[last_error], timings_ms={"llm": total_llm})
