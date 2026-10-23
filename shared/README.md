# Shared schema boundary

Python/Pydantic is the canonical graph schema. Regenerate the checked-in JSON Schema and frontend TypeScript types with:

```bash
backend/.venv/bin/python shared/generate_schema.py
```

This writes `shared/graph.schema.json` and `frontend/src/graph/types.ts`. No global package installation is required.
