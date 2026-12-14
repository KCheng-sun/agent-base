# Proposal

## Why

Phase 1 的闭环（配置 → 运行 → 追踪）已经打通，但已发布的智能体只有两个使用入口：API key 调用（面向程序）和 Playground（面向配置者，默认跑草稿、要选版本）。不写代码的登录用户没有一个「直接用」的地方，Phase 1 的成果对他们不可见。

## What Changes

- 已发布的智能体在详情页与列表卡片上出现「使用」入口，打开独立聊天页 `/agents/{id}/chat`。
- 聊天页始终与**生产版本**对话：新增内部接口 `POST /api/agents/{id}/chat/runs`，未发布时返回 409。
- 这类运行的 `mode` 记为 `chat`，与 `api` 一起计入运行列表指标；`playground` 仍排除。
- 回答上方有可折叠的「过程」面板（步骤级：思考 / 调用工具 / 工具返回，带模型、耗时、token、可展开内容），运行中实时更新。
- 敏感工具触发审批时，对话流里出现审批卡片，批准 / 拒绝后就地继续。
- 会话 id 保存在网址中，刷新或重新打开后按历史运行还原，进行中的运行自动接回事件流。
- 回答按 Markdown 渲染（新增依赖 streamdown）。
- 运行列表接口 `GET /api/runs` 增加 `sessionId` 过滤；Playground 复用抽出的 SSE 解析函数。

不在本次范围：逐字流式输出（后续迭代项）、历史会话列表、公开分享、其余后台页面换壳。

## Capabilities

### New Capabilities

- `agent-chat`: 登录用户在聊天页与已发布智能体的生产版本对话——入口、发起运行、步骤级过程展示、就地审批、会话恢复。

### Modified Capabilities

- `agent-runtime`: 「运行 mode」增加取值 `chat`。
- `run-tracing`: 「运行列表指标」的统计口径从仅 `api` 改为 `api` 与 `chat`。

## Impact

- `apps/web`：新路由组 `(chat)` 与聊天页组件；`lib/server/runs.ts`（`startChatRun`、`listRuns` 的 `sessionId` 过滤、指标口径）；`lib/server/invocation.ts`（抽出生产版本解析）；新路由 `api/agents/[id]/chat/runs`；`api/runs` 的 `sessionId` 参数；智能体详情页与列表页的「使用」入口；运行记录页的 mode 筛选与指标标题；Playground 改用共享的 SSE 解析。
- 依赖：web 新增 `streamdown`；shadcn 组件按需添加（textarea、scroll-area、tooltip、badge）。
- 数据：`runs.mode` 出现新取值 `chat`；该列有 CHECK 约束 `runs_mode_check`，需要一条迁移（`0001_chat_mode`）放开取值。
- 文档：平台总设计 5.2 / 5.4 / 5.5 已同步修订；README 最短路径补一句。
- 不涉及 worker、数据库 schema 与对外 `/v1` 接口。
