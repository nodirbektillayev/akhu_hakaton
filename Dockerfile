# syntax=docker/dockerfile:1
# Bilim: one image = API + Socket.IO + built SPA, served by Node on :4000.
#   docker build -t bilim .
#   docker run -p 4000:4000 -v bilim-data:/app/data --env-file backend/.env bilim

# ---- 1. Frontend build -------------------------------------------------------
FROM node:24-slim AS frontend
WORKDIR /app/frontend
COPY frontend/package.json frontend/package-lock.json ./
RUN npm ci --no-audit --no-fund
COPY frontend/ ./
RUN npm run build

# ---- 2. Backend production dependencies --------------------------------------
FROM node:24-slim AS backend-deps
WORKDIR /app/backend
COPY backend/package.json backend/package-lock.json ./
RUN npm ci --omit=dev --no-audit --no-fund && npm cache clean --force

# ---- 3. Runtime ---------------------------------------------------------------
FROM node:24-slim AS runtime
ENV NODE_ENV=production \
    PORT=4000 \
    DB_PATH=/app/data/app.db \
    SERVE_STATIC=1 \
    STATIC_DIR=/app/frontend/dist \
    LOG_FORMAT=json
WORKDIR /app/backend
# Code stays root-owned (read-only for the app user); only /app/data is writable.
COPY --from=backend-deps /app/backend/node_modules ./node_modules
COPY backend/package.json ./
COPY backend/src ./src
COPY backend/scripts ./scripts
COPY --from=frontend /app/frontend/dist /app/frontend/dist
RUN mkdir -p /app/data && chown node:node /app/data
USER node
VOLUME ["/app/data"]
EXPOSE 4000
HEALTHCHECK --interval=30s --timeout=5s --start-period=20s --retries=3 \
  CMD ["node", "-e", "fetch('http://127.0.0.1:'+(process.env.PORT||4000)+'/api/health/ready').then(r=>process.exit(r.ok?0:1),()=>process.exit(1))"]
STOPSIGNAL SIGTERM
# Node runs as PID 1 and handles SIGTERM itself (graceful shutdown, see docs/OPERATIONS.md).
CMD ["node", "src/server.ts"]
