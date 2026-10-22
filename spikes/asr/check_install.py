import importlib.util, platform
print('python', platform.python_version())
try:
    from qwencleo_asr import QwenCleoASR
    print('qwencleo_import=PASS')
    print('model_load=NOT_RUN (would download HuggingFace weights; no user audio supplied)')
except Exception as exc:
    print('qwencleo_import=FAIL', type(exc).__name__, str(exc))
    print('isolated_environment_only=True')
