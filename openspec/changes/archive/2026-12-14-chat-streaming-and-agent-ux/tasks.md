# Tasks

## 1. 设计文档同步

- [x] 1.1 修订平台总设计 `docs/superpowers/specs/2026-12-08-agent-hosting-platform-design.md`（5.4 移除独立 Playground、改为对话弹窗与草稿/版本切换调试、API key 可查看；5.5 SSE 含思考增量与内部会话接口）；核对全文不再把 Playground 当独立页面描述
- [x] 1.2 修订聊天页设计 `docs/superpowers/specs/2026-12-09-agent-chat-page-design.md`（非目标里的流式、历史会话列表改由本变更承接；反目标中「删掉 Playground」更新为已合并；第 6/7 节补充本变更裁定）；核对不再与新方案冲突
- [x] 1.3 `apps/web/docs/ui-patterns.md` 补充三条约定（大号工作区弹窗、密钥查看弹窗、卡片操作按钮组）；跑 `pnpm --filter @agent-base/web exec vitest run tests/ui-conventions.test.ts` 确认闸门测试仍通过

## 2. 数据库迁移与核心流式化（db / core / stub）

- [x] 2.1 新增迁移 `packages/db/migrations/0002_chat_sessions_and_api_key_enc.sql`，更新 `schema.ts` 与 drizzle 快照（`agents.api_key_enc`；`conversations` 增加 `title`、`mode`、`deleted_at` 与索引；从带 `session_id` 的历史运行幂等回填会话）；新增 `packages/db/tests/migration.test.ts`（临时库应用全部迁移后断言新列、CHECK 与索引存在，且旧的带会话运行被回填）；先跑确认失败，实现后通过
- [x] 2.2 `packages/core`：`model-client.ts` 的 `CompleteInput` 增加可选 `onTextDelta` / `onReasoningDelta`，`ModelTurn` 增加 `reasoning`；`ai-sdk-model-client.ts` 改用 `streamText` + `fullStream`（text / reasoning 增量回调、`error` part 转为 `ModelError`、流结束组装 `ModelTurn`）；新增 `packages/core/tests/ai-sdk-model-client.test.ts`（本地 OpenAI 兼容 SSE 桩：逐块回调顺序、最终 `ModelTurn`、`reasoning` 拼接、HTTP 400/500 分类）；先红后绿
- [x] 2.3 `packages/stub-model/src/server.ts` 在请求 `stream: true` 时返回 OpenAI SSE 分块（脚本可指定 `reasoning`、`chunks`、`chunkDelayMs`，末尾 usage 与 `[DONE]`）；`packages/stub-model/tests/stub.test.ts` 增加流式断言；先红后绿
- [x] 2.4 `packages/core/src/agent-loop.ts` 透传流式回调、新增 `onModelTurnStart`，并把 `reasoning` 写入 `model_call` 步骤的 `output`；单测（FakeModelClient 在 `complete` 内触发 `onTextDelta("a")` / `onReasoningDelta("b")` → 回调序列 `turn-start:1, text:a, reasoning:b`，且 `model_call.output.reasoning === "b"`）；先红后绿

## 3. Worker 实时事件与 SSE 融合

- [x] 3.1 新增 `apps/worker/src/run-stream-hub.ts`（每个运行的进行中轮次、思考/正文缓冲、订阅广播、缓冲补发）；`runner.ts` 把流式回调接到 hub；单测 `apps/worker/tests/run-stream-hub.test.ts`（回调 → 订阅者按序收到 `reasoning_delta` / `delta`；后订阅者收到缓冲补发；取消订阅后不再收到）
- [x] 3.2 `apps/worker/src/stream.ts` 改为先订阅 hub 再查库：先推已落库步骤与状态、补发缓冲、接实时增量，保留 250ms 兜底轮询（捕捉审批等由 web 写入的状态变更）与终态后 `final_output` 兼容补发，连接关闭清理订阅；单测 `apps/worker/tests/stream.test.ts`（连本地库：进行中运行先收到已落库步骤 + 缓冲增量再收实时增量；终态后一次性收到全部事件并关闭；订阅已结束运行立即结束）；先红后绿

## 4. Web 服务端：对话目标、会话与 API key

- [x] 4.1 `lib/server/runs.ts` 的 `startChatRun` 支持 `target: "production" | "draft" | <版本号>`（缺省生产、`mode` 按目标取 `chat` / `playground`，未发布 409、版本不存在 404），`startPlaygroundRun` 并入后删除；`tests/chat-run.test.ts` / `tests/playground-run.test.ts` 合并改写为对话发起测试；先红后绿
- [x] 4.2 新增 `lib/server/sessions.ts` 与路由 `api/sessions`（列表：按智能体与关键词筛选、含所属智能体名/轮数/模式/最近活跃）、`api/sessions/[id]`（详情：元数据 + 全部运行及步骤；`DELETE` 软删除，不存在 404）；发起带 `sessionId` 的对话运行时 upsert 会话；`tests/sessions.test.ts` 覆盖列表排序/筛选、详情、软删除后运行仍可查；先红后绿
- [x] 4.3 `lib/server/agents.ts`：签发/重置同时写 `api_key_enc`，新增读取函数；`api/agents/[id]/api-key/route.ts` 增加 `GET`（返回 `hasApiKey` / `viewable` / `apiKey`，旧 key 仅哈希时 `viewable: false`）；`tests/agents-api-key.test.ts`（签发后可读回原文、鉴权仍走哈希、仅哈希旧 key `viewable: false`、重置后旧 key 失效且新 key 可查看）；先红后绿

## 5. Web 前端：统一对话工作区（流式 + 思考 + 会话栏）

- [x] 5.1 抽出 `src/components/chat/`（`chat-workspace.tsx`、`chat-message.tsx`、`process-panel.tsx`、`approval-card.tsx`、`reasoning-box.tsx`），`use-chat-run.ts` 支持目标选择（生产/草稿/版本）并把 URL 会话参数改为由调用方注入；`tests/chat-model.test.ts` 增加：`reasoning_delta` 累积、同轮 `delta` 到达后思考折叠、多轮（`turn` 变化）时上一轮缓冲不混入正文、历史步骤 `reasoning` 还原；先红后绿
- [x] 5.2 对话弹窗 `agent-chat-dialog.tsx`（大号 Dialog、窄屏全屏、顶栏目标选择器、左侧历史会话栏：新建/切换/删除）；`/agents/[id]/chat` 全屏路由复用同一工作区；删除 `(app)/playground/` 独立页（改为 `redirect("/agents")`）与 `playground-console.tsx`，更新 `nav-links.tsx`（移除 Playground、新增「会话记录」）与 `labels.ts`（playground → 「调试」）；`e2e/chat.spec.ts` 改为弹窗内断言流式正文先于终态出现、思考区出现并自动折叠、刷新后还原、草稿/版本切换后的 mode 正确；`e2e/playground.spec.ts` 改写为 `/playground` 重定向断言并入 `shell.spec.ts` 后删除；先红后绿

## 6. Web 前端：会话记录页与智能体卡片操作

- [x] 6.1 新增 `(app)/sessions/page.tsx`（智能体筛选 + 关键词搜索 + 会话列表 + 右侧完整回放 + 继续对话/删除）；`e2e/sessions.spec.ts` 覆盖：列表按最近活跃排序、筛选与搜索、查看含思考的多轮回放、继续对话打开弹窗并沿用会话、删除后列表消失但运行记录仍在；先红后绿
- [x] 6.2 智能体列表卡片：保留分割线，底部三个按钮「使用/调试」「发布」「API key」；发布直发 + toast；新增 `api-key-dialog.tsx`（掩码/明文切换、复制、确认重置、旧 key 不可查看提示）；`e2e/agents.spec.ts` 增加：卡片发布成功并更新徽标、API key 生成→关闭→重开可查看→复制→重置，详情页不再有「发布」「使用」「API key」；先红后绿
- [x] 6.3 运行详情页 `model_call` 步骤展示 `reasoning`；更新 `a11y.spec.ts`（移除 `/playground`、加入 `/sessions`）与 `ui-design-system.spec.ts` 中受影响断言；先红后绿

## 7. 收尾验证

- [x] 7.1 全仓 `pnpm typecheck` 与 `pnpm test` 全绿
- [x] 7.2 本地启动 Postgres（现有 5432 实例）+ `worker` + `web` 开发服务器跑全量 Playwright e2e 全绿，更新受影响的视觉基线（agents、chat、新增 sessions、移除 playground）
- [x] 7.3 README 与 `apps/web/docs/ui-patterns.md` 核对与新行为一致（侧边栏栏目、对话入口、API key 查看说明）
