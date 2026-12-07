# Crawler worker image: Playwright + Chromium.
ARG NODE_BASE=kbqa/node-playwright:local
FROM ${NODE_BASE}

ENV PNPM_HOME=/pnpm \
    PATH=/pnpm:$PATH \
    PLAYWRIGHT_SKIP_BROWSER_DOWNLOAD=1 \
    NPM_CONFIG_REGISTRY=https://registry.npmmirror.com \
    NODE_ENV=production

WORKDIR /app

COPY package.json pnpm-workspace.yaml tsconfig.base.json .npmrc ./
COPY Shared/package.json Shared/package.json
COPY Crawler/worker/package.json Crawler/worker/package.json

RUN pnpm install --no-frozen-lockfile

COPY Shared Shared
COPY Crawler/worker Crawler/worker

WORKDIR /app/Crawler/worker

CMD ["pnpm", "start"]
