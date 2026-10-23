from fastapi import APIRouter
from pydantic import BaseModel

from services.command_parser import parse_command

router = APIRouter()


class ParseCommandRequest(BaseModel):
    transcript: str


@router.post("/commands/parse")
def parse_voice_command(request: ParseCommandRequest) -> dict[str, object]:
    result = parse_command(request.transcript)
    return {
        "raw_transcript": result.raw_transcript,
        "command": result.command,
        "start_found": result.start_found,
        "end_found": result.end_found,
        "clarification": result.clarification,
    }
