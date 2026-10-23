import json
import re
import unicodedata
from difflib import SequenceMatcher
from pathlib import Path
from typing import Literal

from pydantic import BaseModel, Field

from models.graph import Graph

FUZZY_THRESHOLD = 0.60
AMBIGUITY_MARGIN = 0.08
_MAP = json.loads((Path(__file__).parents[1] / "data" / "transliteration.json").read_text(encoding="utf-8"))


class ResolutionResult(BaseModel):
    status: Literal["resolved", "not_found", "ambiguous"]
    node_id: str | None = None
    candidates: list[str] = Field(default_factory=list)


def normalize_reference(value: str) -> str:
    text = value.lower().strip()
    text = "".join(ch for ch in unicodedata.normalize("NFD", text) if unicodedata.category(ch) != "Mn")
    text = text.translate(str.maketrans({"أ": "ا", "إ": "ا", "آ": "ا", "ى": "ي", "ة": "ه"}))
    text = re.sub(r"[^\w\s]", " ", text, flags=re.UNICODE)
    text = " ".join(text.split())
    tokens = [_MAP.get(token, token) for token in text.split()]
    text = " ".join(tokens)
    if text.startswith("ال") and " " not in text and len(text) > 3:
        text = text[2:]
    return text


def _score(reference: str, label: str) -> float:
    left, right = normalize_reference(reference), normalize_reference(label)
    ratio = SequenceMatcher(None, left, right).ratio()
    left_tokens, right_tokens = set(left.split()), set(right.split())
    overlap = len(left_tokens & right_tokens) / max(1, len(left_tokens))
    containment = 0.85 if left and (left in right or right in left) else 0.0
    return max(ratio, overlap, containment)


def resolve_node_reference(graph: Graph, reference: str) -> ResolutionResult:
    if not reference or not reference.strip():
        return ResolutionResult(status="not_found")
    exact_id = [node for node in graph.nodes if node.id == reference.strip()]
    if exact_id:
        return ResolutionResult(status="resolved", node_id=exact_id[0].id)
    normalized = normalize_reference(reference)
    exact_labels = [node for node in graph.nodes if normalize_reference(node.label) == normalized]
    if len(exact_labels) == 1:
        return ResolutionResult(status="resolved", node_id=exact_labels[0].id)
    if len(exact_labels) > 1:
        return ResolutionResult(status="ambiguous", candidates=[node.label for node in exact_labels])
    ranked = sorted(((_score(reference, node.label), node) for node in graph.nodes), key=lambda item: (-item[0], item[1].id))
    if not ranked or ranked[0][0] < FUZZY_THRESHOLD:
        return ResolutionResult(status="not_found")
    close = [node.label for score, node in ranked if ranked[0][0] - score < AMBIGUITY_MARGIN and score >= FUZZY_THRESHOLD]
    if len(close) > 1:
        return ResolutionResult(status="ambiguous", candidates=close)
    return ResolutionResult(status="resolved", node_id=ranked[0][1].id)
