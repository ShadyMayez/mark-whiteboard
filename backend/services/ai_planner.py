from typing import Protocol

from models.ai_response import AIPlan, InterpretResult
from models.graph import Edge, Graph, Node
from models.operations import GraphOperation
from services.graph_engine import apply_operations, validate_graph
from services.ollama import ModelPlan, OllamaService


class PlannerModel(Protocol):
    def plan(self, transcript: str, graph: Graph, correction: str | None = None) -> ModelPlan: ...


def build_new_graph(plan: AIPlan) -> Graph:
    if plan.intent != "new_diagram":
        raise ValueError("Plan is not a new diagram")
    if not plan.new_nodes:
        raise ValueError("New diagram requires at least one node")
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
    for index, planned in enumerate(plan.new_edges, 1):
        if planned.from_key not in keys or planned.to_key not in keys:
            raise ValueError(f"Edge references unknown temporary key: {planned.from_key} -> {planned.to_key}")
        label = " ".join(planned.label.split())[:40] if planned.label is not None else None
        edges.append(Edge(id=f"e{index}", source=keys[planned.from_key], target=keys[planned.to_key], label=label))
    graph = Graph(title=(plan.title or "")[:80], nodes=nodes, edges=edges, next_node=len(nodes) + 1, next_edge=len(edges) + 1)
    validation = validate_graph(graph)
    if not validation.valid:
        raise ValueError("; ".join(validation.errors))
    return graph


class AIPlanner:
    def __init__(self, model: PlannerModel | None = None) -> None:
        self.model = model or OllamaService()

    def interpret(self, transcript: str, graph: Graph) -> InterpretResult:
        original = graph.model_copy(deep=True)
        total_llm = 0.0
        correction: str | None = None
        last_error = "Planner failed"
        previous_raw = "(no structured output was returned)"
        for _attempt in range(2):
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
                    return InterpretResult(status="clarification", graph=original, question=plan.question, reply=plan.reply, timings_ms={"llm": total_llm})
                if plan.intent == "new_diagram":
                    if plan.operations:
                        raise ValueError("New diagram plan must not contain modify operations")
                    updated = build_new_graph(plan)
                    return InterpretResult(status="applied", graph=updated, summary=plan.reply or f'Created "{updated.title}".', reply=plan.reply, timings_ms={"llm": total_llm})
                if plan.new_nodes or plan.new_edges:
                    raise ValueError("Modify plan must not contain new_nodes or new_edges; use operations only")
                operations = [GraphOperation.model_validate(item.model_dump()) for item in plan.operations]
                if not operations:
                    raise ValueError("Modify plan requires at least one operation")
                applied = apply_operations(original, operations)
                if applied.status != "applied":
                    raise ValueError("; ".join(applied.errors))
                return InterpretResult(status="applied", graph=applied.graph, summary=applied.summary, reply=plan.reply, operations_applied=operations, timings_ms={"llm": total_llm})
            except Exception as exc:
                last_error = str(exc)
                previous_raw = getattr(exc, "raw", previous_raw)
                correction = f"Previous AI output:\n{previous_raw}\n\nExact error:\n{last_error}"
        return InterpretResult(status="rejected", graph=original, errors=[last_error], timings_ms={"llm": total_llm})
