FROM node:22-bookworm-slim AS build

ENV PNPM_HOME=/pnpm \
    PATH=/pnpm:$PATH

RUN corepack enable && corepack prepare pnpm@10.34.7 --activate

WORKDIR /app

COPY package.json pnpm-workspace.yaml tsconfig.base.json ./
COPY Shared/package.json Shared/package.json
COPY Backend/package.json Backend/package.json

RUN pnpm install --no-frozen-lockfile

COPY Shared Shared
COPY Backend Backend

RUN pnpm --filter @kbqa/backend build

FROM node:22-bookworm-slim AS runtime

ENV NODE_ENV=production \
    NITRO_HOST=0.0.0.0 \
    NITRO_PORT=3000

WORKDIR /app

COPY --from=build /app/Backend/.output ./.output

EXPOSE 3000

CMD ["node", ".output/server/index.mjs"]
