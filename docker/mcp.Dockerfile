FROM node:22-bookworm-slim

ENV PNPM_HOME=/pnpm \
    PATH=/pnpm:$PATH

RUN corepack enable && corepack prepare pnpm@10.34.7 --activate

WORKDIR /app

COPY package.json pnpm-workspace.yaml tsconfig.base.json ./
COPY Crawler/mcp/package.json Crawler/mcp/package.json

RUN pnpm install --no-frozen-lockfile

COPY Crawler/mcp Crawler/mcp

WORKDIR /app/Crawler/mcp

EXPOSE 3002

CMD ["pnpm", "start"]
