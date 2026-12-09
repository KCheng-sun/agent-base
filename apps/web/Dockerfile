# web 生产镜像：pnpm workspace 子树 → next build → next start
FROM node:22-alpine
RUN corepack enable
WORKDIR /repo
COPY pnpm-workspace.yaml package.json pnpm-lock.yaml ./
COPY packages/core/package.json packages/core/
COPY packages/db/package.json packages/db/
COPY apps/web/package.json apps/web/
RUN pnpm --filter @agent-base/web... install --frozen-lockfile
COPY packages/core packages/core
COPY packages/db packages/db
COPY apps/web apps/web
RUN pnpm --filter @agent-base/web build
ENV PORT=3000 NODE_ENV=production
EXPOSE 3000
CMD ["pnpm", "--filter", "@agent-base/web", "start"]
