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
| 观测 | Arize Phoenix（自托管，OTLP 接入） | 只做 trace 存储与展示；打分逻辑在平台内 |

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

查看运行过程：平台「运行记录」页有指标与逐步时间线（模型调用的思考内容在步骤里展开查看）。

对话：智能体卡片上点 **使用 / 调试** 打开对话弹窗，目标可选生产版本 / 草稿 / 历史版本；回答流式输出，思考过程与每一步工具调用可展开，敏感操作就地审批。**全屏打开**进入对话页（`/agents/{id}/chat`），刷新后对话仍在。历史对话集中在「**会话记录**」页：按智能体筛选、按标题或消息搜索、回看完整过程（含思考），可从任一段**继续对话**；删除会话只隐藏对话，运行记录保留。

查看 trace：打开 http://localhost:6006（Arize Phoenix，无需登录），项目 `agent-base` 下每次运行一条 trace（含模型调用、工具执行与每个持久化步骤的 span），可按属性 `run.id` 检索。导出默认开启；要关闭，在 `.env` 设 `OTLP_TRACES_ENDPOINT=`（空串）后 `docker compose up -d worker`。导出失败只记日志，不影响运行。

**API 接入**：智能体卡片点 **API key** 签发 key 后，带 `Authorization: Bearer <key>` 调 `POST /v1/agents/{id}/runs` 发起运行，`GET /v1/runs/{id}` 轮询结果或 `GET /v1/runs/{id}/events` 订阅 SSE 增量。鉴权、参数、错误码与 curl / Node / Python 示例见 [`apps/web/docs/api.md`](apps/web/docs/api.md)；平台内也有 **API 接入文档** 页（`/docs/api`，从 API key 弹窗进入）。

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
