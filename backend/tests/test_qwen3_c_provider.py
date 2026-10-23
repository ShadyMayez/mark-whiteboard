import importlib.util
import sys
from pathlib import Path


PROVIDER_PATH = Path(__file__).resolve().parents[2] / "asr/providers/qwen3_c.py"
spec = importlib.util.spec_from_file_location("qwen3_c_provider", PROVIDER_PATH)
module = importlib.util.module_from_spec(spec)
assert spec and spec.loader
sys.modules[spec.name] = module
spec.loader.exec_module(module)
Qwen3CProvider = module.Qwen3CProvider


def test_readiness_reports_missing_binary(tmp_path: Path) -> None:
    provider = Qwen3CProvider(tmp_path / "missing", tmp_path / "model")
    assert "binary is missing" in provider.readiness_error()


def test_transcribe_uses_argument_array(monkeypatch, tmp_path: Path) -> None:
    binary = tmp_path / "qwen_asr"
    binary.write_text("binary")
    binary.chmod(0o755)
    model = tmp_path / "model"
    model.mkdir()
    for name in ("config.json", "generation_config.json", "model.safetensors", "vocab.json", "merges.txt"):
        (model / name).write_text("fixture")
    wav = tmp_path / "clip.wav"
    wav.write_bytes(b"wav")
    captured = {}

    def fake_run(args, **kwargs):
        captured["args"] = args
        captured["kwargs"] = kwargs
        return type("Process", (), {"returncode": 0, "stdout": "بين activation و welcome ضيف profile\n", "stderr": ""})()

    monkeypatch.setattr(module.subprocess, "run", fake_run)
    result = Qwen3CProvider(binary, model).transcribe(wav)

    assert result.text == "بين activation و welcome ضيف profile"
    assert captured["args"] == [str(binary), "-d", str(model), "-i", str(wav), "-S", "10", "--silent"]
    assert captured["kwargs"]["check"] is False
    assert "shell" not in captured["kwargs"]
