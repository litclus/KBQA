# Node + Chromium base for the crawler, MCP and WS gateway.
#
# We deliberately do NOT use mcr.microsoft.com/playwright here: that registry is
# often unreachable from mainland China. Node comes from Docker Hub and the
# Chromium build is downloaded through npmmirror.
ARG NODE_VERSION=22-bookworm-slim
FROM node:${NODE_VERSION}

USER root

ARG PLAYWRIGHT_VERSION=1.52.0
ARG PLAYWRIGHT_DOWNLOAD_HOST=https://npmmirror.com/mirrors/playwright

ENV PNPM_HOME=/pnpm \
    PATH=/pnpm:$PATH \
    PLAYWRIGHT_BROWSERS_PATH=/ms-playwright \
    NPM_CONFIG_REGISTRY=https://registry.npmmirror.com \
    NODE_ENV=development

RUN corepack enable \
    && corepack prepare pnpm@10.34.7 --activate \
    && node -v \
    && pnpm -v

RUN apt-get update \
    && apt-get install -y --no-install-recommends ca-certificates curl \
    && rm -rf /var/lib/apt/lists/*

RUN PLAYWRIGHT_DOWNLOAD_HOST=${PLAYWRIGHT_DOWNLOAD_HOST} \
    npx --yes playwright@${PLAYWRIGHT_VERSION} install --with-deps chromium \
    && rm -rf /var/lib/apt/lists/* /root/.npm/_cacache

WORKDIR /app

LABEL org.opencontainers.image.title="kbqa-node-playwright" \
      org.opencontainers.image.description="Node 22 + pnpm + Playwright Chromium for KBQA"

CMD ["node", "-e", "console.log('kbqa node-playwright base ready')"]
