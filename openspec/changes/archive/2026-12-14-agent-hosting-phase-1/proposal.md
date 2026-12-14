# Proposal: agent-hosting-phase-1

## Why

团队要从零搭建一个「自主规划型智能体托管平台」：用户像在 Dify 里配置 Workflow 一样，选模型、写提示词、挂 tools 和 skills，发布即可用；平台承担运行时稳定性、过程监测，并方便接入 LLM-as-Judge 评测。核心承诺是**开发者定义能力边界，平台承担运行与观测责任**。

设计文档已批准：`docs/superpowers/specs/2026-12-08-agent-hosting-platform-design.md`。设计分三个阶段，本 change 只做**阶段 1（闭环）**：配置 → 运行 → trace 跑通，`docker compose up` 即可演示。评测 / 告警（阶段 2）与完整审批流（阶段 3）各自另起 change。

## What Changes

全部为新建，无存量系统，无 BREAKING。

- **项目骨架**：TypeScript pnpm monorepo——`apps/web`（Next.js 页面 + Route Handlers）、`apps/worker`（运行执行器）、`packages/core`（领域类型、循环、策略）、`packages/db`；Postgres 16 作为唯一持久层与队列，不引入 Redis。
- **登录与角色**：邮箱密码登录；`admin` / `member` 两种角色，只有用户管理与模型供应商配置限 admin。
- **模型供应商**：平台级配置（openai-compatible / anthropic / openai），base URL + 加密 API key + 模型列表（含上下文窗口）。
- **工具注册**：MCP server（HTTP/SSE 传输）与 HTTP 调用 + JSON Schema 参数两类；可标记 `sensitive`；凭证加密。
- **Skill 库**：markdown + 附件，平台级共享，挂载后注入系统提示。
- **Agent 配置与版本**：草稿 / 发布不可变版本 / 生产指针 / 一键回滚；版本快照包含工具定义与 skill 内容；每个 Agent 一个稳定 API key。
- **运行循环**：平台自研的 `模型 → 工具 → 结果 → 再想` 循环；运行策略（maxSteps、超时、perToolTimeout、重试、token 预算、fallbackModel）由平台强制；**每一步持久化**；模型重试 / 备选、工具错误回喂模型、连续工具失败终止、上下文按窗口截断。
- **人工介入暂停点**：`sensitive` 工具调用前进入 `waiting_approval`，worker 释放任务；提供最小批准 / 拒绝接口与运行详情页按钮，使运行不被卡死。审批收件箱、改参数、超时策略、通知留给阶段 3。
- **运行执行器**：独立 worker 进程，Postgres 队列，可配置并发，能重新领回 `waiting_approval` 的运行并从中断处继续。
- **调用入口**：外部 `POST /v1/agents/{id}/runs`（异步）+ `GET /v1/runs/{id}` + SSE 事件流（步骤事件 + 文本增量）；Playground 以草稿或任一版本对话调试，多轮会话。
- **运行记录与观测**：每步写 Postgres，经 OTel 导出到自托管 trace 后端（Arize Phoenix）；运行列表指标（成功率、平均步数、平均 token、p95 延迟）与运行详情时间线；只有 `mode = api` 计入指标。
- **自托管部署**：一份 Compose 起 postgres、phoenix、web、worker；首次启动种入一个内置示例 MCP server 与一个挂载它的示例 Agent。

## Capabilities

### New Capabilities

- `auth`：邮箱密码登录、会话、`admin` / `member` 角色与权限边界。
- `model-providers`：平台级模型供应商的配置、密钥加密、模型列表与上下文窗口。
- `tools`：工具注册（MCP HTTP/SSE、HTTP tool）、`sensitive` 标记、凭证加密、可用性校验。
- `skills`：skill 的创建 / 编辑 / 附件，供 Agent 挂载并注入系统提示。
- `agents`：Agent 配置的草稿、发布、不可变版本快照、生产指针与回滚、API key 签发。
- `agent-runtime`：运行循环、运行策略强制执行、逐步持久化、错误处理、上下文截断、Postgres 队列与 worker 并发、`mode` 标记。
- `run-approvals`：敏感工具调用前的暂停、最小批准 / 拒绝、拒绝后的运行终态。
- `run-tracing`：步骤记录、运行列表指标、运行详情时间线、OTLP trace 导出、`mode` 过滤。
- `run-invocation`：外部异步运行 API、SSE 事件流（步骤 + 文本增量）、Playground 对话与会话。
- `self-hosted-deployment`：Compose 一键起全、健康检查、首启种子数据（示例 MCP server + 示例 Agent）。

### Modified Capabilities

（无——全新项目，尚无既有 spec。）

## Impact

- **代码**：全新 monorepo；无存量调用方。
- **对外契约**：新增 `/v1/agents/{id}/runs`、`/v1/runs/{id}`、`/v1/runs/{id}/events`，以 Agent API key 鉴权；阶段 2、3 只会在其上追加。
- **依赖**：Next.js、Vercel AI SDK（模型层，含 OTel 遥测）、MCP TS SDK、Postgres 驱动 + ORM、Arize Phoenix（自托管，OTLP 接入）。不引入 Redis、消息队列、Kubernetes。
- **运行环境**：Docker Compose；目标为单组织、几十个 Agent、每日数百到数千次运行的单机部署。
- **后续 change 的接口预留**：阶段 1 不实现评测 / 告警 / 审批收件箱，但 `Run.mode`、步骤记录、暂停点与持久化是其地基，阶段 2、3 不应需要重写循环。
