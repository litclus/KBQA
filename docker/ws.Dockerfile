FROM node:22-bookworm-slim

ENV PNPM_HOME=/pnpm \
    PATH=/pnpm:$PATH

RUN corepack enable && corepack prepare pnpm@10.34.7 --activate

WORKDIR /app

COPY package.json pnpm-workspace.yaml tsconfig.base.json ./
COPY Crawler/ws/package.json Crawler/ws/package.json

RUN pnpm install --no-frozen-lockfile

COPY Crawler/ws Crawler/ws

WORKDIR /app/Crawler/ws

EXPOSE 3001

CMD ["pnpm", "start"]
