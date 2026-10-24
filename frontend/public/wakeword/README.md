# Local Friday wake word

Friday wake detection is fully local and requires no account or API key.

- `sherpa/preload.data` and `sherpa/preload.js.metadata` package the official `sherpa-onnx-kws-zipformer-zh-en-3M-2025-12-20` 3M model for WebAssembly.
- `friday.json` is the runtime keyword configuration.
- `keywords.txt` records the exact official sherpa-onnx keyword-file form.
- `vad/silero_vad_v5.onnx` and `vad/vad.worklet.bundle.min.js` provide local command endpointing through `@ricky0123/vad-web`.
- ONNX Runtime Web's module and WASM binary are bundled from the installed package by Vite, avoiding runtime CDN requests in development and production.

The Friday tokens were generated rather than hand-written:

```bash
sherpa-onnx-cli text2token \
  --tokens MODEL/tokens.txt \
  --tokens-type phone+ppinyin \
  --lexicon MODEL/en.phone \
  keywords_raw.txt keywords.txt
```

Input: `FRIDAY :1.0 #0.25 @FRIDAY`

Output: `F R AY1 D IY0 :1.0 #0.25 @FRIDAY`

All wake and VAD assets are served from this application. After the page assets are present, wake detection makes no cloud or third-party runtime requests.
