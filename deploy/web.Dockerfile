# Web image: builds the React app (served under /app/), adds the static landing page (served at /), and runs Caddy,
# which also proxies /api to the API.
# Caddyfile = direct HTTPS on the VPS; Caddyfile.tunnel = behind Cloudflare Tunnel; Caddyfile.nginx = behind an existing Nginx. Build context is the repository root.
FROM node:22-alpine AS build
WORKDIR /web
COPY frontend/package.json frontend/package-lock.json ./
RUN npm ci --no-audit --no-fund
COPY frontend/ ./
RUN npm run build

FROM caddy:2-alpine
COPY deploy/Caddyfile deploy/Caddyfile.tunnel deploy/Caddyfile.nginx deploy/app.caddy /etc/caddy/
COPY --from=build /web/dist /srv/app
COPY landing/ /srv/landing/
