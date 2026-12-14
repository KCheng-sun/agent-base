# Design

## Context

背景与目标见 `proposal.md`。现状关键约束：

1. **模型调用非流式**：`packages/core/src/ai-sdk-model-client.ts` 使用 AI SDK 7（`ai@7.1.1`）的 `generateText`，等待单步完整返回后才交回 `agent-loop.ts`；`apps/worker/src/stream.ts` 仅以 250ms 轮询数据库，在 `runs.final_output` 落库后发送单次 `delta` 事件。
2. **思考过程未采集**：`@ai-sdk/openai-compatible@3.0.100` 与 `@ai-sdk/anthropic` 已在协议层支持解析 `reasoning_content` / thinking block 并通过 AI SDK 7 `streamText().fullStream` 产出 `reasoning-delta`（`part.text`），但 `ModelTurn`、循环与步骤表均未读取或持久化。
3. **API key 仅存哈希**：`agents` 表仅有 `api_key_hash`（SHA-256），签发后无法再查看原文；系统已具备基于 `MASTER_KEY` 的对称加解密模块（`cipherFromEnv()`，供应商与工具凭证均复用此机制）。
4. **会话元数据表闲置**：`packages/db/src/schema.ts` 已定义 `conversations` 表（当前无引用），worker 执行多轮历史依赖按 `runs.session_id` 与 `agent_id` 查询已成功运行派生。
5. **桩模型与测试现状**：`packages/stub-model/src/server.ts` 及 `apps/web/e2e/` 多处内置桩模型目前只返回非流式 JSON；切换 `streamText` 后需兼容 `stream: true` 的 OpenAI SSE 分块响应。
6. **运行与验证环境**：本地已有 Postgres 运行于 `5432` 端口，验证阶段直接本地起 `web` 与 `worker` 进程，不构建 Docker 镜像。

## Goals / Non-Goals

**Goals:**
- 模型文本与思考过程经 `core → worker → SSE → web` 全链路真流式送达，多步工具调用期间不丢字、不闪烁、不重复，且兼容事后订阅与运行中途重连。
- 思考过程持久化在 `run_steps`（`model_call` 的 `output.reasoning`），对话工作区与运行详情页均可回看。
- 生产对话与草稿/版本调试共用同一套对话工作区组件，由智能体卡片以弹窗触发，移除独立 Playground 页面。
- 启用 `conversations` 表支撑会话列表、筛选搜索、完整回放、续聊与软删除，且删除会话不破坏 `runs` 审计记录。
- API key 支持加密保存、掩码查看/明文切换/复制/确认重置，并同「发布」「使用/调试」统一收口到智能体列表卡片，详情页聚焦配置与版本回滚。

**Non-Goals:**
- 多 worker 实例跨进程流式广播（当前自托管部署为单 worker；设计中预留降级与升级边界）。
- 中途停止生成（Abort 按钮）、会话跨用户权限隔离、会话自定义重命名、公开分享链接。
- 变更外部 `/v1/agents/{id}/runs` 鉴权或入参契约。

## Decisions

### D1. 模型薄边界与 `streamText` 适配（`packages/core`）
- **决策**：保持 `ModelClient.complete(input)` 单一方法，不新增平行方法；在 `CompleteInput` 中增加可选流式回调 `onTextDelta?: (chunk: string) => void`、`onReasoningDelta?: (chunk: string) => void`，在 `ModelTurn` 增加可选字段 `reasoning?: string`。`AiSdkModelClient.complete` 改用 `streamText` 消费 `result.fullStream`：
  - `part.type === "text-delta"` → 累积 `text` 并触发 `onTextDelta(part.text)`
  - `part.type === "reasoning-delta"` → 累积 `reasoning` 并触发 `onReasoningDelta(part.text)`
  - `part.type === "error"` → 显式 `throw part.error`（交 `toModelError` 分类 retryable / 透传 HTTP 状态与响应片段），避免流式错误被静默忽略
  - 流结束后读取 `await result.content`（或收集的 `tool-call`）、`await result.usage`、`await result.finishReason` 组装 `ModelTurn`。
- **备选方案**：在 `ModelClient` 上新增 `stream()` 方法并维护两套循环代码。被否决，因为单测 `FakeModelClient` 与循环编排成本翻倍，而给 `complete()` 加可选回调对既有调用方零破坏。

### D2. 多步运行中的流式归约与防闪烁（`core` + `worker` + `web`）
- **决策**：
  - `runAgentLoop` 每次进入模型调用前触发可选 `onModelTurnStart?.(turnIndex)`（递增 `1, 2, …`，同一轮次重试时复用或递增并由前端按新轮次覆写未提交缓冲），并将 `onTextDelta` / `onReasoningDelta` 透传给 `modelClient.complete`。
  - 模型调用结束后，`model_call` 步骤的 `output` 持久化 `{ content, toolCalls, ...(reasoning ? { reasoning } : {}) }`。
  - Worker 新增内存总线 `RunStreamHub`（`Map<runId, RunLiveState>`）：维护当前进行中轮次的 `turn`、`reasoningBuf`、`textBuf` 与订阅者集合；流式回调实时向订阅者广播 `reasoning_delta { text, turn }` 与 `delta { text, turn }`，并在每步落库/状态变更后发出 `db_change` 信号唤醒 SSE 立即推送 `step` / `status`。
  - `apps/worker/src/stream.ts` 先订阅 `RunStreamHub` 再查 DB（避免竞态丢事件）：先推送已落库的 `step` 与 `status`，若运行未结束且内存存在尚未落库的 `reasoningBuf` / `textBuf` 则补发一次当前缓冲再接实时流；若运行已结束且客户端未收到过实时 `delta` 则保留原有「补发一次完整 `final_output`」的兼容行为；同时保留 250ms 兜底轮询以捕捉由 `apps/web` 直接写入的审批状态变更（`approveRun` / `rejectRun`），并在 `req.on("close")` 时清理订阅。
  - 前端 `chat-model.ts`：`AssistantState` 增加 `liveTurn`、`liveReasoning`、`liveText`。渲染时把已落库 `steps` 中的 `model_call.output.reasoning` 与（当 `liveTurn` 尚未落库进 `steps` 时的）`liveReasoning` 合并显示；思考区块在收到 `reasoning_delta` 时展开，收到同轮 `delta` 或进入终态后自动收起，支持手动展开/收起；多步工具调用时第一轮的临时输出在下一轮开始或落库后不会错误拼接到最终回答中。
- **备选方案**：每次收到 token 就写 Postgres 或建 Redis Pub/Sub。写库过于频繁且放大锁竞争；引入 Redis 违背自托管极简架构。单进程内存总线 + DB 兜底轮询是最小完备方案（见风险条目）。

### D3. 数据库变更与旧数据兼容（`packages/db`）
- **决策**：新增迁移 `0002_chat_sessions_and_api_key_enc.sql`：
  1. `agents` 新增可空列 `api_key_enc text`。签发/重置 API key 时同时写入 `api_key_hash`（SHA-256，维持 `resolveAgentByApiKey` 索引查询 + `timingSafeEqual` 不变）与 `api_key_enc`（`cipherFromEnv().encrypt(apiKey)`）。
  2. 启用既有 `conversations` 表并扩展字段：`title text NOT NULL DEFAULT ''`、`mode text NOT NULL DEFAULT 'chat'`（约束 `in ('chat','playground')`）、`deleted_at timestamptz`、索引 `(agent_id, updated_at desc)`。
  3. 迁移内执行幂等回填：把 `runs` 中 `session_id IS NOT NULL AND mode IN ('chat', 'playground')` 按 `(session_id, agent_id)` 聚合插入 `conversations`（`ON CONFLICT (id) DO NOTHING`），`title` 取最早一条用户消息去换行后前 40 字。
  4. 软删除会话仅更新 `conversations.deleted_at = now()`，不删 `runs` 与 `run_steps`；消息历史仍由 `runs` 按 `session_id + agent_id` 顺序派生，保证「运行记录」与「会话记录」单一事实来源。
- **备选方案**：新建 `chat_sessions` 表并删除 `conversations` 表，或由 `runs` 实时 `GROUP BY` 不存会话表。实时聚合无法支持软删除与持久化标题；复用既有空表 `conversations` 改动最小。

### D4. 对话工作区统一与移除独立 Playground（`apps/web`）
- **决策**：
  - 抽取共享工作区 `apps/web/src/components/chat/`（`chat-workspace.tsx`、`agent-chat-dialog.tsx`、`chat-message.tsx`、`process-panel.tsx`、`approval-card.tsx`），弹窗与可选全屏路由 `/agents/[id]/chat` 共用，不再维护第二套聊天代码。
  - `POST /api/agents/[id]/chat/runs` 扩展可选入参 `target?: "production" | "draft" | number`（缺省 `"production"` 向后兼容）：
    - `"production"`：绑定当前生产版本，`mode = "chat"`，未发布返回 409；
    - `"draft"`：生成草稿即时快照，`mode = "playground"`；
    - `number`（指定版本号）：按指定版本执行，`mode = "playground"`（不计入正式指标）。
    - 发起运行且带 `sessionId` 时自动 `upsertConversation`。
  - 弹窗内顶栏提供目标选择器（shadcn `Select`）：已发布智能体默认选「生产版本（vN）」，未发布智能体默认选「草稿」；用户可随时切换目标调试。
  - 弹窗关闭时若无未完成流式请求则正常关闭（有运行中的任务也不强制阻断，后端继续完成，重开弹窗从左侧历史会话即可续接查看）。
  - 移除独立 Playground 控制台：`apps/web/src/app/(app)/playground/page.tsx` 改为服务端 `redirect("/agents")`，删除 `playground-console.tsx`；侧边栏 `nav-links.tsx` 移除「Playground」，新增「会话记录」（`/sessions`）；`labels.ts` 中 `runModeLabel("playground")` 展示为「调试」。
  - `apps/web/src/app/(chat)/agents/[id]/chat/page.tsx` 保留为极轻全屏包装（允许已发布或草稿智能体访问），复用 `ChatWorkspace`。

### D5. 会话管理接口与页面（`apps/web`）
- **决策**：
  - 新增 `apps/web/src/lib/server/sessions.ts` 及路由：
    - `GET /api/sessions?agentId=&q=`：列举未软删除的会话（附带所属智能体名、运行轮数、模式、最近活跃时间），按 `updated_at DESC` 排序。
    - `GET /api/sessions/[id]`：返回会话元数据、所属智能体摘要（含 `productionVersionId` 与版本列表）及该会话全部 `runs`（按 `created_at ASC`）连同各自 `steps`（一次查询，避免前端 N+1）。
    - `DELETE /api/sessions/[id]`：软删除会话，返回 204（不存在返回 404）。
  - 后台 `/sessions` 页采用左侧会话列表（带智能体下拉筛选 + 关键词搜索框）+ 右侧选中会话完整回放区（复用 `ChatMessageView` 只读展示思考与步骤过程，顶栏提供「继续对话」按钮弹出 `AgentChatDialog` 与「删除」走 `AlertDialog`）。

### D6. 智能体卡片操作收口与 API key 弹窗（`apps/web`）
- **决策**：
  - 智能体卡片保留标题行与介绍间的 `<Separator className="col-span-full my-1" />`，`CardFooter` 放「使用 / 调试」「发布」「API key」三个按钮（`flex flex-wrap gap-2` 防窄屏溢出）。
  - 列表页服务端一次查询全部智能体及其 `agent_versions` 摘要（版本号、是否生产），按 `agentId` 分组传给卡片客户端组件，避免打开弹窗时额外发版本列表请求。
  - 新增 `GET /api/agents/[id]/api-key` 返回 `{ hasApiKey, viewable, apiKey }`（仅登录后可用，未签发 `hasApiKey: false`，旧 key 仅有哈希时 `viewable: false`，新签发/重置后解密返回原文，前端默认以掩码展示，点击眼睛图标切换明文、点击复制按钮写入剪贴板并 `toast.success`，点击「重置 API key」经 `AlertDialog` 二次确认调用 `POST /api/agents/[id]/api-key`）。
  - 详情页 `apps/web/src/app/(app)/agents/[id]/page.tsx` 移除「API key」区块、`PublishButton` 与「使用」链接，只留草稿配置编辑表单和版本历史/回滚表格。

### D7. 桩模型与 e2e 流式适配
- **决策**：升级 `packages/stub-model/src/server.ts`，当请求体 `stream === true` 时以 `text/event-stream` 按 OpenAI `chat.completion.chunk` 格式分片推送（支持脚本指定 `reasoning`、`chunks` 与 `chunkDelayMs`，最后附带 `usage` chunk 与 `data: [DONE]`）；抽取一份精简的 SSE 构造辅助函数供 `apps/web/e2e/` 中自建桩模型复用，确保所有 e2e 桩模型与真实流式协议一致。

## Risks / Trade-offs

- **[单进程内存流式总线不支持多 worker 水平扩展]** → 当前自托管架构均为单 worker；若未来扩展多 worker 副本，需把 `RunStreamHub` 替换为 Postgres `LISTEN/NOTIFY` 或 Redis Pub/Sub（代码中以 `shortcut:` 注释标明升级边界）；即便跨进程，当前 250ms DB 兜底轮询仍保证不丢步骤与终态结果。
- **[不同上游模型思考字段差异]** → AI SDK 7 的 `@ai-sdk/openai-compatible` 已解析 `reasoning_content` / `reasoning`、`@ai-sdk/anthropic` 已解析 thinking block；若个别自托管网关把思考内容包在正文 `<think>...</think>` 标签中，本版不做正则拆标签（按 SDK 标准字段处理），待实测目标模型（如智谱 `glm-5.4`）后再决定是否启用 `extractReasoningMiddleware`。
- **[API key 改为可查看扩大了登录态暴露面]** → 遵循现有权限模型（登录后共享智能体管理权限），使用与供应商/工具凭证一致的 `MASTER_KEY` 加密落库，界面默认掩码不自动明文展示，且不在列表中直接吐出明文（仅点开弹窗按需请求 `GET /api/agents/[id]/api-key`）。
- **[旧 key 无法还原原文]** → 迁移前已签发的 key 库内仅有 SHA-256，无法反解；弹窗明确提示「早期签发的 key 无法查看原文，请重置后查看」，不伪造或静默清空旧 key，确保既有外部调用不中断。
- **[设计文档冲突]** → `docs/superpowers/specs/2026-12-08-agent-hosting-platform-design.md`（5.4/5.5）与 `2026-12-09-agent-chat-page-design.md` 原先包含独立 Playground 与「不做流式/历史列表」条目，实施前第一项任务即同步修订设计文档与 `apps/web/docs/ui-patterns.md`。

## Migration Plan

1. 修订设计文档与 `apps/web/docs/ui-patterns.md` 使其与本方案一致。
2. 对本机 Postgres（及测试库）执行 `0002_chat_sessions_and_api_key_enc.sql` 迁移（增列 + 扩展 `conversations` + 幂等回填历史会话）。迁移完全向前兼容，不删既有列，回滚只需保留新增列/表不读即可，不丢运行与旧 API key 数据。
3. 一次性实施全仓代码变更后，本地直接运行 `typecheck`、全量 `vitest`、本地 Playwright e2e（含流式/思考/弹窗/会话/卡片操作/a11y）与受影响页面视觉基线更新，最后本地直接启动 `worker` + `web` 验证。
