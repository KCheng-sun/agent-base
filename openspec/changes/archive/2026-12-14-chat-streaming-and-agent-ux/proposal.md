# Proposal

## Why

当前平台的智能体对话、调试与操作体验存在五处明显割裂：模型响应要等整轮跑完才一次性出现（并非真流式），推理模型的思考过程完全未采集展示，「使用」与独立的 Playground 页面高度重叠且 Playground 体验残缺，缺少查看与管理历史会话的入口，且智能体的发布、API key 与使用分散在详情页与列表页之间、API key 签发后无法再查看。本次一次性补齐流式与思考能力，合并冗余的 Playground，并理顺智能体卡片操作与会话管理。

## What Changes

- **真流式输出**：模型客户端由 `generateText` 改为 `streamText`，worker 增加运行内实时事件通道，经现有 SSE（`GET /v1/runs/{id}/events`）逐块推送正文增量（`delta`）与思考过程增量（`reasoning_delta`）；运行结束后对断线重连或事后订阅的客户端保持兼容。
- **思考过程采集与展示**：采集模型返回的思考文本（OpenAI 兼容 `reasoning_content`、Anthropic thinking 等经 AI SDK 标准 `reasoning-delta`），持久化进 `model_call` 步骤的 `output.reasoning`；对话气泡上方实时展示可折叠的「思考过程」区（思考中展开、出正文后折叠），过程面板与运行详情页同样可回看历史思考内容。
- **弹窗对话并移除独立 Playground（BREAKING）**：
  - 移除独立页面 `/playground` 与侧边栏「Playground」导航项（访问 `/playground` 重定向至 `/agents`）。
  - 在智能体列表卡片点击「使用」（已发布）或「调试」（草稿）弹出大号对话弹窗（窄屏自适应全屏）；弹窗顶部支持切换对话目标（生产版本 / 草稿 / 历史版本），选生产版本记 `mode = chat`，选草稿或非生产版本记 `mode = playground`（不计入正式指标）。
  - 独立路由 `/agents/{id}/chat` 改为复用同一套对话工作区组件（仅作为可选深链/全屏入口），不再维护两套聊天界面。
- **会话管理**：
  - 启用 `conversations` 表（补充 `title`、`mode`、`deleted_at` 列并从既有 `runs.session_id` 回填），支持按智能体列举会话、查看多轮对话（含思考、步骤过程、审批、失败原因）、软删除会话（保留 `runs` 审计记录，不破坏运行追踪）。
  - 对话弹窗左侧提供当前智能体的历史会话栏（新建、切换续聊、删除）；后台侧边栏新增「会话记录」（`/sessions`）页面，支持按智能体筛选、关键词搜索、查看完整会话与一键打开继续对话。
- **智能体卡片操作收口与 API key 可查看**：
  - `agents` 表新增 `api_key_enc`（使用 `MASTER_KEY` 加密保存，保留 `api_key_hash` 用于常量时间鉴权查询）；新增 `GET /api/agents/{id}/api-key` 返回脱敏掩码或明文，支持在弹窗里生成、显示/隐藏、复制与二次确认重置（历史上仅存哈希的旧 key 明确提示需重置一次后方可查看）。
  - 智能体列表卡片保留名称与介绍间的分割线，底部承载「使用 / 调试」「发布」「API key」三个按钮（后两者对应弹窗或直发 + toast 反馈）。
  - 智能体详情页去掉「发布」「使用」按钮与「API key」区块，专注草稿配置编辑与版本历史/回滚。

不在本次范围：会话跨用户隔离、会话分享公开链接、自定义会话重命名、流式中断（停止生成）按钮、容器镜像重建（验证阶段直接本地启动 `web` + `worker` 连本机 Postgres）。

## Capabilities

### New Capabilities

- `chat-sessions`: 智能体会话管理——持久化会话元数据、在对话弹窗侧栏与后台「会话记录」页列举/筛选/搜索/查看完整历史对话、软删除会话且保留运行追踪记录、续聊切换。

### Modified Capabilities

- `run-invocation`: SSE 事件流升级为真流式逐块推送正文增量（`delta`）与思考增量（`reasoning_delta`）；移除独立 Playground 页面的展示与会话需求，由对话弹窗的版本/草稿切换承接调试运行。
- `run-tracing`: `model_call` 步骤记录在模型返回思考内容时持久化 `reasoning`，运行详情页可展开查看。
- `agent-chat`: 「使用」入口改为由智能体卡片触发对话弹窗，并合入草稿/版本切换能力；新增流式思考过程展示与左侧历史会话栏；详情页不再显示「使用」入口。
- `agents`: API key 支持加密存储与随时查看/复制/重置；「发布」与「API key」管理入口迁至智能体列表卡片（弹窗/即时反馈），详情页移除「发布」「使用」「API key」区块。
- `ui-app-shell`: 侧边栏导航移除「Playground」，新增「会话记录」（`/sessions`）；`/playground` 重定向至 `/agents`。

## Impact

- **设计文档需同步修订**：`docs/superpowers/specs/2026-12-08-agent-hosting-platform-design.md`（5.4/5.5 移除独立 Playground、更新「使用」弹窗与 API key 可查看说明）、`docs/superpowers/specs/2026-12-09-agent-chat-page-design.md`（更新非目标/反目标中的流式、历史会话列表与 Playground 合并决策）、`apps/web/docs/ui-patterns.md`（补充大号工作区弹窗与密钥查看弹窗约定）。
- **`packages/db`**：`schema.ts` 更新 `agents`（`api_key_enc`）与 `conversations`（`title`、`mode`、`deleted_at`、索引），新增迁移 `0002_chat_sessions_and_api_key_enc.sql`（含从既有 `runs.session_id` 回填会话）。
- **`packages/core`**：`ModelClient` / `ModelTurn` / `CompleteInput` 扩展流式回调（`onTextDelta`、`onReasoningDelta`）与 `reasoning` 字段；`AiSdkModelClient` 改用 `streamText` 并透传思考增量；`runAgentLoop` 透传流式回调并把 `reasoning` 写入 `model_call` 步骤与最终状态。
- **`packages/stub-model`**：支持 OpenAI 兼容 `stream: true` SSE 分块响应与 `reasoning_content` 脚本化输出，供单测与本地 e2e 验证真流式与思考展示。
- **`apps/worker`**：新增内存实时事件总线（`RunStreamHub`），`runner.ts` 在模型流式产出时即时发布 `delta` / `reasoning_delta` 与缓冲未落库片段；`stream.ts` 结合数据库持久化状态与内存实时流推送 SSE。
- **`apps/web`**：
  - 后端服务与 API：`agents.ts`（`getApiKey`、加密存储）、`api/agents/[id]/api-key/route.ts`（新增 `GET`）、新增 `lib/server/sessions.ts` 与 `api/sessions` / `api/sessions/[id]` 路由、`runs.ts`（发起对话自动 upsert 会话、统一支持 `target: production | draft | version`）。
  - 前端页面与组件：移除 `(app)/playground/page.tsx` 的独立工作台改为重定向；新增共享对话工作区组件（弹窗模式 + 可选整页壳）含实时思考区与历史会话栏；改造 `(app)/agents/page.tsx`（卡片操作按钮 + 发布/API key/对话弹窗 + 保留分割线）与 `(app)/agents/[id]/page.tsx`（移除发布/使用/API key）；新增 `(app)/sessions/page.tsx`；更新 `nav-links.tsx` 与 `labels.ts`。
- **测试**：更新既有单测、e2e 用例（含 inline 桩模型适配 `stream: true`）与视觉快照；验证阶段直接本地启动 `web` + `worker` 对接本机 Postgres，不构建 Docker 镜像。
