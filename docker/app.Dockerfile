# Shared application image:
#   app     -> api + ws + ingest (docker/app-entrypoint.mjs)
#   worker  -> pnpm --filter @kbqa/crawler start
#   mcp     -> pnpm --filter @kbqa/mcp start
#   parser  -> /opt/parser-venv/bin/uvicorn app:app (pdfplumber)
#
# The Vue build is copied into Backend/public so the app container also serves
# the SPA. Chromium and the Python PDF parser are baked in so parser/worker can
# run as separate containers from this one image.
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
COPY docker/app-entrypoint.mjs /app/docker/app-entrypoint.mjs
COPY Services/parser /app/Services/parser

RUN if [ -f /etc/apt/sources.list.d/debian.sources ]; then \
      sed -i 's|deb.debian.org|mirrors.aliyun.com|g' /etc/apt/sources.list.d/debian.sources; \
    fi \
    && apt-get update \
    && apt-get install -y --no-install-recommends python3 python3-venv \
    && python3 -m venv /opt/parser-venv \
    && /opt/parser-venv/bin/pip install --no-cache-dir \
       --index-url https://pypi.tuna.tsinghua.edu.cn/simple \
       -r /app/Services/parser/requirements.txt \
    && rm -rf /var/lib/apt/lists/*

EXPOSE 3000 3001 8001

CMD ["node", "docker/app-entrypoint.mjs"]
