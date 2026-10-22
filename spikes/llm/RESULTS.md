# Ollama spike results (2026-10-22)

The script sends `qwen3.5:4b` to `POST http://localhost:11434/api/generate` with `stream:false`, a JSON Schema in `format`, `temperature: 0`, and `think:false`.

- Minimal schema probe: valid `{"ok":true}`.
- `بين activation و welcome message ضيف خطوة اسمها Create Customer Profile`: valid JSON and `insert_between`, but wrong `from`/`to` fields and a non-null clarification question.
- `بعد الـ verification ضيف Fraud Check`: valid JSON and `add_step`, but it anchored/reconnected the operation incorrectly.
- `لو الـ profile فشل رجعه للـ Account Activation`: valid JSON, but it interpreted the wrong profile-related nodes/edges.
- Timings for the full graph prompt: 16.7 s, 16.8 s, 18.2 s. Tiny warm probe: 1.6 s.

Conclusion: structured output capability PASS; semantic reliability PARTIAL and not ready for deterministic execution without validation/clarification.

