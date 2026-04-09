# syntax=docker/dockerfile:1.7
FROM node:20-bookworm-slim AS base

WORKDIR /app

ENV PNPM_HOME=/pnpm
ENV PATH=$PNPM_HOME:$PATH
ENV PLAYWRIGHT_SKIP_BROWSER_DOWNLOAD=1

RUN corepack enable

COPY package.json pnpm-lock.yaml ./
RUN --mount=type=cache,id=pnpm-backend-store,target=/pnpm/store pnpm fetch --frozen-lockfile

FROM base AS builder

RUN --mount=type=cache,id=pnpm-backend-store,target=/pnpm/store pnpm install --offline --frozen-lockfile

COPY tsconfig.json ./
COPY tsconfig.build.json ./
COPY src ./src

RUN pnpm run build

FROM mcr.microsoft.com/playwright:v1.43.0-jammy AS runtime

WORKDIR /app

ENV NODE_ENV=production
ENV PNPM_HOME=/pnpm
ENV PATH=$PNPM_HOME:$PATH
ENV PLAYWRIGHT_SKIP_BROWSER_DOWNLOAD=1

RUN corepack enable

COPY package.json pnpm-lock.yaml ./
RUN --mount=type=cache,id=pnpm-backend-store,target=/pnpm/store pnpm fetch --prod --frozen-lockfile \
  && pnpm install --prod --offline --frozen-lockfile

COPY --from=builder /app/dist ./dist

EXPOSE 3333

CMD ["pnpm", "start:prod"]
