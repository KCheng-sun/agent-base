# example-mcp 示例服务镜像：pnpm workspace 子树（需要 MCP SDK 依赖）
FROM node:22-alpine
RUN corepack enable
WORKDIR /repo
COPY pnpm-workspace.yaml package.json pnpm-lock.yaml ./
COPY apps/example-mcp/package.json apps/example-mcp/
RUN pnpm --filter @agent-base/example-mcp install --frozen-lockfile
COPY apps/example-mcp apps/example-mcp
ENV PORT=8080
EXPOSE 8080
WORKDIR /repo/apps/example-mcp
CMD ["node", "--experimental-strip-types", "src/main.ts"]
