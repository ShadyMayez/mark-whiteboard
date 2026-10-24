import json
from pathlib import Path

import pytest

from models.graph import Edge, Graph, Node
from models.operations import GraphOperation
from services.graph_engine import apply_operations, find_back_edges, validate_graph
from services.reference_resolver import normalize_reference, resolve_node_reference


@pytest.fixture
def onboarding() -> Graph:
    data = json.loads((Path(__file__).parent / "fixtures" / "onboarding.json").read_text())
    return Graph.model_validate(data)


def op(name: str, **kwargs: object) -> GraphOperation:
    return GraphOperation(op=name, **kwargs)


def test_valid_graph_and_back_edge(onboarding: Graph) -> None:
    assert validate_graph(onboarding).valid
    assert find_back_edges(onboarding) == ["e4"]


def test_empty_long_and_unsupported_node_labels_are_invalid(onboarding: Graph) -> None:
    onboarding.nodes[1].label = ""
    assert any("empty label" in message for message in validate_graph(onboarding).errors)
    onboarding.nodes[1].label = "X" * 41
    assert any("exceeds" in message for message in validate_graph(onboarding).errors)
    onboarding.nodes[1] = Node.model_construct(id="n2", type="unsupported", label="Bad")
    assert any("unsupported type" in message for message in validate_graph(onboarding).errors)


@pytest.mark.parametrize(
    "mutate,error",
    [
        (lambda g: g.nodes.append(g.nodes[0].model_copy()), "Duplicate node ID"),
        (lambda g: g.edges.append(g.edges[0].model_copy()), "Duplicate edge ID"),
        (lambda g: setattr(g.edges[0], "source", "missing"), "source does not exist"),
        (lambda g: setattr(g.edges[0], "target", "missing"), "target does not exist"),
        (lambda g: g.nodes.append(Node(id="n8", type="start", label="Again")), "more than one start"),
        (lambda g: g.edges.append(Edge(id="e8", source="n7", target="n1")), "leaves an end"),
        (lambda g: g.edges.append(Edge(id="e9", source="n2", target="n1")), "targets a start node"),
        (lambda g: g.edges.append(Edge(id="e8", source="n2", target="n2")), "self-loop"),
        (lambda g: g.nodes.extend(Node(id=f"x{i}", type="process", label="X") for i in range(30)), "cannot exceed"),
    ],
)
def test_validation_errors(onboarding: Graph, mutate, error: str) -> None:
    mutate(onboarding)
    assert any(error in message for message in validate_graph(onboarding).errors)


def test_resolver_levels(onboarding: Graph) -> None:
    assert resolve_node_reference(onboarding, "n3").node_id == "n3"
    assert resolve_node_reference(onboarding, "Email Verification").node_id == "n3"
    assert resolve_node_reference(onboarding, " email   verification! ").node_id == "n3"
    assert normalize_reference("إِيميل") == "email"
    assert resolve_node_reference(onboarding, "ايميل فيريفيكيشن").node_id == "n3"
    assert resolve_node_reference(onboarding, "email verif").node_id == "n3"
    assert resolve_node_reference(onboarding, "verification").status == "ambiguous"
    assert resolve_node_reference(onboarding, "does not exist").status == "not_found"


def test_resolver_ambiguity() -> None:
    graph = Graph(nodes=[Node(id="n1", type="process", label="Create Customer Profile"), Node(id="n2", type="process", label="Profile Verification")])
    result = resolve_node_reference(graph, "Profile")
    assert result.status == "ambiguous"
    assert len(result.candidates) == 2


def test_add_step_zero_one_multiple_and_truncation(onboarding: Graph) -> None:
    zero = apply_operations(onboarding, [op("add_step", from_ref="End", label="After")])
    assert zero.status == "rejected"  # validation rejects an edge leaving end
    one = apply_operations(onboarding, [op("add_step", from_ref="Account Activation", label="X" * 60)])
    assert one.status == "applied"
    new = next(node for node in one.graph.nodes if node.id == "n8")
    assert len(new.label) == 40
    assert {(e.source, e.target) for e in one.graph.edges} >= {("n5", "n8"), ("n8", "n6")}
    many = apply_operations(onboarding, [op("add_step", from_ref="Verification Successful?", label="Extra")])
    assert many.status == "rejected"


def test_add_step_zero_outgoing() -> None:
    graph = Graph(nodes=[Node(id="n1", type="process", label="A")], next_node=2)
    result = apply_operations(graph, [op("add_step", from_ref="A", label="B")])
    assert result.status == "applied"
    assert [(e.source, e.target) for e in result.graph.edges] == [("n1", "n2")]


def test_insert_between_and_missing(onboarding: Graph) -> None:
    result = apply_operations(onboarding, [op("insert_between", from_ref="Account Activation", to_ref="Welcome Message", label="Profile")])
    assert result.status == "applied"
    assert {(e.source, e.target) for e in result.graph.edges} >= {("n5", "n8"), ("n8", "n6")}
    assert apply_operations(onboarding, [op("insert_between", from_ref="Start", to_ref="End", label="X")]).status == "rejected"


def test_connect_disconnect_and_labels(onboarding: Graph) -> None:
    connected = apply_operations(onboarding, [op("connect", from_ref="Welcome Message", to_ref="Account Activation", edge_label="Failed")])
    assert connected.status == "applied"
    edge = next(e for e in connected.graph.edges if e.id == "e8")
    assert edge.label == "Failed" and edge.id in find_back_edges(connected.graph)
    assert apply_operations(onboarding, [op("connect", from_ref="User Creation", to_ref="User Creation")]).status == "rejected"
    disconnected = apply_operations(onboarding, [op("disconnect", from_ref="Start", to_ref="User Creation")])
    assert disconnected.status == "applied"
    assert apply_operations(onboarding, [op("disconnect", from_ref="Start", to_ref="End")]).status == "rejected"
    simple = Graph(nodes=[Node(id="n1", type="process", label="A"), Node(id="n2", type="process", label="B")], next_node=3)
    forward = apply_operations(simple, [op("connect", from_ref="A", to_ref="B")])
    assert forward.status == "applied" and forward.graph.edges[0].source == "n1"


def test_rename_keeps_id_and_ambiguity(onboarding: Graph) -> None:
    result = apply_operations(onboarding, [op("rename", ref="Welcome Message", label="Send Welcome Message")])
    assert result.status == "applied"
    assert next(n for n in result.graph.nodes if n.id == "n6").label == "Send Welcome Message"
    ambiguous = Graph(nodes=[Node(id="n1", type="process", label="Create Profile"), Node(id="n2", type="process", label="Verify Profile")])
    assert apply_operations(ambiguous, [op("rename", ref="Profile", label="X")]).status == "rejected"


def test_remove_reconnect_modes_and_no_duplicate() -> None:
    graph = Graph(nodes=[Node(id="n1", type="process", label="A"), Node(id="n2", type="process", label="B"), Node(id="n3", type="process", label="C")], edges=[Edge(id="e1", source="n1", target="n2"), Edge(id="e2", source="n2", target="n3")], next_node=4, next_edge=3)
    joined = apply_operations(graph, [op("remove", ref="B")])
    assert {(e.source, e.target) for e in joined.graph.edges} == {("n1", "n3")}
    detached = apply_operations(graph, [op("remove", ref="B", reconnect=False)])
    assert detached.graph.edges == []
    fan = Graph(nodes=[Node(id=f"n{i}", type="process", label=str(i)) for i in range(1, 6)], edges=[Edge(id="e1", source="n1", target="n3"), Edge(id="e2", source="n2", target="n3"), Edge(id="e3", source="n3", target="n4"), Edge(id="e4", source="n3", target="n5"), Edge(id="e5", source="n1", target="n4")], next_node=6, next_edge=6)
    removed = apply_operations(fan, [op("remove", ref="n3")])
    pairs = [(e.source, e.target) for e in removed.graph.edges]
    assert len(pairs) == len(set(pairs)) and set(pairs) >= {("n1", "n4"), ("n1", "n5"), ("n2", "n4"), ("n2", "n5")}


def test_set_and_clear_edge_label(onboarding: Graph) -> None:
    set_result = apply_operations(onboarding, [op("set_edge_label", from_ref="Account Activation", to_ref="Welcome Message", edge_label="Next")])
    assert next(e for e in set_result.graph.edges if e.id == "e6").label == "Next"
    clear_result = apply_operations(set_result.graph, [op("set_edge_label", from_ref="Account Activation", to_ref="Welcome Message", edge_label=None)])
    assert next(e for e in clear_result.graph.edges if e.id == "e6").label is None
    assert apply_operations(onboarding, [op("set_edge_label", from_ref="Start", to_ref="End", edge_label="X")]).status == "rejected"


def test_atomic_batch_and_ids_never_reused(onboarding: Graph) -> None:
    original = onboarding.model_dump()
    result = apply_operations(onboarding, [op("rename", ref="Welcome Message", label="Changed"), op("connect", from_ref="Start", to_ref="Start")])
    assert result.status == "rejected" and result.graph.model_dump() == original and onboarding.model_dump() == original
    removed = apply_operations(onboarding, [op("remove", ref="Email Verification", reconnect=False), op("add_step", from_ref="Account Activation", label="New")])
    assert any(node.id == "n8" for node in removed.graph.nodes)


def test_three_step_demo_scenario(onboarding: Graph) -> None:
    result = apply_operations(onboarding, [
        op("insert_between", from_ref="Account Activation", to_ref="Welcome Message", label="Create Customer Profile"),
        op("connect", from_ref="Create Customer Profile", to_ref="Account Activation", edge_label="Failed"),
        op("rename", ref="Welcome Message", label="Send Welcome Message"),
    ])
    assert result.status == "applied"
    assert {(e.source, e.target, e.label) for e in result.graph.edges} >= {("n5", "n8", None), ("n8", "n6", None), ("n8", "n5", "Failed")}
    assert next(n for n in result.graph.nodes if n.id == "n6").label == "Send Welcome Message"
    assert "e10" in find_back_edges(result.graph)
    assert "Inserted" in result.summary and "Connected" in result.summary and "Renamed" in result.summary
