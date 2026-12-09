# web 生产镜像：pnpm workspace 子树 → next build → next start
FROM node:22-alpine
RUN corepack enable
WORKDIR /repo
COPY pnpm-workspace.yaml package.json pnpm-lock.yaml tsconfig.base.json ./
COPY packages/core/package.json packages/core/
COPY packages/db/package.json packages/db/
COPY apps/web/package.json apps/web/
COPY packages/stub-model/package.json packages/stub-model/
COPY apps/example-mcp/package.json apps/example-mcp/
RUN pnpm --filter @agent-base/web... install --frozen-lockfile
COPY packages/core packages/core
COPY packages/db packages/db
COPY packages/stub-model packages/stub-model
COPY apps/example-mcp apps/example-mcp
COPY apps/web apps/web
# build 阶段只加载模块不连库：占位 env 让模块级校验通过
RUN DATABASE_URL=postgres://build:build@localhost/build MASTER_KEY=dGhpcy1pcy1hLTMyLWJ5dGUta2V5LWZvci10ZXN0cyE= pnpm --filter @agent-base/web build
ENV PORT=3000 NODE_ENV=production
EXPOSE 3000
CMD ["pnpm", "--filter", "@agent-base/web", "start"]
