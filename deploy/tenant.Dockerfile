# One of these runs per user: the Mark backend with that user's data volume at /data.
FROM docker.io/library/python:3.12-slim-bookworm
ENV PYTHONUNBUFFERED=1 PYTHONDONTWRITEBYTECODE=1 MARK_DATA_DIR=/data
WORKDIR /app
COPY backend/requirements.txt .
RUN pip install --no-cache-dir -r requirements.txt
COPY backend/ /app/
RUN rm -rf /app/tests /app/eval /app/.venv /app/data/local \
 && useradd --uid 10001 --create-home mark \
 && mkdir -p /data && chown mark:mark /data
USER mark
EXPOSE 8001
CMD ["uvicorn", "main:app", "--host", "0.0.0.0", "--port", "8001"]
