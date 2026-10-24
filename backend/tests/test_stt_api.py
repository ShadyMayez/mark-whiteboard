from unittest.mock import MagicMock, patch
import urllib.error
import pytest
from fastapi.testclient import TestClient

from main import app

client = TestClient(app)


def test_stt_token_success():
    with patch("api.stt.ELEVENLABS_API_KEY", "mock_key"):
        with patch("urllib.request.urlopen") as mock_urlopen:
            mock_resp = MagicMock()
            mock_resp.read.return_value = b'{"token": "test_sutkn_123456"}'
            mock_urlopen.return_value.__enter__.return_value = mock_resp

            resp = client.post("/api/stt/token")
            assert resp.status_code == 200
            data = resp.json()
            assert data["token"] == "test_sutkn_123456"
            assert data["expires_in_seconds"] == 900


def test_stt_token_missing_key():
    with patch("api.stt.ELEVENLABS_API_KEY", ""):
        resp = client.post("/api/stt/token")
        assert resp.status_code == 503
        assert "not configured" in resp.json()["detail"]


def test_stt_token_upstream_401():
    with patch("api.stt.ELEVENLABS_API_KEY", "bad_key"):
        with patch("urllib.request.urlopen") as mock_urlopen:
            mock_urlopen.side_effect = urllib.error.HTTPError(
                url="https://api.elevenlabs.io",
                code=401,
                msg="Unauthorized",
                hdrs={},
                fp=None,
            )
            resp = client.post("/api/stt/token")
            assert resp.status_code == 401
            assert "Invalid ElevenLabs API key" in resp.json()["detail"]


def test_stt_token_upstream_429():
    with patch("api.stt.ELEVENLABS_API_KEY", "rate_limited_key"):
        with patch("urllib.request.urlopen") as mock_urlopen:
            mock_urlopen.side_effect = urllib.error.HTTPError(
                url="https://api.elevenlabs.io",
                code=429,
                msg="Too Many Requests",
                hdrs={},
                fp=None,
            )
            resp = client.post("/api/stt/token")
            assert resp.status_code == 429
            assert "rate limit or quota" in resp.json()["detail"]
