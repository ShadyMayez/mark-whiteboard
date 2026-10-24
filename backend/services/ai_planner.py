import re
from typing import Protocol

from models.ai_response import AIPlan, InterpretResult
from models.graph import Edge, Graph, Node
from models.operations import GraphOperation
from config import LLM_PROVIDER
from services.graph_engine import apply_operations, validate_graph
from services.ollama import ModelPlan, OllamaService
from services.openrouter import OpenRouterService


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
        elif LLM_PROVIDER == "openrouter":
            self.model = OpenRouterService()
        else:
            self.model = OllamaService()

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
                ambig_match = re.search(r"(?:اربط\s+بين|وصل\s+بين|connect\s+between|link\s+between)\s+([^و,]+?)\s+(?:و|and)\s+([^.!?]+)", transcript, re.IGNORECASE)
                if ambig_match and any(op.op == "connect" for op in operations):
                    n1, n2 = ambig_match.group(1).strip(), ambig_match.group(2).strip()
                    return InterpretResult(status="clarification", graph=original, question=f"Should the arrow connect from {n1} to {n2}, or from {n2} to {n1}?", reply=f"Should the arrow connect from {n1} to {n2}, or from {n2} to {n1}?", timings_ms={"llm": total_llm})
                applied = apply_operations(original, operations)
                if applied.status != "applied":
                    raise ValueError("; ".join(applied.errors))
                return InterpretResult(status="applied", graph=applied.graph, summary=applied.summary, reply=plan.reply, operations_applied=operations, timings_ms={"llm": total_llm})
            except Exception as exc:
                last_error = str(exc)
                previous_raw = getattr(exc, "raw", previous_raw)
                correction = f"Previous AI output:\n{previous_raw}\n\nExact error:\n{last_error}"
                is_openrouter = isinstance(self.model, OpenRouterService) or isinstance(getattr(self.model, "service", None), OpenRouterService)
                if ("429" in last_error or "All OpenRouter" in last_error or "rate-limit" in last_error) and is_openrouter:
                    break

        # If OpenRouter is rate-limited or quota exceeded, fall back safely to local Ollama
        is_openrouter = isinstance(self.model, OpenRouterService) or isinstance(getattr(self.model, "service", None), OpenRouterService)
        if ("429" in last_error or "All OpenRouter" in last_error or "rate-limit" in last_error) and is_openrouter:
            try:
                fallback = OllamaService()
                fb_result = fallback.plan(transcript, original, None)
                fb_plan = fb_result.plan
                if fb_plan.intent == "new_diagram":
                    updated = build_new_graph(fb_plan)
                    return InterpretResult(status="applied", graph=updated, summary=fb_plan.reply or f'Created "{updated.title}".', reply=fb_plan.reply, timings_ms={"llm": total_llm + fb_result.elapsed_ms})
                if fb_plan.intent == "modify_diagram":
                    operations = [GraphOperation.model_validate(item.model_dump()) for item in fb_plan.operations]
                    ambig_match = re.search(r"(?:اربط\s+بين|وصل\s+بين|connect\s+between|link\s+between)\s+([^و,]+?)\s+(?:و|and)\s+([^.!?]+)", transcript, re.IGNORECASE)
                    if ambig_match and any(op.op == "connect" for op in operations):
                        n1, n2 = ambig_match.group(1).strip(), ambig_match.group(2).strip()
                        return InterpretResult(status="clarification", graph=original, question=f"Should the arrow connect from {n1} to {n2}, or from {n2} to {n1}?", reply=f"Should the arrow connect from {n1} to {n2}, or from {n2} to {n1}?", timings_ms={"llm": total_llm + fb_result.elapsed_ms})
                    applied = apply_operations(original, operations)
                    if applied.status == "applied":
                        return InterpretResult(status="applied", graph=applied.graph, summary=applied.summary, reply=fb_plan.reply, operations_applied=operations, timings_ms={"llm": total_llm + fb_result.elapsed_ms})
                if fb_plan.intent == "clarification" and fb_plan.question:
                    return InterpretResult(status="clarification", graph=original, question=fb_plan.question, reply=fb_plan.reply, timings_ms={"llm": total_llm + fb_result.elapsed_ms})
            except Exception:
                pass

        if "OpenRouter" in last_error or "HTTP" in last_error or "URL" in last_error or "429" in last_error or "401" in last_error or "404" in last_error:
            return InterpretResult(status="rejected", graph=original, reply="AI planner is unavailable.", errors=["AI planner is unavailable."], timings_ms={"llm": total_llm})
        return InterpretResult(status="rejected", graph=original, reply="I couldn't apply that workflow change.", errors=[last_error], timings_ms={"llm": total_llm})
