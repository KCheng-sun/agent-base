# Design: agent-hosting-iteration-2

## Context

动机见 `proposal.md`，完整设计与取舍见权威设计文档 `docs/superpowers/specs/2026-12-14-iteration-2-design.md`（下称「设计文档」）。这里汇总跨模块的架构边界、表结构、迁移与回滚策略。

现有架构约束：

- 单机 Docker Compose，Postgres 16 为唯一持久层与队列（`runs` + `FOR UPDATE SKIP LOCKED`），不引入新基础设施。
- `packages/core` 无外部依赖，放纯逻辑；`packages/db` 放 schema、迁移与共用查询；`apps/worker` 跑规划循环与后台扫描；`apps/web` 提供页面与内部 API。
- `apps/web/docs/ui-patterns.md` 规定交互模式与组件选择；不引入图表库或图形画布库。

## Goals / Non-Goals

**Goals:**

- 复用阶段 1 的运行队列、规划循环、崩溃恢复与过程面板，只做增量扩展。
- 评测、告警、子智能体、节点重跑、流程图、摘要压缩六条线之间数据口径唯一（共享 `computeRunMetrics`、共享 `processTree`、共享配置装配函数）。
- 每项能力可单独验证、无真模型也能在 CI 与 `compose up` 下通过桩模型端到端运行。

**Non-Goals:**

- 邮件告警（留待后续）。
- 重跑时编辑工具参数（阶段 3）。
- 人工打分、非 LLM 打分器、图形 DAG 画布、长期记忆与存储钩子。
- 子运行审批通过后自动续跑父运行（留待阶段 3 审批收件箱）。

## Decisions

### D1. 表结构与共享指标（`packages/db`）

新增 7 张表与 `runs` / `conversations` 增量列，单份迁移 `0003_iteration_2.sql`：

- `datasets (id, name, description, created_at, updated_at)`
- `dataset_cases (id, dataset_id → datasets, input, expected, created_at)`
- `evaluations (id, name, kind ∈ {offline, online}, agent_id, agent_version_id, dataset_id, judge_model_json, rubric, sample_rate, status ∈ {running, completed, active, paused}, created_at, finished_at)`；部分唯一索引 `(agent_id) WHERE kind = 'online' AND status = 'active'`，保证每智能体至多一条 active 在线配置。
- `evaluation_scores (id, evaluation_id → evaluations, run_id → runs, dataset_case_id → dataset_cases, score smallint, reason text, created_at)`；唯一索引 `(evaluation_id, run_id)`。
- `alert_rules (id, name, agent_id, window_minutes, metric ∈ {error_rate, p95_latency, judge_score_drop}, threshold real, webhook_kind ∈ {slack, wecom, dingtalk}, webhook_url, enabled, breach_since, created_at, updated_at)`
- `alert_events (id, rule_id → alert_rules, metric_value real, threshold real, window_minutes, notified boolean, error text, fired_at)`
- `agent_subagents (agent_id → agents, subagent_id → agents, primary key (agent_id, subagent_id))`
- `runs` 新增列：`parent_run_id`、`parent_tool_call_id`、`forked_from_run_id`、`forked_at_seq`、`evaluation_id`、`dataset_case_id`（全部可空、外键引用）；新增索引 `runs_created_at_idx`、`runs_parent_run_id_idx`、`runs_evaluation_id_idx`。
- `conversations` 新增 `summary text`、`summarized_rounds integer NOT NULL DEFAULT 0`；删除无人读写的死列 `messages`。

`computeRunMetrics(db, { agentId?, from?, to? })` 抽到 `packages/db/src/metrics.ts`，过滤条件统一为 `parent_run_id IS NULL AND mode IN ('api', 'chat')`；运行列表页与 worker 告警扫描调用同一函数。

### D2. worker 进程职责：在原循环旁增加两个独立扫描器

`apps/worker/src/index.ts` 启动时除已有的 run 轮询与 `reclaimStaleRuns` 外，新增：

- `evalScanner`（间隔 `EVAL_POLL_INTERVAL_MS`，默认 15 000 ms）：
  1. 找 `kind = 'offline' AND status = 'running'` 的评测；若其关联 `runs` 全部终态，逐例调用 `judgeScore` 写 `evaluation_scores`（失败运行直接记 `score = null, reason = "运行失败：…"`），评测置 `completed`。
  2. 找 `kind = 'online' AND status = 'active'` 的评测；查询该智能体 `parent_run_id IS NULL AND mode IN ('api','chat') AND status = 'succeeded' AND created_at >= eval.created_at` 且在 `evaluation_scores` 中不存在记录的运行，逐条按 `Math.random() < sample_rate` 决定抽样；抽中的调用 `judgeScore`，未抽中的插入一条 `score = null, reason = '__skipped__'`（或独立记录已评估水位 `last_checked_at`——选水位更干净：`evaluations` 加 `last_scanned_at` 列，避免往分数表塞哨兵行）。
- `alertScanner`（间隔 `ALERT_POLL_INTERVAL_MS`，默认 60 000 ms）：逐条评估 `enabled = true` 的规则，调用 `computeRunMetrics` 取当前窗与上一窗；按 `breach_since` 状态机决定是否发 webhook 并写 `alert_events`。

备选：单独的扫描器容器——增加部署复杂度，worker 单进程内三个独立 `setInterval` + 重入保护已足够。

补充表字段：`evaluations` 加 `last_scanned_at timestamptz` 供在线抽样推进扫描游标（不会重复抽已扫过的运行，也不污染 `evaluation_scores`）。

### D3. 子智能体执行路径与配置装配复用

从 `apps/worker/src/runner.ts` 的 `resolveRun` 拆出 `buildRunContextFromConfig(db, config, { runId, mode, sessionId?, ancestors, heartbeatRegistry })`：

- 顶层运行与子运行共享同一套模型客户端、工具执行器、技能附件读取器装配逻辑。
- `config.subagents` 每个条目生成一个工具定义 `run_subagent_<slug>`（`slug` 规则：非字母数字下划线替换为 `_`，全非 ASCII 名称回退用 `agentId` 前 8 位保证确定且唯一，草稿保存校验同父下无重名）与对应处理器。
- 处理器内部：检查 `ancestors.includes(sub.agentId)` 与 `ancestors.length >= MAX_SUBAGENT_DEPTH (5)`；查找 `runs` 中 `(parent_run_id = 父, agent_id = 子, parent_tool_call_id IS NOT NULL)` 最近一条复用（已终态直接返回，非终态返回当前状态——仅当上次是 `waiting_approval` 复调时命中；新的一轮同子智能体调用怎么区分？用「上次该子智能体处于 `waiting_approval` 或刚由审批完成且尚未把结果交付给父」——最简单做法：在子运行 `status = 'waiting_approval'` 或 `runs.delivered_to_parent` 标志？再想：如果父运行同一轮里想以**不同输入**调两次同一子智能体，按 `input` 匹配才对！即「同一父运行下，同一子智能体 + 相同 `input` 的最近一条子运行，若未失败则直接复用结果」，这样既满足「审批批准后父再次用相同输入调用拿到结果」，又不妨碍父用不同输入调用两次子智能体）。
- 工具返回 `ToolResult` 新增可选字段 `ref?: { runId: string }`，`agent-loop` 写 `tool_result` 步骤时把 `ref` 持久化，供流程图懒加载子树。
- 心跳：worker 的心跳定时器改为遍历活动 run 集合（顶层运行 + 它当前正在跑的子运行），防止父跑长子任务时父或子被陈旧回收。

### D4. 节点重跑的消息重建（`packages/core/src/replay.ts`）

纯函数 `replayMessagesBeforeStep(baseMessages, steps, targetSeq)`：

- `baseMessages` = 源运行装配时的 `[system, …history, user]`（历史取源运行同会话且 `created_at < source.created_at` 的成功运行；若会话在源运行时有摘要，直接取当前会话摘要或不含摘要——为严格还原，源运行 `runs.messages` 的前缀直到首条属于本次运行的 `user` 消息就是源运行当时的精确 `[system, …history, user]`，根本不用重新查历史！验证：`agent-loop` 启动时只往 `messages` 末尾追加，且只有在触发截断时才会删开头。如果没截断，前缀精准等于初始消息；若曾截断，源运行自己当年看到的也是截断后的消息。**采用源运行 `runs.messages` 切到最后一条「本次运行起点」的 `user` 消息，或直接重算 `baseMessages` 二选一**：在 `steps` 中找第一次 `model_call` 前的消息不如重算稳定，因为 `runs.messages` 可能已被长循环截断。因此从 `source.agent_version_id` 快照 + `created_at < source.created_at` 的历史重算 `baseMessages`，再按 `steps` 中 `seq < targetSeq` 顺序回放）。
- 回放规则：
  - `model_call`（无 `error` 且有 output）：追加 `assistant` 消息（`content` + `toolCalls`，`toolCalls` 的 `id` 来自输出或配对的后续 `tool_call.input.callId`）。
  - `tool_result`（`seq < targetSeq`）：追加 `tool` 消息，`toolCallId` 取自 `step.input.callId`（旧记录缺 `callId` 时按顺序取上一条 `assistant.toolCalls` 尚未配对的项）。
  - `targetSeq` 为 `tool_call` 时：其所属的 `model_call` 已在 `seq < targetSeq` 中被追加，所以 `assistant` 含该 `toolCall`，而对应的 `tool_result` 序号 `> targetSeq` 不被追加；循环启动时 `unresolvedToolCalls` 自动只重跑该调用（及它同批尚未有结果的调用）。
  - `targetSeq` 为 `model_call` 时：该次 `model_call` 及之后全部丢弃；循环启动时最后一条是 `user` 或 `tool`，直接重新请求模型。
- 校验：`targetSeq` 指向的步骤必须是 `model_call` 或 `tool_call`（排除已被合并的审批闸门失败步骤以外？重跑审批闸门对应的 `tool_call` 等同于重新触发审批，允许）。

### D5. 过程树与前端（`packages/core/src/process-tree.ts` + `apps/web`）

- 树构建逻辑写成纯函数 `buildProcessTree(steps, options)` 放在 `packages/core`（core 与 web 都能单测）：
  - 保留既有敏感工具两条 `tool_call` 合并为一条并标 `approval` 状态的行为。
  - 连续带 `error` 的 `model_call` 与紧随的 `model_call`（成功或最后一次失败）合并为单个节点，携带 `attempts`、`errors[]`、`switchedFallback: boolean`、`seq`（取该组首步或末步，用于重跑）。
  - 工具节点保留 `seq`、`callId`、`error`、`childRunId`（取自配对 `tool_result.input.ref.runId`）、同工具连续失败计数 `attempt`。
- UI 组件 `ProcessTree` 替代 `ProcessPanel` 内部的线性渲染，被对话工作区和运行详情页共用：
  - 有 `childRunId` 的节点可展开，首次展开时 `GET /api/runs/{childRunId}` 懒加载子步骤再递归渲染，超过 `MAX_SUBAGENT_DEPTH` 显示跳转链接。
  - 每个模型与工具节点右上角提供「从此处重跑」按钮，调用 `POST /api/runs/{id}/fork`，成功后跳转到 `/runs/{newRunId}`。
- 摘要折叠块 `SessionSummaryBanner`（基于 shadcn `Collapsible`）复用于会话回放区头部与对话弹窗消息区顶部；`apps/web/docs/ui-patterns.md` §1 先补规则再写组件。
- 侧栏导航增加「评测」（`/evaluations`）与「告警」（`/alerts`）。

### D6. 摘要与安全截断（`packages/core` + `apps/worker`）

- 安全截断：`packages/core/src/context-truncation.ts` 按「组」切分非系统消息——`user` 单独一组；带 `toolCalls` 的 `assistant` 与紧随其后的对应 `tool` 消息为同一组；不带 `toolCalls` 的 `assistant` 单独一组。丢弃时从最早的整组开始，保留最后一条 `user` 消息（当前轮输入）及之后的全部消息（除非单条就超窗，此时仍保留 system + 最后一条 user）。
- 滚动摘要：`packages/core/src/summary.ts` 提供纯函数 `summarizeHistory({ modelClient, model, existingSummary, rounds })`；`apps/worker/src/runner.ts` 的 `resolveRun` 在存在 `conversations` 行（`chat / playground`）且估算总 token `> contextWindow * 0.7` 时循环取最早一批历史轮次（每次至少 1 轮、一次最多折叠到使剩余低于阈值）调用 `summarizeHistory`，把新 `summary` 与 `summarized_rounds` 写回 `conversations`，再把摘要拼到系统提示末尾。

### D7. 桩模型扩展（`packages/stub-model`）

为了离线跑通 e2e，`packages/stub-model` 增加两个确定性脚本分支（按 prompt 特征识别，不影响既有脚本）：

- 评测 judge 提示词（含固定标记）→ 返回 `{"score": 4, "reason": "桩模型评审通过"}`。
- 子智能体调用测试（输入含特定关键词）→ 第一次返回 `run_subagent_<slug>` 工具调用，拿到子运行结果后返回最终总结；子智能体自身返回确定性答案。
- 摘要指令提示词（含固定标记）→ 返回确定性要点摘要。

## Risks / Trade-offs

- **[子运行同输入复用边界]** 按 `(parent_run_id, agent_id, input)` 复用最近一条非失败子运行：若模型刻意以相同输入重试一个刚成功的子智能体，会拿到缓存结果而不是重跑。→ 合理：相同版本快照下相同输入在一次运行内无需重复跑，且审批通过后重调的场景被准确覆盖；子运行失败时不复用，允许模型重试。
- **[在线抽样用 `last_scanned_at` 游标可能跳过并发刚完成但 `created_at` 更早的运行]** → 改为按 `finished_at` 推进游标（运行终态才写 `finished_at`，游标只前进到已终态的最大 `finished_at`），避免漏扫长运行。
- **[派生运行重算 `baseMessages` 时若会话后续新增了摘要]** → 摘要只折叠早于源运行的历史，不影响语义；若源运行时无摘要而后来生成了摘要，派生运行看到的是等价摘要。在重跑场景下可接受，不需每步额外存完整消息快照。
- **[`conversations.messages` 列删除]** → 已核实全库无任何代码引用该列；迁移里 `DROP COLUMN IF EXISTS messages`。

## Migration Plan

1. 执行迁移 `packages/db/migrations/0003_iteration_2.sql`（单事务；新表新列均为加法，`conversations.messages` 确认无引用后删除；`runs` 三个新索引并发或普通创建，单机数据量小无锁表风险）。
2. 新版 web 与 worker 上线：`agent_versions.config` 无 `subagents` 字段的旧版本在代码中默认视为 `[]`；旧 `run_steps` 缺 `callId` 时 `replayMessagesBeforeStep` 与 `buildProcessTree` 自动回退顺序配对。
3. 回滚：新功能不修改阶段 1 既有表结构与 API，回滚应用代码即可恢复阶段 1 行为；已新建的表与可空列无害，无需回滚迁移。
