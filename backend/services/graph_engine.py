from collections import defaultdict

from models.graph import Edge, Graph, Node
from models.operations import ApplyResult, GraphOperation, ValidationResult
from services.reference_resolver import resolve_node_reference

MAX_NODES = 25
MAX_LABEL_LENGTH = 40


class OperationError(ValueError):
    pass


def _clean_label(value: str | None, field: str = "label") -> str:
    cleaned = " ".join((value or "").split())
    if not cleaned:
        raise OperationError(f"{field} must not be empty")
    return cleaned[:MAX_LABEL_LENGTH]


def validate_graph(graph: Graph) -> ValidationResult:
    errors: list[str] = []
    warnings: list[str] = []
    node_ids = [node.id for node in graph.nodes]
    edge_ids = [edge.id for edge in graph.edges]
    if len(node_ids) != len(set(node_ids)):
        errors.append("Duplicate node ID")
    if len(edge_ids) != len(set(edge_ids)):
        errors.append("Duplicate edge ID")
    if len(graph.nodes) > MAX_NODES:
        errors.append(f"Graph cannot exceed {MAX_NODES} nodes")
    if sum(node.type == "start" for node in graph.nodes) > 1:
        errors.append("Graph cannot contain more than one start node")
    known = set(node_ids)
    by_id = {node.id: node for node in graph.nodes}
    for node in graph.nodes:
        if not node.label.strip():
            errors.append(f"Node {node.id} has an empty label")
        if len(node.label) > MAX_LABEL_LENGTH:
            errors.append(f"Node {node.id} label exceeds {MAX_LABEL_LENGTH} characters")
        if node.type not in {"start", "process", "decision", "end"}:
            errors.append(f"Node {node.id} has unsupported type: {node.type}")
    seen_edges: set[tuple[str, str, str | None]] = set()
    for edge in graph.edges:
        edge_key = (edge.source, edge.target, edge.label)
        if edge_key in seen_edges:
            errors.append(f"Duplicate edge from {edge.source} to {edge.target}")
        seen_edges.add(edge_key)
        if edge.source not in known:
            errors.append(f"Edge {edge.id} source does not exist: {edge.source}")
        if edge.target not in known:
            errors.append(f"Edge {edge.id} target does not exist: {edge.target}")
        if edge.source == edge.target:
            errors.append(f"Edge {edge.id} is a self-loop")
        if edge.source in by_id and by_id[edge.source].type == "end":
            errors.append(f"Edge {edge.id} leaves an end node")
        if edge.target in by_id and by_id[edge.target].type == "start":
            errors.append(f"Edge {edge.id} targets a start node")
        if edge.label is not None and not edge.label.strip():
            errors.append(f"Edge {edge.id} has an empty label")
        if edge.label is not None and len(edge.label) > MAX_LABEL_LENGTH:
            errors.append(f"Edge {edge.id} label exceeds {MAX_LABEL_LENGTH} characters")
    outgoing: dict[str, list[Edge]] = defaultdict(list)
    incoming: dict[str, list[Edge]] = defaultdict(list)
    for edge in graph.edges:
        outgoing[edge.source].append(edge)
        incoming[edge.target].append(edge)
    starts = [node.id for node in graph.nodes if node.type == "start"]
    if starts:
        if len(graph.nodes) > 1 and not outgoing[starts[0]]:
            warnings.append(f"Start node {starts[0]} has no outgoing edges")
        reached: set[str] = set()
        stack = starts[:]
        while stack:
            current = stack.pop()
            if current in reached:
                continue
            reached.add(current)
            stack.extend(edge.target for edge in outgoing[current])
        for node in graph.nodes:
            if node.id not in reached:
                warnings.append(f"Node {node.id} is unreachable")
    for node in graph.nodes:
        if node.type == "end" and len(graph.nodes) > 1 and not incoming[node.id]:
            warnings.append(f"End node {node.id} has no incoming edges")
        if node.type == "decision":
            edges = outgoing[node.id]
            if len(edges) < 2:
                warnings.append(f"Decision node {node.id} has fewer than two outgoing edges")
            if any(edge.label is None for edge in edges):
                warnings.append(f"Decision node {node.id} has an unlabeled outgoing edge")
            labels = [e.label for e in edges if e.label is not None]
            if len(labels) != len(set(labels)):
                errors.append(f"Decision node {node.id} has duplicate branch labels: {labels}")
    return ValidationResult(valid=not errors, errors=errors, warnings=warnings)


def _resolve(graph: Graph, reference: str | None, field: str) -> Node:
    result = resolve_node_reference(graph, reference or "")
    if result.status == "not_found":
        raise OperationError(f"{field} reference not found: {reference}")
    if result.status == "ambiguous":
        raise OperationError(f"{field} reference is ambiguous: {', '.join(result.candidates)}")
    return next(node for node in graph.nodes if node.id == result.node_id)


def _mint_node(graph: Graph, label: str, node_type: str | None) -> Node:
    while any(node.id == f"n{graph.next_node}" for node in graph.nodes):
        graph.next_node += 1
    node = Node(id=f"n{graph.next_node}", type=node_type or "process", label=_clean_label(label))
    graph.next_node += 1
    graph.nodes.append(node)
    return node


def _mint_edge(graph: Graph, source: str, target: str, label: str | None = None) -> Edge:
    if source == target:
        raise OperationError("Self connections are not allowed")
    while any(edge.id == f"e{graph.next_edge}" for edge in graph.edges):
        graph.next_edge += 1
    edge = Edge(id=f"e{graph.next_edge}", source=source, target=target, label=_clean_label(label, "edge_label") if label is not None else None)
    graph.next_edge += 1
    graph.edges.append(edge)
    return edge


def _direct_edges(graph: Graph, source: str, target: str) -> list[Edge]:
    return [edge for edge in graph.edges if edge.source == source and edge.target == target]


def _apply_one(graph: Graph, operation: GraphOperation) -> str:
    if operation.op == "add_step":
        source = _resolve(graph, operation.from_ref, "from")
        outgoing = [edge for edge in graph.edges if edge.source == source.id]
        if len(outgoing) > 1:
            raise OperationError("add_step requires a branch target when the source has multiple outgoing edges")
        node = _mint_node(graph, operation.label or "", operation.node_type)
        if outgoing:
            old = outgoing[0]
            graph.edges.remove(old)
            _mint_edge(graph, source.id, node.id, old.label)
            _mint_edge(graph, node.id, old.target)
        else:
            _mint_edge(graph, source.id, node.id, operation.edge_label)
        return f'Added "{node.label}" after "{source.label}".'
    if operation.op == "insert_between":
        source, target = _resolve(graph, operation.from_ref, "from"), _resolve(graph, operation.to_ref, "to")
        direct = _direct_edges(graph, source.id, target.id)
        if len(direct) != 1:
            raise OperationError("insert_between requires exactly one direct edge")
        old = direct[0]
        node = _mint_node(graph, operation.label or "", operation.node_type)
        graph.edges.remove(old)
        _mint_edge(graph, source.id, node.id, old.label)
        _mint_edge(graph, node.id, target.id)
        return f'Inserted "{node.label}" between "{source.label}" and "{target.label}".'
    if operation.op == "connect":
        source, target = _resolve(graph, operation.from_ref, "from"), _resolve(graph, operation.to_ref, "to")
        if _direct_edges(graph, source.id, target.id):
            raise OperationError("A direct edge already exists")
        edge = _mint_edge(graph, source.id, target.id, operation.edge_label)
        suffix = f' with label "{edge.label}"' if edge.label else ""
        return f'Connected "{source.label}" to "{target.label}"{suffix}.'
    if operation.op == "disconnect":
        source, target = _resolve(graph, operation.from_ref, "from"), _resolve(graph, operation.to_ref, "to")
        direct = _direct_edges(graph, source.id, target.id)
        if not direct:
            raise OperationError("No direct edge exists")
        if len(direct) > 1:
            raise OperationError("Multiple direct edges exist; an edge identifier is required")
        graph.edges.remove(direct[0])
        return f'Disconnected "{source.label}" from "{target.label}".'
    if operation.op == "rename":
        node = _resolve(graph, operation.ref, "node")
        old = node.label
        node.label = _clean_label(operation.label)
        return f'Renamed "{old}" to "{node.label}".'
    if operation.op == "remove":
        node = _resolve(graph, operation.ref, "node")
        incoming = [edge for edge in graph.edges if edge.target == node.id]
        outgoing = [edge for edge in graph.edges if edge.source == node.id]
        graph.edges = [edge for edge in graph.edges if edge.source != node.id and edge.target != node.id]
        graph.nodes.remove(node)
        if operation.reconnect is not False:
            for before in incoming:
                for after in outgoing:
                    if before.source != after.target and not _direct_edges(graph, before.source, after.target):
                        _mint_edge(graph, before.source, after.target, before.label or after.label)
        return f'Removed "{node.label}"{ " and reconnected its neighbors" if operation.reconnect is not False else "" }.'
    if operation.op == "set_edge_label":
        source, target = _resolve(graph, operation.from_ref, "from"), _resolve(graph, operation.to_ref, "to")
        direct = _direct_edges(graph, source.id, target.id)
        if len(direct) != 1:
            raise OperationError("set_edge_label requires exactly one direct edge")
        direct[0].label = _clean_label(operation.edge_label, "edge_label") if operation.edge_label is not None else None
        return f'Updated the edge label from "{source.label}" to "{target.label}".'
    raise OperationError(f"Unsupported operation: {operation.op}")


def apply_operations(graph: Graph, operations: list[GraphOperation]) -> ApplyResult:
    original = graph.model_copy(deep=True)
    initial = validate_graph(original)
    if not initial.valid:
        return ApplyResult(status="rejected", graph=original, errors=initial.errors, warnings=initial.warnings)
    working = original.model_copy(deep=True)
    summaries: list[str] = []
    try:
        for operation in operations:
            summaries.append(_apply_one(working, operation))
        validation = validate_graph(working)
        if not validation.valid:
            raise OperationError("; ".join(validation.errors))
    except (OperationError, ValueError) as exc:
        return ApplyResult(status="rejected", graph=original, errors=[str(exc)], warnings=initial.warnings)
    return ApplyResult(status="applied", graph=working, summary=" ".join(summaries), warnings=validation.warnings)


def find_back_edges(graph: Graph) -> list[str]:
    outgoing: dict[str, list[Edge]] = defaultdict(list)
    for edge in graph.edges:
        outgoing[edge.source].append(edge)
    color: dict[str, int] = {node.id: 0 for node in graph.nodes}
    result: list[str] = []

    def visit(node_id: str) -> None:
        color[node_id] = 1
        for edge in outgoing[node_id]:
            if color.get(edge.target) == 1:
                result.append(edge.id)
            elif color.get(edge.target) == 0:
                visit(edge.target)
        color[node_id] = 2

    for node in graph.nodes:
        if color[node.id] == 0:
            visit(node.id)
    return result
