import re
from collections import defaultdict

from models.graph import Graph


def serialize_graph_for_prompt(graph: Graph, summary: str | None = None) -> str:
    lines = [f"Title: {graph.title or '(untitled)'}"]
    if summary:
        lines.append(f"Summary: {summary}")
    lines.append("Nodes:")
    if not graph.nodes:
        lines.append("  (empty)")
    else:
        for node in graph.nodes:
            lines.append(f"{node.id} {node.label} [{node.type}]")
    lines.append("Edges:")
    if not graph.edges:
        lines.append("  (none)")
    else:
        for edge in graph.edges:
            label_part = f" [{edge.label}]" if edge.label else ""
            lines.append(f"{edge.id} {edge.source} -> {edge.target}{label_part}")

    term_labels: dict[str, set[str]] = defaultdict(set)
    for node in graph.nodes:
        for term in set(re.findall(r"[a-zA-Z]{4,}", node.label.casefold())):
            term_labels[term].add(node.label)
    ambiguous = [
        f'- "{term}" may refer to: {", ".join(sorted(matching_labels))}'
        for term, matching_labels in sorted(term_labels.items())
        if len(matching_labels) > 1
    ]
    if ambiguous:
        lines.append("\nAmbiguous Short Label Terms:")
        lines.extend(ambiguous)
    return "\n".join(lines)

