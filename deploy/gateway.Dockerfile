# Builds the frontend, then serves it with the login / per-user container gateway.
FROM docker.io/library/node:24-bookworm-slim AS web
WORKDIR /web
COPY frontend/package.json frontend/package-lock.json ./
RUN npm ci --no-audit --no-fund
COPY frontend/ ./
RUN npm run build

FROM docker.io/library/python:3.12-slim-bookworm
ENV PYTHONUNBUFFERED=1 PYTHONDONTWRITEBYTECODE=1 STATIC_DIR=/app/static
WORKDIR /app
COPY deploy/gateway/requirements.txt .
RUN pip install --no-cache-dir -r requirements.txt
COPY deploy/gateway/app.py .
COPY --from=web /web/dist /app/static
EXPOSE 8790
CMD ["uvicorn", "app:app", "--host", "0.0.0.0", "--port", "8790", "--proxy-headers", "--forwarded-allow-ips", "*"]
