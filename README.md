# Agent Base

自主规划型智能体托管平台：像配 Workflow 一样低代码配置智能体（选模型、写提示词、挂 tools / skills），平台承担运行时稳定性、过程监测与评测接入。开源、可自托管、不绑定单一 Agent 框架。

设计文档：`docs/superpowers/specs/2026-12-08-agent-hosting-platform-design.md`

## 技术选型

| 领域 | 选择 | 一句话理由 |
|---|---|---|
| 语言 / 结构 | TypeScript，pnpm workspace monorepo | 运行时与页面同一种语言，类型共享 |
| 模型层 | Vercel AI SDK | 它是模型 SDK 不是编排框架；多厂商、流式、tool calling、OTel 遥测现成 |
| ORM | Drizzle ORM + drizzle-kit | SQL 优先、生成纯 SQL 迁移文件，便于自写带咨询锁的迁移执行器 |
| 校验 | zod | 标准选择，schema 可在前后端共用 |
| UI | shadcn/ui（radix-nova）on Tailwind v4 | 可访问的 Radix 组件、源码拷入可改、Next.js App Router 的事实标准 |
| 密码哈希 | @node-rs/argon2（argon2id） | 维护活跃、含 win32 预编译二进制 |
| 会话 | 不引库，基于 `auth_sessions` 表自实现 cookie 会话 | 表已在 schema 内，约 40 行代码，少一个依赖 |
| 数据库 / 队列 | PostgreSQL 16 | 唯一持久层，队列用 `FOR UPDATE SKIP LOCKED`，不引入 Redis |
| 观测 | Langfuse（自托管，OTLP 接入） | 只做 trace 存储与展示；打分逻辑在平台内 |

## 本地开发

```bash
docker compose up -d postgres     # Postgres 16 + 测试库
pnpm install
pnpm -r typecheck && pnpm -r test
```

（更多启动步骤随实现补充。）
