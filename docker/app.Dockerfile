# Single application image:
#   api     -> node Backend/.output/server/index.mjs
#   ws      -> pnpm --filter @kbqa/ws start
#   mcp     -> pnpm --filter @kbqa/mcp start
#   worker  -> pnpm --filter @kbqa/crawler start
#
# The Vue build is copied into Backend/public so the API container also serves
# the SPA. Chromium is present because the worker shares this image.
ARG NODE_BASE=kbqa/node-playwright:local

FROM ${NODE_BASE} AS build

ENV PNPM_HOME=/pnpm \
    PATH=/pnpm:$PATH \
    NPM_CONFIG_REGISTRY=https://registry.npmmirror.com

WORKDIR /app

COPY package.json pnpm-workspace.yaml tsconfig.base.json .npmrc ./
COPY Shared/package.json Shared/package.json
COPY Backend/package.json Backend/package.json
COPY Frontend/web/package.json Frontend/web/package.json
COPY Crawler/worker/package.json Crawler/worker/package.json
COPY Crawler/ws/package.json Crawler/ws/package.json
COPY Crawler/mcp/package.json Crawler/mcp/package.json

RUN pnpm install --no-frozen-lockfile

COPY Shared Shared
COPY Backend Backend
COPY Frontend/web Frontend/web
COPY Crawler Crawler

RUN pnpm --filter @kbqa/web build \
    && mkdir -p Backend/public \
    && cp -r Frontend/web/dist/. Backend/public/ \
    && pnpm --filter @kbqa/backend build

FROM ${NODE_BASE} AS runtime

ENV NODE_ENV=production \
    NITRO_HOST=0.0.0.0 \
    NITRO_PORT=3000 \
    PLAYWRIGHT_SKIP_BROWSER_DOWNLOAD=1 \
    NPM_CONFIG_REGISTRY=https://registry.npmmirror.com

WORKDIR /app

COPY --from=build /app /app

EXPOSE 3000 3001 3002

CMD ["node", "Backend/.output/server/index.mjs"]
