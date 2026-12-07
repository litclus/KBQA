# API + WS + ingest image. It does NOT contain Chromium or the Python parser:
# those live in kbqa/worker and kbqa/parser images.
FROM node:22-bookworm-slim AS build

ENV PNPM_HOME=/pnpm \
    PATH=/pnpm:$PATH \
    NPM_CONFIG_REGISTRY=https://registry.npmmirror.com

RUN corepack enable && corepack prepare pnpm@10.34.7 --activate

WORKDIR /app

COPY package.json pnpm-workspace.yaml tsconfig.base.json .npmrc ./
COPY Shared/package.json Shared/package.json
COPY Backend/package.json Backend/package.json
COPY Frontend/chat/package.json Frontend/chat/package.json
COPY Frontend/admin/package.json Frontend/admin/package.json
COPY Crawler/worker/package.json Crawler/worker/package.json
COPY Crawler/ws/package.json Crawler/ws/package.json
COPY Crawler/mcp/package.json Crawler/mcp/package.json

RUN PLAYWRIGHT_SKIP_BROWSER_DOWNLOAD=1 pnpm install --no-frozen-lockfile

COPY Shared Shared
COPY Backend Backend
COPY Frontend/chat Frontend/chat
COPY Frontend/admin Frontend/admin
COPY Crawler Crawler

RUN pnpm --filter @kbqa/chat build \
    && pnpm --filter @kbqa/admin build \
    && mkdir -p Backend/public/admin \
    && cp -r Frontend/chat/dist/. Backend/public/ \
    && cp -r Frontend/admin/dist/. Backend/public/admin/ \
    && pnpm --filter @kbqa/backend build

FROM node:22-bookworm-slim AS runtime

ENV NODE_ENV=production \
    NITRO_HOST=0.0.0.0 \
    NITRO_PORT=3000 \
    WS_PORT=3001 \
    PLAYWRIGHT_SKIP_BROWSER_DOWNLOAD=1 \
    NPM_CONFIG_REGISTRY=https://registry.npmmirror.com

RUN corepack enable && corepack prepare pnpm@10.34.7 --activate

WORKDIR /app

COPY --from=build /app /app
COPY docker/app-entrypoint.mjs /app/docker/app-entrypoint.mjs

CMD ["node", "docker/app-entrypoint.mjs"]
