"""Deterministic extraction of Friday voice commands from ASR transcripts."""

from dataclasses import dataclass
import re
import unicodedata
from difflib import SequenceMatcher


START_MARKERS = ("friday", "fridy", "فرايدي", "فرايداي", "فرايدى")
END_MARKERS = ("end", "إند", "اند", "انتهى", "انتهي", "finish", "stop")
_TOKEN_RE = re.compile(r"[^\w\u0600-\u06ff]+", re.UNICODE)


def normalize_transcript(text: str) -> str:
    text = unicodedata.normalize("NFKC", text).lower()
    text = "".join(char for char in unicodedata.normalize("NFKD", text) if unicodedata.category(char) != "Mn" and char != "ـ")
    return _TOKEN_RE.sub(" ", text).strip()


def _tokens(text: str) -> list[str]:
    return normalize_transcript(text).split()


def _is_start_marker(token: str) -> bool:
    return any(token == marker or SequenceMatcher(None, token, marker).ratio() >= 0.74 for marker in START_MARKERS)


def _is_end_marker(token: str) -> bool:
    return token in END_MARKERS


@dataclass(frozen=True)
class ParsedCommand:
    raw_transcript: str
    command: str
    start_found: bool
    end_found: bool
    clarification: str | None = None


def parse_command(transcript: str) -> ParsedCommand:
    """Extract the spoken command without fuzzy-editing its contents.

    Start markers may be fuzzy matched because ASR commonly misspells Friday.
    End markers are exact and only recognized in the final five normalized
    tokens, preventing a natural mid-command ``End`` from truncating speech.
    """

    raw = transcript.strip()
    normalized_words = _tokens(raw)
    start_index = next((index for index, token in enumerate(normalized_words) if _is_start_marker(token)), None)
    start_found = start_index is not None
    content_start = (start_index + 1) if start_index is not None else 0
    end_index = next((index for index in range(len(normalized_words) - 1, max(-1, len(normalized_words) - 4), -1) if _is_end_marker(normalized_words[index])), None)
    end_found = end_index is not None and end_index >= content_start
    if end_found and end_index and _is_start_marker(normalized_words[end_index - 1]):
        end_index -= 1

    # Reconstruct from normalized tokens so punctuation and filler around
    # markers cannot leak into the planner, while preserving Arabic/English.
    command = " ".join(normalized_words[content_start:end_index if end_found else None]).strip()
    return ParsedCommand(raw_transcript=raw, command=command, start_found=start_found, end_found=end_found, clarification="I didn't catch a command." if not command else None)
