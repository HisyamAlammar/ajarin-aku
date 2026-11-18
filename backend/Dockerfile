# API image. On the VPS it is built by `docker compose up -d --build` (see docker-compose.yml).
FROM python:3.12-slim

ENV PYTHONDONTWRITEBYTECODE=1 PYTHONUNBUFFERED=1
WORKDIR /srv

COPY requirements.txt .
RUN pip install --no-cache-dir -r requirements.txt

COPY app ./app
RUN useradd --create-home --uid 10001 app
USER app

EXPOSE 8000
# --proxy-headers: trust X-Forwarded-For from Caddy, so rate limits see the visitor's IP.
# The API port is never published; only Caddy on the same Docker network can reach it.
CMD exec uvicorn app.main:app --host 0.0.0.0 --port ${PORT:-8000} --proxy-headers --forwarded-allow-ips '*'
