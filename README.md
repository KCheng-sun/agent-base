# Agent Base

<p align="center">
  <img src="apps/web/src/app/icon.svg" alt="Agent Base" width="72" height="72">
</p>

**自主规划型智能体托管平台**：像配 Workflow 一样低代码地配出智能体（选模型、写提示词、挂 tools / skills / 子智能体），然后交给平台运行——运行可控、过程可见、可评测、出事能处理。开源、可自托管、不绑定单一 Agent 框架。

一句话设计理念：**开发者定义能力边界，平台承担运行与观测责任。** 它不是 Workflow 画布：智能体自己决定下一步做什么，平台负责的是把它拦在该拦的地方（步数、超时、预算、敏感操作审批），并把每一步都记下来。

| | |
|---|---|
| ![智能体列表](docs/screenshots/agents.jpg) | ![对话中的敏感操作审批](docs/screenshots/chat-approval.jpg) |
| ![运行流程图](docs/screenshots/run-flow.jpg) | ![审批中心](docs/screenshots/approvals.jpg) |

> 截图来自 compose 自带示例数据（演示智能体「星云客服主管」：查天气、答退款政策、发通知、建工单），1280×800。

## 它能做什么

| 目标 | 落地方式 |
|---|---|
| **配置即运行** | 页面上建智能体 → 发布 → 签发 API key → `curl` 调用，十分钟内跑通；首次启动自带示例智能体与示例 MCP 源 |
| **运行可控** | 最大步数 / 超时 / 单工具超时 / 重试 / token 预算 / 备选模型由平台强制执行，不靠提示词约束 |
| **过程可见** | 每次运行的每一步（模型调用的思考内容、工具参数与结果、最终输出、token、耗时、错误）可回看；流程图与列表两种视图；trace 导出到 Phoenix |
| **可评测** | 用例集 + LLM-as-Judge 离线打分，按比例抽样生产流量在线打分，版本间基线对比，运行一键转为用例 |
| **出事能处理** | 指标告警推 webhook；敏感工具调用前人工批准（对话里就地批、审批中心集中批）；超时自动拒绝；版本一键回滚 |
| **自托管** | 一份 `docker compose up -d` 拉起全部组件，PostgreSQL 是唯一有状态服务，不需要 Redis |

不做的事：固定 Workflow 编排画布、零运维 SaaS、替代业务系统本身。知识库、沙箱、业务系统对接都通过 MCP / HTTP 工具外接，底座只管循环、持久化、审批、留痕和评测。

## 界面一览

| 登录 | 智能体详情 |
|---|---|
| ![登录](docs/screenshots/login.jpg) | ![智能体详情](docs/screenshots/agent-detail.jpg) |

---

## 功能详解

### 1. 智能体：配置即运行，版本可回滚

智能体是一份可版本化的配置：系统提示、供应商 / 模型 / 回退模型、挂载的工具、Skills、子智能体，以及运行策略。**保存**只改草稿，**发布**生成一个不可变版本并把生产指针指过去；版本快照包含工具定义和 Skill 正文，所以**回滚到此**真正恢复行为，模型密钥轮换却不需要重新发布。

![智能体列表](docs/screenshots/agents.jpg)

![智能体详情](docs/screenshots/agent-detail.jpg)

- 卡片上直接 **使用 / 调试**、签发 **API key**（随时重置，旧 key 立即失效）、**发布**。
- 运行策略：最大步数、超时、单工具超时、最大重试、token 预算、审批超时（等待批准超过时限自动拒绝，默认 60 分钟）。
- **子智能体**：把另一个已发布智能体挂成工具 `run_subagent_agent-<id>`，主智能体委派任务、拿回结论；子运行有自己的运行记录和 trace，生产版本钉住子智能体的快照版本。
- **备选模型**：主模型连续失败自动切到回退模型。

### 2. 对话与调试：思考过程、每一步工具调用都在眼前

对话弹窗与全屏对话页（`/agents/{id}/chat`）可选生产版本 / 草稿 / 历史版本，流式输出。回答上方是可展开的**思考过程**和**过程面板**（每一步的模型、耗时、token、工具参数与结果）。敏感操作在这里就地批准。

![对话中的敏感操作审批](docs/screenshots/chat-approval.jpg)

多轮对话按会话保存在「**会话记录**」：按智能体筛选、按标题或消息搜索，双栏回看完整过程（含思考），可从任一段**继续对话**。对话轮次多了，早期轮次自动压成摘要，上下文不会无限增长。删除会话只隐藏对话，运行记录保留。

![会话记录](docs/screenshots/sessions.jpg)

![会话回看](docs/screenshots/session-replay.jpg)

### 3. 运行记录：每一步都能回看，从此处重跑

运行记录页按状态 / 智能体筛选，带 token、耗时、失败原因。运行详情分**概览**（输入、最终输出、指标、子运行）和**运行流程图**——思考、工具调用、最终回答画成节点，边上标工具名，点击节点看参数与结果，子智能体的流程在右侧展开；任何一步可**从此处重跑**（派生一条新运行，原运行不动），也可把整次运行**转为用例**进评测集。切到**列表**视图是逐步时间线。

![运行记录](docs/screenshots/runs.jpg)

![运行详情](docs/screenshots/run-detail.jpg)

![运行流程图](docs/screenshots/run-flow.jpg)

![运行步骤列表](docs/screenshots/run-flow-list.jpg)

### 4. 人工审批：事前拦住，不是事后看日志

工具库里标记为**敏感**的工具（发通知、建工单、退款……），无论来自对话、API 还是评测，调用前运行都停在 `waiting_approval`，参数原样摆给人看：对话里就地批，或到**审批中心**集中批（看得到等了多久、来自哪里）。批准后继续执行；拒绝则运行结束；超过策略时限自动拒绝。Phoenix trace 只带步骤元数据，敏感工具的参数与结果不会导出。

![审批中心](docs/screenshots/approvals.jpg)

![待批准的运行详情](docs/screenshots/run-approval.jpg)

批准 / 拒绝 / 超时自动拒绝都写进只追加的审批记录（数据库层禁止修改），在「审批 → 已处理」可查。

![已处理](docs/screenshots/approvals-done.jpg)

### 5. 评测：离线打分 + 在线抽评 + 版本对比

- **用例集**：输入 + 期望 + 元数据，可从真实运行一键转入。
- **离线评测**：对某个版本跑完整用例集，LLM-as-Judge 按 1–5 分打分并给出理由。
- **在线抽样评审**：按比例对生产流量（API 与对话）抽评，页面上看到近期评分。
- **基线对比**：评测可选一个基线评测，逐用例显示分数变化。

![评测](docs/screenshots/evaluations.jpg)

![评测报告](docs/screenshots/evaluation-detail.jpg)

![用例集](docs/screenshots/dataset.jpg)

### 6. 告警：出错率、延迟、评分、待审批数

规则 = 范围（全平台 / 某智能体）+ 指标 + 阈值或环比 + 时间窗口 + 通知渠道（Slack / 钉钉 / 企业微信 webhook）。「待审批运行数」不看窗口，有就通知。页面下方是最近触发记录，可**发送测试通知**验证渠道，规则可临时停用。

![告警](docs/screenshots/alerts.jpg)

### 7. 资源与配置：Skill、工具、模型供应商

**Skill 库**：markdown 操作手册 + 可选附件，正文常驻注入系统提示；附件只给清单，模型按需用内置工具 `read_skill_attachment` 读取。支持从 `.zip` 技能包导入，独立页编辑与预览。被草稿引用的 Skill 不能删。

![Skill 编辑](docs/screenshots/skill-detail.jpg)

**工具库**：注册 **MCP 源**（Streamable HTTP / SSE）或 **HTTP 工具**（JSON Schema 参数，放请求体或查询参数），工具统一被智能体挂载引用；标「敏感」即进审批。外呼地址保存时做内网 / 本机地址校验（防 SSRF），内网服务需在 `.env` 放行。

![工具库](docs/screenshots/tools.jpg)

**模型供应商**：`openai-compatible` / `anthropic` / `openai` 三类，Base URL + 加密存储的 API key + 模型列表，可测试连接。

![模型供应商](docs/screenshots/model-providers.jpg)

### 8. 观测：trace 导出到 Arize Phoenix

每次运行一条 trace：`agent_run` → `ai.model_call`（供应商、模型、prompt / completion token、结束原因）→ `run_step`（每个持久化步骤），属性带 `run.id`。后端是自托管的 Arize Phoenix，只在 compose 网络内接收 worker 的 OTLP 导出，**页面默认不对宿主机开放**。需要看 trace 时，取消 `compose.yaml` 里 `phoenix` 服务 `ports` 两行的注释，`docker compose up -d phoenix`，再打开 http://localhost:6006（只绑本机回环，无鉴权）。不想导出：`.env` 设 `OTLP_TRACES_ENDPOINT=`（空串）后 `docker compose up -d worker`；导出失败只记日志，不影响运行。

---

## 核心概念

| 概念 | 定义 |
|---|---|
| **Agent** | 一份可版本化的配置：模型、系统提示、挂载的 tools / skills / 子智能体、运行策略 |
| **AgentVersion** | 不可变快照 + 版本号。发布 = 生成版本并把 `production` 指针指过去；回滚 = 指回旧版本 |
| **ModelProvider** | 平台级配置：类型、Base URL、加密的 API key、模型列表。Agent 用 `provider/model` 引用 |
| **Tool** | 平台级注册，来源是 MCP server 或 HTTP 调用 + JSON Schema；可标 `sensitive` |
| **Skill** | 共享库里的 markdown 操作手册 + 附件，正文常驻系统提示，附件按需读取 |
| **RunPolicy** | `maxSteps`、`timeoutMs`、`perToolTimeoutMs`、`maxRetries`、`tokenBudget`、`fallbackModel`、审批超时 |
| **Run / Step** | 一次从输入到最终输出的循环；状态机 `queued → running → succeeded \| failed \| waiting_approval → running`。Step 是其中的模型调用 / 工具调用 / 工具结果 / 最终输出 |
| **Session** | 多轮对话历史，Run 可归属某 Session |
| **Dataset / Case / Evaluation** | 用例集 / 用例 / 对某版本的一次评测 |
| **AlertRule** | 窗口 + 指标 + 阈值或环比 → webhook |
| **Approval** | 敏感工具调用前的暂停点：待批 → 批准 / 拒绝 / 超时自动拒绝 |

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
| 观测 | Arize Phoenix（自托管，OTLP 接入） | 只做 trace 存储与展示；打分逻辑在平台内 |

```
apps/web            Next.js 控制台、管理 API（/api/*）、对外接口（/v1）
apps/worker         运行循环执行器、SSE 事件流、审批超时 / 告警 / 在线评测扫描器
apps/example-mcp    示例 MCP 服务（Streamable HTTP：get_time / echo / notify）
packages/core       智能体循环、运行策略、上下文截断与摘要、子智能体、评测 judge、回放——不依赖传输层
packages/db         Drizzle schema、SQL 迁移、指标查询
packages/stub-model 测试与 e2e 用的桩模型（OpenAI 兼容）
docs/               设计文档（superpowers/specs）、界面规范、截图
openspec/           变更提案（changes/）与主规格（specs/，每个能力一份）
```

## 自托管部署（最短路径）

前提：装有 Docker 与 Compose 的单机。

```bash
# 1) 准备环境变量
cp .env.example .env
#    必填两项（openssl rand -base64 32 生成）：
#    MASTER_KEY            # 密钥加密主密钥
#    WORKER_INTERNAL_TOKEN # worker 内部事件流令牌

# 2) 一条命令拉起全部组件
docker compose up -d
```

首次启动会自动：建库并迁移 schema → 种入示例（示例供应商占位、示例 MCP 源与 3 个工具、挂载它们的「示例智能体」草稿，幂等可安全重启）。

```text
# 3) 打开 http://localhost:3000 —— 首次访问进入初始化页，创建管理员账号
```

跑通第一次运行（页面四步）：

1. **模型供应商**页新建供应商：填真实 Base URL、API Key，添加一个模型（记下模型 ID）；
2. **智能体**列表进入「示例智能体」→ 编辑草稿：选刚建的供应商与模型 → **保存** → 回到列表，在卡片上点 **发布**；
3. 卡片上点 **API key** → **签发 API key**（弹窗里随时可查看、复制；**重置**后旧 key 立即失效）；
4. 外部发起运行并查询：

```bash
AGENT_ID=<详情页 URL 里的 id>
KEY=<刚签发的 ak_ 开头 key>

curl -s -X POST http://localhost:3000/v1/agents/$AGENT_ID/runs \
  -H "Authorization: Bearer $KEY" -H "content-type: application/json" \
  -d '{"message": "你好"}'
# → {"run_id":"…"}

curl -s http://localhost:3000/v1/runs/<run_id> -H "Authorization: Bearer $KEY"
# → 状态 / 最终输出 / 失败原因 / 步数 / token
```

通过 API 发起的运行同样受审批约束：有敏感工具调用时状态停在 `waiting_approval`，到审批中心（或对话页）批准后才继续。

**API 接入**：带 `Authorization: Bearer <key>` 调 `POST /v1/agents/{id}/runs` 发起运行，`GET /v1/runs/{id}` 轮询结果或 `GET /v1/runs/{id}/events` 订阅 SSE 增量。鉴权、参数、错误码与 curl / Node / Python 示例见 [`apps/web/docs/api.md`](apps/web/docs/api.md)；平台内也有 **API 接入文档** 页（`/docs/api`，从 API key 弹窗进入）。

![API 接入文档](docs/screenshots/api-docs.jpg)

**Trace**：默认导出到 compose 内的 Phoenix，页面默认不开放，按需打开见上文「观测」；要关闭导出，在 `.env` 设 `OTLP_TRACES_ENDPOINT=`（空串）后 `docker compose up -d worker`。导出失败只记日志，不影响运行。

### 升级注意

- **迁移**：启动时自动执行 `0004_approval_waiting_metric.sql`（告警规则指标约束加入 `approval_waiting`），无需手工操作；滚动部署顺序 migrate → worker → web。
- **审批留档**：启动时自动执行 `0005_approval_decisions.sql`（只追加的审批记录表，数据库层禁止修改）；批准 / 拒绝 / 超时自动拒绝从此在「审批 → 已处理」可查，此前的历史审批不回填。侧栏「管理」组改名为「资源与配置」并纳入 Skill 库，权限不变。
- **审批超时默认生效**：智能体策略新增「审批超时（分钟）」，默认 60，对存量智能体同样生效——等待批准超过时限的运行会被自动拒绝（`failed / approval_timeout`，待批准的工具不会执行）。不想限时，在智能体编辑页把该项清空（不限）。
- **内网地址需放行**：模型供应商、MCP 源、HTTP 工具、告警 webhook 的地址现在会拒绝本机 / 内网地址（保存时就地提示）；要访问内网模型或服务，在 `.env` 把主机名加入 `OUTBOUND_ALLOW_PRIVATE_HOSTS`（逗号分隔），Compose 默认只放行内置示例 MCP。

## 本地开发

```bash
docker compose up -d postgres     # Postgres 16 + 测试库
pnpm install
pnpm -r typecheck && pnpm -r test   # 单测/集成测试（串行：各包共用一个测试库；需要 .env 里的 TEST_DATABASE_URL 与 MASTER_KEY）
pnpm --filter @agent-base/web test:e2e   # Playwright（需要 DATABASE_URL/MASTER_KEY，桩模型由 spec 内置）
```

## 接口

- 对外 `/v1`：鉴权、发起运行、查询结果、事件流，见 [API 接入文档](apps/web/docs/api.md)。
- 管理接口 `/api/*`（控制台使用，cookie 会话）：所有列表接口都是服务端分页——`?page=`（默认 1）、`?pageSize=`（默认 20，上限 100），不合法回 400；响应保留原来的数组键，并带 `pagination: { page, pageSize, total, totalPages }`。嵌套列表同样分页：`GET /api/sessions/{id}?page=`（会话运行）、`GET /api/datasets/{id}?page=`（用例表）、`GET /api/evaluations/{id}?page=`（报告用例 / 最近评分）、`GET /api/runs?parent=<id>` 与 `?forked=<id>`（某运行的子运行 / 派生运行）。

## 文档

- 设计文档：[`docs/superpowers/specs/2026-12-08-agent-hosting-platform-design.md`](docs/superpowers/specs/2026-12-08-agent-hosting-platform-design.md)（目标 / 非目标 / 反目标、核心概念、运行循环、分阶段计划）及后续迭代设计
- 主规格：[`openspec/specs/`](openspec/specs/)，每个能力一份（`agent-runtime`、`run-approvals`、`evaluation`、`alerting`、`subagents`、`outbound-security`……），已完成的变更在 `openspec/changes/archive/`
- API 接入：[`apps/web/docs/api.md`](apps/web/docs/api.md)
- 界面规范：[`apps/web/docs/ui-patterns.md`](apps/web/docs/ui-patterns.md)
