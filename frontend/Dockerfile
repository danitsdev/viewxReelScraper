# syntax=docker/dockerfile:1.7
FROM node:20-bookworm-slim AS base

WORKDIR /app

ENV PNPM_HOME=/pnpm
ENV PATH=$PNPM_HOME:$PATH

RUN corepack enable

COPY package.json pnpm-lock.yaml ./
RUN --mount=type=cache,id=pnpm-frontend-store,target=/pnpm/store pnpm fetch --frozen-lockfile

FROM base AS builder

RUN --mount=type=cache,id=pnpm-frontend-store,target=/pnpm/store pnpm install --offline --frozen-lockfile

COPY . .

RUN pnpm run build

FROM nginx:1.29-alpine

COPY nginx.conf /etc/nginx/conf.d/default.conf
COPY --from=builder /app/dist /usr/share/nginx/html

EXPOSE 80

CMD ["nginx", "-g", "daemon off;"]
