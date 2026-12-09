# Design: agent-hosting-phase-1

## Context

全新仓库，无存量代码。动机与范围见 `proposal.md`；已批准的总体设计见 `docs/superpowers/specs/2026-12-08-agent-hosting-platform-design.md`（下称「总设计」），本文件只写总设计 §5 没有定到的实现级决定。

已定且不再讨论的约束：TypeScript pnpm monorepo；`apps/web`（Next.js 页面 + Route Handlers）、`apps/worker`、`packages/core`、`packages/db`；模型层 Vercel AI SDK；Postgres 16 是唯一持久层与队列；自托管 trace 后端（Arize Phoenix）只做 trace 存储与展示；无 Redis。目标环境单机 Compose，几十个智能体、每日数百到数千次运行。

## Goals / Non-Goals

**Goals:**

- 循环的每一步都能从持久化状态恢复，worker 崩溃不丢运行、不重复已完成步骤。
- 阶段 2（评测 / 告警）与阶段 3（完整审批流）能在不改循环结构的前提下叠加。
- 模型 SDK 的 API 变化被隔离在一个薄边界内。
- 单测不依赖网络：循环、策略、审批恢复全部用脚本化的假模型与假工具覆盖。

**Non-Goals:**

- 恰好一次（exactly-once）的外部工具调用——做不到，见 Risks。
- 多机部署、横向扩展 web、平台自身的 Prometheus 指标。
- OpenAI 兼容接口、定时触发、嵌入式聊天挂件。

## Decisions

### D1. 队列 = `runs` 表 + `FOR UPDATE SKIP LOCKED`，不用 Redis / pg-boss

worker 每秒轮询一次 `status = queued` 的运行，用 `FOR UPDATE SKIP LOCKED` 领取并写入 `worker_id` 与随机 `claim_token`；之后每次持久化都带 `claim_token` 做条件更新，更新 0 行即表示运行已被别人接管，当前 worker 立即放弃。

- 备选：pg-boss / BullMQ——多一个 Redis，与总设计冲突。
- 备选：`LISTEN/NOTIFY` 唤醒——延迟更低但多一条路径；第一版只轮询，延迟 ≤1s 可接受，后续需要再加。

**陈旧运行回收：** worker 每 5s 更新所持运行的 `heartbeat_at`；任一 worker 每 30s 把 `heartbeat_at` 超过 60s 的 `running` 运行重置为 `queued`（清空 `claim_token`）。配合 `claim_token` 条件更新，即使原 worker 仍在跑，它的下一次持久化会失败并自行退出。

### D2. 运行状态模型：`runs` 行 + `run_steps` 表，恢复靠重建而非事件回放

`runs` 存：`status`、`mode`、`session_id`、`agent_version_id`（playground 草稿运行存即时快照）、`policy`（从版本复制）、`messages` JSONB（完整对话历史）、`pending_approval` JSONB（待批准工具名与参数、所在步骤序号）、`worker_id`、`claim_token`、`heartbeat_at`、`execution_ms`（不含等待审批）、`token_usage`、`failure_reason`、`version`。

`run_steps` 存：`run_id`、`seq`、`type`、`started_at`、`duration_ms`、`input`、`output`、`error`、`tokens`、`model`。

恢复规则：worker 领取运行后从 `messages` 重建上下文；若最后一步是 `tool_call` 而没有对应 `tool_result`，说明工具执行途中崩溃，重新执行该调用（at-least-once）。已完成的步骤绝不重做。

- 备选：事件溯源（只存步骤、回放得状态）——步骤含大体积输出，回放成本高且没有审计之外的好处。

### D3. 审批 = 状态切换 + 待办项，不占 worker

循环遇到 sensitive 工具时：写入 `pending_approval` 与 `tool_call` 步骤（标记待批准），`status = waiting_approval`，释放 worker。批准接口原子地把 `status` 改回 `queued` 并保留 `pending_approval`；worker 重新领取后先执行待批准的那一次调用（消费掉 `pending_approval`），再继续循环。拒绝接口把 `status` 改为 `failed`、`failure_reason = approval_rejected`。

- 因为审批项只会被消费一次，sensitive 工具在崩溃恢复时也不会重复执行；非 sensitive 工具的重复风险见 Risks。
- `execution_ms` 在进入 / 离开 `waiting_approval` 时扣减等待时间，满足「超时不含等待」。

### D4. 跨进程 SSE：worker 暴露内部流，web 代理

文本增量不落库（避免每个 token 写一次 Postgres）。worker 提供仅内网可达的 `GET /internal/runs/:id/stream`（共享内部 token），把内存中的事件（状态、步骤、增量）推成 SSE；web 的公开 SSE 接口按 `runs.worker_id` 代理到对应 worker。运行已结束或处于 `waiting_approval` 时，web 直接从 `run_steps` 拼出回放事件后关闭 / 挂起。

- 备选：所有事件（含增量）写 Postgres + `LISTEN/NOTIFY`——数据库被 token 级事件淹没。
- 备选：Redis pub/sub——排除。
- worker 崩溃时流会断开，客户端重连后看到运行被回收并继续；第一版可接受。

### D5. 版本快照 = 解析后的 JSONB，草稿存引用

`agents` 存草稿：引用形式的 `tool_ids`、`skill_ids`、`model`、`system_prompt`、`policy`，以及 `production_version_id`、`api_key_hash`。发布时把引用解析成完整定义（工具的名称 / 描述 / schema / 端点，skill 正文，策略）写入 `agent_versions.config` JSONB。运行只读 `config`，工具凭证与供应商配置在运行时按 id 解析（满足「轮换凭证不需重新发布」）。

- 备选：规范化的版本子表——查询复杂、没有收益。
- Playground 草稿运行：即时解析草稿为同结构的 `config`，存进 `runs` 的快照列，不生成版本。

### D6. 模型与工具的薄边界

`packages/core` 定义两个接口：`ModelClient`（输入消息 + 工具 schema，输出文本 / 工具调用 / token 用量）和 `ToolExecutor`（按工具定义执行，带超时）。AI SDK 与 MCP SDK 各自只在一个实现类里出现；循环、策略、测试全部面向接口。

- 备选：循环直接用 AI SDK 类型——API 变动会渗透到测试和策略代码。

### D7. 密钥与 API key

- 供应商密钥、工具凭证：AES-256-GCM，主密钥来自 `MASTER_KEY` 环境变量（32 字节 base64），缺失则拒绝启动。密文含 iv 与 tag，解密只在执行点发生，接口返回掩码。
- Agent API key：生成 32 字节随机串，只在创建 / 重置时显示一次；库存 SHA-256 哈希，校验用常量时间比较。
- 备选：KMS / Vault——单机自托管不需要。

### D8. 导出走 OpenTelemetry，后端用 Arize Phoenix

每次运行一条 trace（trace id = run id 去连字符，审批后再次领取也归入同一条）：运行整体 `agent_run` 为根，步骤 `run_step` / `run_terminal`、工具执行 `tool_execution` 与模型调用 `ai.model_call` 都挂在它下面（模型调用由 AI SDK telemetry 事件驱动，显式传 parent；trace id 经 `IdGenerator` 钩子指定——经 context 塞 SpanContext 会被 SDK 当成父节点）。各 span 标注 OpenInference 约定的 `openinference.span.kind`（AGENT / CHAIN / TOOL / LLM），模型调用另带 `llm.model_name` 与 `llm.token_count.*`，Phoenix 据此做分类与 token 统计。OTLP/HTTP protobuf exporter（Phoenix 只收 protobuf，JSON 返回 415）以 BatchSpanProcessor 发往标准 OTLP traces 端点（`OTLP_TRACES_ENDPOINT`，可选 `OTLP_BASIC_AUTH`）。自托管默认后端为 Arize Phoenix（固定版本 `version-22.2.0`；镜像无 shell，健康检查用自带 python；绑定非回环地址时默认开鉴权，因端口只发布到宿主机回环故显式 `PHOENIX_ENABLE_AUTH=false`），资源属性 `openinference.project.name=agent-base` 决定归属项目。导出失败只记日志，`run_steps` 才是平台的事实来源。

- 备选：后端专属 SDK 直接写入——两条路径、两套语义；OTel 是稳定契约，换后端不改代码。
- 修订（2026-12-09）：原定 Langfuse v2 不提供 OTLP 端点（v3 才有，且需 ClickHouse / Redis / MinIO）；按「只依赖 OTLP、最小部署」换为 Phoenix（单容器，复用平台 Postgres）。

### D9. 鉴权

邮箱密码 + HttpOnly 会话 cookie；密码用维护中的密码哈希库。"创建首个管理员"接口以"当前无任何用户"为唯一条件。内部接口按会话与角色做中间件校验；`/v1/*` 按 Agent API key 校验。具体库留给建造者。

### D10. 上下文截断的 token 估算

不引入分词器；用保守启发式（字符数 / 系数，CJK 权重更高）估算每条消息 token，加上安全余量，保证请求不超模型上下文窗口。系统提示与最近消息优先保留。

### D11. 测试策略

- **单元测试（vitest，无网络）**：脚本化 `FakeModelClient`（按次返回预设回答 / 工具调用 / 错误）与 `FakeToolExecutor`，覆盖 `agent-runtime` 与 `run-approvals` 的全部场景——步数上限、超时、重试、备选、预算、连续失败、崩溃恢复、审批暂停与恢复。
- **集成测试（Postgres in Docker）**：auth、agents、tools、model-providers、run-invocation 的接口与持久化场景，包括两个 worker 争抢同一运行、陈旧回收。
- **端到端冒烟（Compose）**：compose 里加一个 OpenAI 兼容的桩模型容器（仅测试用），走通登录 → 配供应商 → 发布示例智能体 → 运行 → 时间线 → SSE。

## Risks / Trade-offs

- [非 sensitive 工具在「已执行、未持久化」窗口崩溃会重复执行] → 步骤先写 `tool_call` 再执行、执行后写 `tool_result`；恢复时重做无结果的调用并在步骤记录中可见。sensitive 工具因审批项只消费一次不受影响。文档明示此边界，阶段 2 可加工具级幂等键。
- [AI SDK 版本变动] → D6 薄边界 + 锁定版本；升级只改一个实现类及其测试。
- [陈旧回收误伤慢 worker] → 心跳 5s、阈值 60s，且用 `claim_token` 条件更新让被接管的 worker 自行退出，不会出现两个写入者。
- [SSE 在 worker 崩溃时断流] → 客户端自动重连；web 对非 running 状态走回放。第一版不做跨 worker 无缝迁移。
- [trace 后端版本漂移] → 只依赖 OTLP 标准；后端升级是镜像版本号变更。
- [Windows 开发机与 Linux 容器的路径 / 换行差异] → `.gitattributes` 统一 LF；集成测试一律走 Docker。
- [范围蔓延到评测 / 告警] → Non-Goals 与 proposal 明确排除；`mode` 与步骤记录已为其预留。

## Migration Plan

- 全新部署：`docker compose up -d` 即完成。schema 迁移为 SQL 文件，web 与 worker 启动时用 Postgres 咨询锁保证只有一个执行者；迁移失败阻止启动。
- 升级：换镜像版本号；迁移只向前，phase 1 的迁移保持可追加（不删列、不改类型）。
- 回滚：回退镜像版本号；不承诺 down 迁移， incompatible 变更以向前修复处理。
- 种子数据以「不存在同名示例」为幂等条件，在迁移后执行。

## Open Questions

- ORM（Drizzle vs Prisma）、UI 组件库、密码哈希 / 会话库——建造者在任务 1 中选定，不影响 specs 与任务拆分。
- 内置示例 MCP server 的具体工具（建议：时间查询、echo、一个标 sensitive 的"发送通知"）。
- ~~Langfuse 的具体 Compose 形态与版本~~ → 已定：Arize Phoenix 单容器，复用平台 Postgres（独立库）。
- 队列轮询是否加 `LISTEN/NOTIFY` 唤醒——视 1s 延迟是否可接受而定。
