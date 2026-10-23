import re
from collections import defaultdict

from models.graph import Graph


def serialize_graph_for_prompt(graph: Graph) -> str:
    nodes = "\n".join(f"- {node.label} [{node.type}]" for node in graph.nodes) or "- (empty)"
    labels = {node.id: node.label for node in graph.nodes}
    edges = "\n".join(
        f"- {labels.get(edge.source, edge.source)} -> {labels.get(edge.target, edge.target)}"
        + (f" (label: {edge.label})" if edge.label else "")
        for edge in graph.edges
    ) or "- (none)"
    term_labels: dict[str, set[str]] = defaultdict(set)
    for node in graph.nodes:
        for term in set(re.findall(r"[a-zA-Z]{4,}", node.label.casefold())):
            term_labels[term].add(node.label)
    ambiguous = "\n".join(
        f'- "{term}" may refer to: {", ".join(sorted(matching_labels))}'
        for term, matching_labels in sorted(term_labels.items())
        if len(matching_labels) > 1
    ) or "- (none)"
    return (
        f"CURRENT GRAPH\n\nTITLE\n{graph.title or '(untitled)'}\n\nNODES\n{nodes}\n\nEDGES\n{edges}"
        f"\n\nAMBIGUOUS SHORT LABEL TERMS\n{ambiguous}"
    )
