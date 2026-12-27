# CPU only, non-root. Build from the project root:  docker build -f deploy/Dockerfile .
FROM node:24-slim AS web
WORKDIR /web
COPY web/package.json web/package-lock.json ./
RUN npm ci
COPY web/ ./
RUN npm run build

FROM python:3.12-slim AS deps
COPY --from=ghcr.io/astral-sh/uv:0.11.15 /uv /usr/local/bin/uv
WORKDIR /app
COPY pyproject.toml uv.lock ./
RUN uv sync --frozen --no-dev --no-install-project

FROM python:3.12-slim
RUN apt-get update && apt-get install -y --no-install-recommends libgomp1 \
    && rm -rf /var/lib/apt/lists/* && useradd --uid 10001 --create-home app
WORKDIR /app
COPY --from=deps /app/.venv .venv
COPY src/ src/
COPY configs/ configs/
COPY reports/ reports/
COPY --from=web /web/dist web/dist
RUN mkdir -p /data /app/live && chown -R app /data /app/live /app/reports
USER app
ENV PYTHONPATH=/app/src GRIDTRADER_DATA=/data PATH=/app/.venv/bin:$PATH
EXPOSE 8102
CMD ["uvicorn", "gridtrader.api.main:app", "--host", "0.0.0.0", "--port", "8102"]
