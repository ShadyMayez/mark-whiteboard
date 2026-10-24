# Friday wake-word asset

`porcupine_params.pv` is the standard English Porcupine parameter model from the official Picovoice Porcupine repository.

Before enabling Friday, train/download a custom **Friday** keyword for **Web (WASM)** in Picovoice Console and save it here as:

```text
friday.ppn
```

If the downloaded filename is different, either rename it or set `VITE_FRIDAY_KEYWORD_PATH` in `frontend/.env.local`.

The application intentionally does not include an AccessKey. Copy `frontend/.env.example` to `frontend/.env.local`, set `VITE_PICOVOICE_ACCESS_KEY`, and keep that local file uncommitted.

Review Picovoice account, licensing, and client-side key exposure before any public deployment.
