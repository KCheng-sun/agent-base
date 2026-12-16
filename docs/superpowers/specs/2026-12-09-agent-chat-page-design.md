# 智能体「使用」聊天页 — 设计文档

> 隶属：[平台总设计](./2026-12-08-agent-hosting-platform-design.md) 的 Phase 1 补充。本文记录 2026-12-09 与用户讨论后的结论；标注「我的决定」的是我替用户定的，用户可否决。

## 1. 意图

Phase 1 闭环（配置 → 运行 → 追踪）已经打通，但已发布的智能体只有两个使用入口：API key 调用（面向程序）和 Playground（面向配置者，默认跑草稿、要选版本）。登录用户没有一个「直接用」的地方。

本变更给已发布的智能体加一个「使用」入口：打开**独立聊天页**，与**生产版本**对话。过程中能看到它做了什么（思考、调用工具、等待审批），敏感操作就地批准，不需要跳去运行记录页。

为什么是现在：没有「使用」入口，Phase 1 的闭环对不写代码的人不可见。

## 2. 目标 / 非目标 / 反目标

### 目标

1. 已发布的智能体，详情页出现「使用」按钮，进入 `/agents/{id}/chat`；列表卡片上同样可点。
2. 聊天页只跑生产版本。发布或回滚后，下一条消息用新的生产版本；单次运行内固定。
3. 过程可见（步骤级）：每条回答上方有可折叠的「过程」面板——思考 / 调用工具 / 工具返回 / 完成，带模型名、耗时、token，可展开看内容与参数；运行中也实时更新。
4. 敏感工具：对话流里出现审批卡片（工具名 + 参数），批准 / 拒绝后运行继续，对话在同一页完成。
5. 刷新不丢：网址里带会话 id，重新打开按历史运行还原；进行中的运行自动接回事件流。
6. 回答按 Markdown 渲染（列表、表格、代码块），XSS 安全。

### 非目标

- **逐字流式输出**（迭代项 B，见第 9 节）——**2026-12-12 起已实现，见第 10 节**。
- 左侧历史会话列表与会话删除——**2026-12-12 起已实现（见第 10 节）**；会话重命名、分享或公开链接、匿名访问仍不做。
- 其余后台页面换壳。
- 会话按用户隔离：Phase 1 的运行与 Playground 本来就不按用户隔离，聊天页沿用现状（登录用户共享）。

### 反目标

- 聊天页跑的是草稿——看起来能用，实际上线的不是它。
- 把 Playground 删掉或改造成聊天页——调试要选草稿 / 版本，是另一个场景。（**2026-12-12 修订**：独立 Playground 页面已删除，调试由对话弹窗顶栏切换「草稿 / 版本」承接，见第 10 节。）
- 引入一个要迁就其消息模型的聊天运行时，过程面板和审批卡片反而跟库较劲。

## 3. 约束

- 事件流只有步骤级：`step {seq, type}`、`delta {text}`（终稿一次性下发）、`status {status}`；进入终态后流关闭；`waiting_approval` 期间流保持打开。接口 `GET /v1/runs/{id}/events` 已接受会话 Cookie。（**2026-12-12 起**：`delta {text, turn}` 与 `reasoning_delta {text, turn}` 在模型生成期间逐块实时下发，终态后仍保留一次性补发。）
- 会话历史由 worker 按 `session_id` 从同一智能体已成功的运行推导（`runner.ts`），前端只负责每次带同一个 `sessionId`。
- `run_steps` 只有 `type` 列；步骤内容来自 `GET /api/runs/{id}`（`{run, steps}`，`run.pendingApproval.toolCalls`）。步骤形状：`model_call` 的 `output` 为 `{ content, toolCalls: [{ id, name, args }] }`；`tool_call` 的 `input` 为 `{ name, args }`、`output` 为 null；`tool_result` 的 `input` 同上，`output` 为工具结果、耗时记在这一步。
- 敏感工具的步骤形状：触发审批时写一条 `tool_call`（`output: null`，闸门）；批准后 worker 再次领取，再写一条**同名同参**的 `tool_call`，然后 `tool_result`。拒绝则运行以 `approval_rejected` 结束，只留闸门那一条。
- web 包没有 jsdom / testing-library：组件里的事件处理与归并逻辑必须放进纯模块（node 环境 vitest 可测），界面用 Playwright e2e 验证。
- 现有 shadcn 组件只有 button / card / input / label，其余用 `pnpm shadcn add` 添加。

## 4. 方案比较

| 方案 | 做法 | 取舍 |
| --- | --- | --- |
| **一（已选）** | shadcn/ui 基座 + 自写聊天组件 + streamdown 渲染 Markdown；一个 hook 封装「发起运行 → 读事件流 → 取详情」 | 与 Vercel ai-chatbot 模板同一套；过程面板、审批卡片完全可控；只新增 1 个依赖；聊天组件约五六百行自己写 |
| 二 | assistant-ui 组件库，用 ExternalStoreRuntime 适配我们的流 | 线程、输入框、Markdown 开箱即得；但要把步骤级事件映射成它的消息模型，样式 token 要接进 globals.css，0.x 版本 API 变动频繁，过程面板与审批卡片得按它的扩展点改 |
| 三 | AI SDK 的 `useChat`，web 层写一个把 worker SSE 翻译成 UI message stream 的路由 | 有现成的客户端流式与工具状态；但要维护一个协议翻译层，审批要伪装成「客户端工具批准」，web 层被 AI SDK 传输协议绑死 |

选一：我们的事件流是自定义的且只有步骤级，真正需要「成熟库」的只有 Markdown；shadcn 已在项目里，外观与现有后台一致。

## 5. 设计

### 5.1 入口

- 智能体详情页：版本区「发布」旁加「使用」，仅 `productionVersionId` 非空时显示，链接 `/agents/{id}/chat`。（**2026-12-12 起**：详情页不再放「使用」「发布」「API key」，这三个操作集中在列表卡片；卡片点「使用」打开模态对话弹窗，见第 10 节。）
- 智能体列表卡片：已发布的加「使用」链接。

### 5.2 路由与页面

- `apps/web/src/app/(chat)/agents/[id]/chat/page.tsx`（服务端组件）：`getAgent` + `listVersions`，取 `isProduction` 的版本号；智能体不存在 → `notFound()`；没有生产版本 → 重定向回 `/agents/{id}`。渲染 `<ChatConsole>`。
- 路由组 `(chat)`：独立整屏布局，不带后台顶栏。页面自带一行头部：`← {智能体名}`（回详情页）· `生产版本 v{n}` · 「新对话」。
- 会话 id 放在网址 `?session=<uuid>`：没有会话时，首条消息发出前生成并 `router.replace` 写进网址；「新对话」= 去掉 `?session`。
- 登录保护沿用 `proxy.ts`（非公开路径未登录 → `/login`），无需新增。

```
┌──────────────────────────────────────────────┐
│ ← 示例智能体   生产版本 v3            [新对话] │
├──────────────────────────────────────────────┤
│                               ┌────────────┐ │
│                               │ 现在几点？ │ │
│                               └────────────┘ │
│  ┌─────────────────────────────────────────┐ │
│  │ ▸ 过程 · 5 步 · 5.3s  ✓                 │ │
│  ├─────────────────────────────────────────┤ │
│  │ 现在是 2026-12-09 11:23。               │ │
│  └─────────────────────────────────────────┘ │
│  ⚠ 需要批准：notify({ "message": "…" })      │
│                              [批准] [拒绝]   │
├──────────────────────────────────────────────┤
│ │ 输入消息…                        [发送]   │ │
└──────────────────────────────────────────────┘
```

### 5.3 发起运行（服务端）

- `lib/server/invocation.ts`：把 `startExternalRun` 里「指定版本或生产版本 → `versionId` + `policy`」的解析抽成 `resolveRunTarget(agentId, version?)`，`startExternalRun` 与新函数共用。
- `lib/server/runs.ts` 新增 `startChatRun({ agentId, message, sessionId })`：解析生产版本，`mode = "chat"`，`session_id` 落库；未发布 → `{ error: "no_version" }`。
- 新路由 `POST /api/agents/{id}/chat/runs`，body `{ message, sessionId }`：201 `{ runId }`；400 `message` 为空；404 智能体不存在；409「智能体没有已发布版本，无法发起运行」。
- `listRuns` 的过滤增加 `sessionId`（`GET /api/runs?agentId=&sessionId=&mode=`），用于还原对话。返回项已含 `id / status / input / finalOutput / failureReason / createdAt`，够用。

### 5.4 运行 mode 与指标（我的决定）

- `runs.mode` 增加取值 `chat`。它和 `api` 一样是正式版本的真实使用，Playground 仍排除。
- 指标口径从 `mode = 'api'` 改为 `mode in ('api', 'chat')`；运行记录页的 mode 筛选加 `chat`，标题改为「指标（只统计 api / chat）」。
- 运行记录里的 mode 直接显示原值，不另做映射。

### 5.5 前端结构

```
apps/web/src/app/(chat)/agents/[id]/chat/
  page.tsx            服务端：取智能体与生产版本
  chat-console.tsx    客户端：会话状态、消息列表、输入框、自动滚动
  chat-message.tsx    气泡：用户（纯文本）/ 助手（streamdown）
  process-panel.tsx   「过程」折叠面板
  approval-card.tsx   敏感工具审批卡片
apps/web/src/lib/
  run-events.ts       readRunEvents(response, onEvent)：SSE 解析，从 Playground 抽出，Playground 改用
  chat-model.ts       纯函数：步骤 → 过程项、事件 → 消息状态、历史运行 → 消息
  use-chat-run.ts     hook：发送、开流、审批、恢复
```

**每条助手消息的状态**

```ts
{ runId: string;
  phase: "running" | "waiting_approval" | "done" | "failed";
  text: string;                 // 来自 delta；失败时为空
  steps: RunStepItem[];         // 来自 GET /api/runs/{id}
  pendingApproval: PendingApprovalView | null;
  failureReason: string | null;
  error: string | null }        // 请求或网络层面的错误
```

**流程**

1. 发送：追加用户气泡和一条 `running` 的助手消息 → `POST /api/agents/{id}/chat/runs` → 拿到 `runId` → `GET /v1/runs/{runId}/events`。
2. 事件：每收到一个 `step` 或 `status` 事件就 `GET /api/runs/{runId}` 刷新 `steps`（一次运行最多几十步，开销可忽略；这样运行中也能显示工具名、参数和耗时；请求按次序编号，只应用最新一次的结果，避免乱序覆盖）；`status` 为 `waiting_approval` 时同一份详情里的 `pendingApproval` 驱动审批卡片；`delta` 写入 `text`；流结束 → 再取一次详情 → `done` 或 `failed`。
3. 审批：卡片调 `POST /api/runs/{runId}/approve | reject`。流一直开着，后续步骤照常到达。批准后卡片变成一行「已批准，继续执行」；拒绝后运行失败，助手消息显示「已拒绝执行 {工具名}」。
4. 恢复：带 `?session` 进入 → `GET /api/runs?agentId&sessionId&mode=chat` → 按创建时间正序还原为消息对；末尾若有非终态的运行，重新开流接上（流会从头重放步骤与当前状态）。
5. 运行中的状态行取最后一步的类型：`model_call` → 「思考中…」，`tool_call` / `tool_result` → 「调用工具 {name}…」，没有步骤 → 「思考中…」。完成后折叠面板标题为「过程 · N 步 · X 秒」。
6. 有运行未到终态时输入框禁用，一次只有一个运行。

**过程面板的规则（`chat-model.ts`）**

- `model_call` → 「思考」：`{model} · {durationMs}ms · {tokens.totalTokens} tokens`；展开显示模型的文字内容和它发起的工具调用；`content` 为空时只列工具调用。
- `tool_call` → 「调用工具 {name}」：展开显示参数。紧邻的下一条若是同名同参的 `tool_call`，合并为一条并标注「敏感 · 已批准」；合并后那条的耗时与输出取随后的 `tool_result`。
- `tool_result` → 「工具返回」：展开显示输出。它已并入前面的工具项时不单列。
- `final` 单列为「最终回答」：最后一轮的思考与回答分开（思考节点只留推理与工具调用，正文清空；回答自身是一个绿色节点，连线标「给出回答」，不带「从此处重跑」）。运行记录的流程图 / 列表视图与此同口径（core 的 `buildProcessTree`）。
- 闸门那一条之后没有同名 `tool_call`：运行是 `waiting_approval` → 「等待批准」；`failed` 且原因 `approval_rejected` → 「已拒绝」。
- 步骤带 `error` 的显示错误。
- 面板里的长文本限制高度（`max-h-64` 内滚动）。

### 5.6 样式

- 用户气泡右对齐、主色底；助手消息左对齐、无边框，宽度 `max-w-3xl` 居中；输入框吸底，Enter 发送、Shift+Enter 换行；新内容自动滚到底。
- 组件：shadcn `button` `textarea` `scroll-area` `tooltip` `badge` + lucide 图标。
- Markdown：`streamdown`（默认即 hardened，GFM 开启）。依赖只加这一个。
- 无障碍：审批区 `role="region" aria-label="待批准操作"`；运行状态行 `aria-live="polite"`；按钮都有文字。

### 5.7 测试

- 服务端（`tests/chat-run.test.ts`）：发起的运行 `mode = chat` 且钉住生产版本（发布后改草稿，运行仍按生产快照执行）；未发布 409；`sessionId` 落库；`listRuns` 按 `sessionId` 过滤。
- 指标（`tests/runs.test.ts` 追加）：`api` 与 `chat` 都计入，`playground` 排除。
- 纯函数（`tests/chat-model.test.ts`、`tests/run-events.test.ts`）：合并敏感工具的两步、各类型的标签、拒绝 / 等待的判定、历史运行还原为消息（正序、失败带原因）、SSE 分片解析（半个事件跨 chunk）。
- e2e（`e2e/chat.spec.ts`，沿用 `playground.spec.ts` 的真实 worker + 桩模型）：① 登录 → 智能体详情 →「使用」→ 发送 → 看到过程步骤与回答 → 刷新后对话仍在；② 敏感工具 → 审批卡片 → 批准 → 回答出现。

## 6. 对既有文档的修订

- 平台总设计 5.2：`mode` 增加 `chat`，计入生产指标的改为 `api` 与 `chat`；5.4 增加一句「使用」聊天页；5.5 内部接口补 `POST /api/agents/{id}/chat/runs`。
- OpenSpec：`agent-runtime` 的「运行 mode」要求、`run-tracing` 的「运行列表指标」要求改为 MODIFIED；新增能力 `agent-chat`。

## 7. 我的决定（用户可否决）

- 聊天运行记为新 mode `chat`，指标与 `api` 一起算。理由：它是正式版本的真实使用，标成 `api` 会误导排查，并进 `playground` 又会漏掉真实流量。
- 不做左侧历史会话列表：会话只靠网址保存。要做约半天，接口是按 `session_id` 聚合运行。（**2026-12-12 已做**，见第 10 节。）
- 独立布局不带后台顶栏，与讨论时的线框图一致。
- 每个步骤事件触发一次详情请求，而不是扩充 SSE 的 `step` 事件：不动 worker 和事件协议，进行中也能看到工具名。

## 8. 留给建造者

- `?session` 的读取方式（服务端 `searchParams` 传入或客户端 `useSearchParams`）；注意客户端用 `useSearchParams` 要有 Suspense 边界。
- `chat-model.ts` 与 hook 的具体切分，只要事件 → 状态的逻辑是纯函数且有单测。
- 面板里各类型的图标、气泡时间戳的格式、空对话时的欢迎语。
- streamdown 的样式接入方式与代码块外观。
- e2e 用例里桩模型的脚本内容。

## 9. 后续迭代

- **B. 逐字流式输出**：核心循环产生文本增量 → worker 落库并经事件流下发 → 聊天页逐字追加。协议里的 `delta` 事件和 hook 的 `text` 累加逻辑已经为此留好位置；streamdown 的 `remend` 能渲染不完整的 Markdown。——**2026-12-12 已实现**。
- 历史会话列表（若需要）。——**2026-12-12 已实现**。

## 10. 2026-12-12 修订（OpenSpec 变更 `chat-streaming-and-agent-ux`）

以下结论取代上文与之冲突的描述；细节见 `openspec/changes/chat-streaming-and-agent-ux/`（proposal / specs / design）。

- **真流式**：模型客户端改用 AI SDK `streamText`，worker 增加进程内实时事件总线，`GET /v1/runs/{id}/events` 在模型生成期间逐块推送 `delta {text, turn}`（正文）与 `reasoning_delta {text, turn}`（思考）；已落库步骤与状态照常推送，终态后仍对从未收到实时增量的订阅者一次性补发最终输出。
- **思考过程**：模型返回的 reasoning（OpenAI 兼容 `reasoning_content`、Anthropic thinking 等，经 SDK 标准 `reasoning-delta`）实时展示在回答上方的「思考过程」折叠区（思考时展开、出正文后收起），并持久化在 `model_call` 步骤的 `output.reasoning`，历史会话与运行详情可回看。
- **对话入口改为弹窗**：列表卡片「使用」（已发布，默认生产版本，`mode = chat`）或「调试」（草稿）打开大号模态对话弹窗，顶栏可切换「生产版本 / 草稿 / 任一历史版本」（后两者 `mode = playground`）。独立 Playground 页面与侧边栏项删除，`/playground` 重定向到 `/agents`；`/agents/{id}/chat` 保留为复用同一工作区的全屏入口。
- **会话管理**：启用 `conversations` 表（标题、模式、软删除；历史运行自动回填）。对话弹窗左侧是该智能体的历史会话栏（新建 / 切换续聊 / 删除）；后台新增「会话记录」页（按智能体筛选、关键词搜索、完整回放、继续对话、删除）。删除会话只做软删除，运行记录保留。
- **卡片与详情分工**：卡片承载「使用 / 调试」「发布」「API key」；详情页只留草稿配置编辑与版本历史 / 回滚。API key 原文以 `MASTER_KEY` 加密保存，弹窗内掩码查看、切换明文、复制、确认重置；迁移前仅存哈希的旧 key 无法查看原文，需重置一次。
- **运行记录里的 mode 文案**：`chat` 显示「对话」，`playground` 显示「调试」。
