from pathlib import Path

import api.transcribe as transcribe_api
from fastapi.testclient import TestClient
from main import app
from services.asr_client import ASRResult, ASRUnavailable


def test_empty_audio_rejected() -> None:
    response = TestClient(app).post("/api/transcribe", files={"audio": ("empty.webm", b"", "audio/webm")})
    assert response.status_code == 400


def test_transcribe_with_mocked_asr(monkeypatch, tmp_path: Path) -> None:
    wav = tmp_path / "audio.wav"
    wav.write_bytes(b"wav")

    def fake_convert(data: bytes, suffix: str):
        class Directory:
            def cleanup(self): pass
        return str(wav), Directory()

    monkeypatch.setattr(transcribe_api, "convert_upload", fake_convert)
    monkeypatch.setattr(transcribe_api.asr_client, "transcribe", lambda *_args, **_kwargs: ASRResult("بعد activation ضيف Fraud Check", "fake", 2))
    response = TestClient(app).post("/api/transcribe", files={"audio": ("clip.webm", b"audio", "audio/webm")})
    assert response.status_code == 200
    assert response.json()["text"] == "بعد activation ضيف Fraud Check"


def test_asr_unavailable_is_safe(monkeypatch, tmp_path: Path) -> None:
    monkeypatch.setattr(transcribe_api, "convert_upload", lambda *_: (str(tmp_path / "audio.wav"), type("D", (), {"cleanup": lambda self: None})()))
    monkeypatch.setattr(transcribe_api.asr_client, "transcribe", lambda *_args, **_kwargs: (_ for _ in ()).throw(ASRUnavailable("offline")))
    response = TestClient(app).post("/api/transcribe", files={"audio": ("clip.webm", b"audio", "audio/webm")})
    assert response.status_code == 503


def test_continuous_mode_allows_empty_transcript(monkeypatch, tmp_path: Path) -> None:
    monkeypatch.setattr(transcribe_api, "convert_upload", lambda *_: (str(tmp_path / "audio.wav"), type("D", (), {"cleanup": lambda self: None})()))
    monkeypatch.setattr(transcribe_api.asr_client, "transcribe", lambda *_args, **kwargs: ASRResult("" if kwargs["allow_empty"] else "unexpected", "fake", 1))
    response = TestClient(app).post("/api/transcribe?allow_empty=true", files={"audio": ("silence.webm", b"audio", "audio/webm")})
    assert response.status_code == 200
    assert response.json()["text"] == ""
