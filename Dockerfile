FROM node:22-bookworm-slim AS base
WORKDIR /app
RUN corepack enable && corepack prepare pnpm@10.33.0 --activate

FROM base AS builder
RUN apt-get update && apt-get install -y python3 make g++ && rm -rf /var/lib/apt/lists/*
COPY package.json pnpm-workspace.yaml pnpm-lock.yaml ./
COPY portal/package.json portal/
COPY server/package.json server/
RUN pnpm install --frozen-lockfile
COPY tsconfig.json ./
COPY portal portal
COPY server server
COPY scripts scripts
COPY integrations/semantica/fixtures integrations/semantica/fixtures
RUN pnpm build

FROM base AS runner
ENV NODE_ENV=production PORT=15052 HOST=0.0.0.0 ONTOLOGY_DATA_ROOT=/app
COPY --from=builder /app /app
EXPOSE 15052
CMD ["pnpm", "start"]
