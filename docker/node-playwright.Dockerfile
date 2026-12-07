# Shared Node + Chromium base for the crawler, MCP and WS gateway.
# Pin the Playwright version to the npm dependency used by Crawler/worker.
ARG PLAYWRIGHT_VERSION=1.52.0

FROM mcr.microsoft.com/playwright:v${PLAYWRIGHT_VERSION}-noble

USER root

ENV PNPM_HOME=/pnpm \
    PATH=/pnpm:$PATH \
    PLAYWRIGHT_BROWSERS_PATH=/ms-playwright \
    NODE_ENV=development

RUN corepack enable \
    && corepack prepare pnpm@10.34.7 --activate \
    && node -v \
    && pnpm -v

WORKDIR /app

LABEL org.opencontainers.image.title="kbqa-node-playwright" \
      org.opencontainers.image.description="Node 22 + pnpm + Playwright Chromium for KBQA"

CMD ["node", "-e", "console.log('kbqa node-playwright base ready')"]
