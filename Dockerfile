# syntax=docker/dockerfile:1
FROM oven/bun:1.4.5-slim AS base

FROM base AS build
WORKDIR /usr/src/app

# Build toolchain for the remaining native dependencies: ssh2's optional crypto
# binding and cpu-features. node-pty and bcrypt are gone - replaced by
# Bun.Terminal and Bun.password.
#
# Node is required here even though nothing runs on it: node-gyp is a Node
# program and the oven/bun image ships no node binary. Build stage only; it
# never reaches the runtime image.
RUN apt-get update && apt-get install -y python3 make g++ git pkg-config libsecret-1-dev curl ca-certificates \
 && curl -fsSL https://deb.nodesource.com/setup_24.x | bash - \
 && apt-get install -y nodejs \
 && npm install -g node-gyp \
 && rm -rf /var/lib/apt/lists/*

COPY . .
RUN --mount=type=cache,id=bun,target=/root/.bun/install/cache bun install --frozen-lockfile

ENV NODE_ENV=production
RUN bun run --filter dokploy build

FROM base AS dokploy
# The bundles are self-contained (see apps/dokploy/scripts/build-server.ts), so
# no node_modules is shipped. The workdir keeps its old path, and /app stays a
# symlink to it, so paths that existing installs rely on keep working.
WORKDIR /usr/src/app/apps/dokploy
ENV NODE_ENV=production

RUN apt-get update && apt-get install -y tini curl unzip zip apache2-utils iproute2 rsync git git-lfs \
 && git lfs install && rm -rf /var/lib/apt/lists/*

# dist holds the Vite client assets and the SSR bundle, dist-server the API
# server and the CLI entrypoints that load it.
COPY --from=build /usr/src/app/apps/dokploy/dist ./dist
COPY --from=build /usr/src/app/apps/dokploy/dist-server ./dist-server
COPY --from=build /usr/src/app/apps/dokploy/drizzle ./drizzle
COPY --from=build /usr/src/app/apps/dokploy/package.json ./package.json
COPY apps/dokploy/.env.production.example ./.env
RUN ln -s /usr/src/app/apps/dokploy /app

# Install docker
RUN curl -fsSL https://get.docker.com -o get-docker.sh && sh get-docker.sh --version 28.5.2 && rm get-docker.sh && curl https://rclone.org/install.sh | bash

# Install Nixpacks
ARG NIXPACKS_VERSION=1.41.0
RUN curl -sSL https://nixpacks.com/install.sh -o install.sh \
    && chmod +x install.sh \
    && ./install.sh

ARG RAILPACK_VERSION=0.15.4
RUN curl -sSL https://railpack.com/install.sh | bash

COPY --from=buildpacksio/pack:0.40.11 /usr/local/bin/pack /usr/local/bin/pack

EXPOSE 3000

HEALTHCHECK --interval=30s --timeout=5s --start-period=60s --retries=5 \
  CMD curl -fs http://localhost:3000/api/trpc/settings.health || exit 1

# tini reaps HEALTHCHECK child processes that the server (as PID 1) leaves defunct.
ENTRYPOINT ["/usr/bin/tini", "--"]

CMD ["sh", "-c", "bun dist-server/wait-for-postgres.mjs && bun dist-server/migration.mjs && exec bun dist-server/server.mjs"]
