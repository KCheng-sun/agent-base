# worker 生产镜像：pnpm workspace 子树 → tsx 直跑入口
# 同镜像兼作一次性迁移服务（command 覆盖为 tsx src/migrate-cli.ts）与首启种子（tsx src/seed-cli.ts）
FROM node:22-alpine
RUN corepack enable
WORKDIR /repo
COPY pnpm-workspace.yaml package.json pnpm-lock.yaml ./
COPY packages/core/package.json packages/core/
COPY packages/db/package.json packages/db/
COPY apps/worker/package.json apps/worker/
RUN pnpm --filter @agent-base/worker... install --frozen-lockfile
COPY packages/core packages/core
COPY packages/db packages/db
COPY apps/worker apps/worker
CMD ["pnpm", "--filter", "@agent-base/worker", "exec", "tsx", "src/index.ts"]
