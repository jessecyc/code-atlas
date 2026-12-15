# Production image for TaskBoard.
FROM node:22-bookworm-slim

WORKDIR /app
ENV NODE_ENV=production

# Install runtime dependencies first so this layer is cached between code changes.
# better-sqlite3 ships prebuilt binaries for linux x64/arm64 (glibc), so no compiler is needed.
# (No package-lock.json is committed in this snapshot; switch to `npm ci` once one exists.)
COPY package*.json ./
RUN npm install --omit=dev --no-audit --no-fund

COPY server ./server
COPY public ./public
COPY db ./db

# The SQLite file lives on a volume so data survives container restarts.
RUN mkdir -p /data && chown node:node /data
ENV PORT=3000 \
    DB_PATH=/data/taskboard.db
VOLUME ["/data"]

EXPOSE 3000
USER node
CMD ["node", "server/index.js"]
