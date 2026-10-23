from models.graph import Graph, Node
from services.graph_prompt import serialize_graph_for_prompt


def test_graph_prompt_surfaces_ambiguous_short_terms() -> None:
    graph = Graph(nodes=[
        Node(id="n1", type="process", label="Email Verification"),
        Node(id="n2", type="decision", label="Verification Successful?"),
    ])

    prompt = serialize_graph_for_prompt(graph)

    assert '"verification" may refer to: Email Verification, Verification Successful?' in prompt
