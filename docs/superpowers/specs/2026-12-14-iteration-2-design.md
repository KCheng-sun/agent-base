# 迭代 2 设计 — 评测告警、子智能体、节点重跑、流程图、摘要压缩

状态：**已实现**（2026-12-15；流程图的树状列表视图在迭代 3 被图形化取代）。上游文档：[平台设计文档](./2026-12-08-agent-hosting-platform-design.md)（阶段 1 已交付，本文覆盖其 §5.7 / §5.8 的阶段 2 内容，并新增四项阶段规划之外的能力）。本文批准后，平台设计文档 §5.10 的分阶段表增加「迭代 2」一行指向本文。

## 1. 意图

阶段 1 把「配置 → 运行 → trace」跑通后，平台缺三样东西：

1. **不知道智能体好不好**——运行有记录、有指标，但没有「这次改动比上次好还是坏」的判断依据，出问题也没有人被通知。
2. **复杂任务只能靠一个智能体硬扛**——不能把已发布的智能体当工具用，也不能在它跑错的那一步停下来重来。
3. **长会话会静默失忆**——超窗就把最早的历史直接丢掉，用户和调试者都看不到模型实际看到了什么。

本迭代交付五项能力，按依赖顺序：评测与告警 → 子智能体 → 节点重跑 → 流程图 → 摘要压缩。每项都要能 `compose up` 跑通并演示。

## 2. 目标 / 非目标 / 反目标

### 目标

- 评测：用例集、离线批量评测、LLM-as-Judge 打分、逐用例对比上一版本、生产运行按比例抽样打分。
- 告警：时间窗 + 指标 + 阈值 → webhook 通知（钉钉 / 企微 / Slack），可查触发历史。
- 子智能体：把已发布智能体挂成工具；版本快照自包含；三层防环。
- 节点重跑：从任一模型 / 工具节点派生一条调试运行，重走后续步骤；原运行不动。
- 流程图：对话与运行详情里以树状展示调用过程，标出失败与重试次数，子智能体可展开，节点可重跑。
- 摘要压缩：超窗前把早期历史压成滚动摘要注入系统提示；会话页与对话弹窗可见。

### 非目标

- 邮件通知（需要 SMTP 依赖与配置；webhook 覆盖主流 IM，邮件留后续）。
- 节点重跑时修改工具参数（属阶段 3「改参数后继续」）。
- 人工打分、精确匹配 / 正则打分器（设计文档 §5.7 列为「后续可加」）。
- 会话存储钩子与长期检索工具（已决定不做）。
- 图形化 DAG 画布（引入图形库）；现有结构是线性链 + 子树，树状列表足够。
- 子智能体审批通过后父运行自动续跑（见 D6 的取舍）。

### 反目标

- 不引入 Redis、消息队列、向量库、图数据库。
- 不把评审模型供应商绑死：judge 是普通模型调用，走已有供应商配置。
- 不改变「发布 = 不可变快照」：子智能体也必须被快照钉住。
- 不让评测 / 调试运行污染生产指标。

## 3. 约束

- 阶段 1 的循环、队列、恢复机制不改结构，只做加法（新字段、新步骤元数据、新扫描 tick）。
- 外部 API（`/v1/agents/{id}/runs` 等）不变；新能力全部走内部页面与内部 API。
- 遵守 `apps/web/docs/ui-patterns.md`；新场景先补文档。
- 新表、新列一律通过 `packages/db/migrations/` 迁移；只做加法，唯一的删除是 `conversations.messages` 死列。

## 4. 现状（本迭代依赖的事实）

- 每步落库：`run_steps` 记 `type / started_at / duration_ms / input / output / error / tokens / model`；`runs.messages` 存最新完整消息；`callModelWithRetry` 把每次失败的尝试也记成带 `error` 的 `model_call` 步骤，重试次数可从数据推出。
- 工具步骤 `input` 只有 `{ name, args }`，没有 `callId`；`tool_result` 靠顺序与 `tool_call` 配对。
- 崩溃恢复：`runAgentLoop` 开头 `store.load()`，`messages` 非空就续跑；`unresolvedToolCalls` 只重做无结果的调用。这就是节点重跑要复用的机制。
- 上下文：`truncateMessages` 从最早的非系统消息开始丢，没有摘要；**丢的时候不看 assistant + tool 的配对边界**（潜在问题，见 D9）。
- 会话历史：worker 每次从 `runs` 派生（`resolveRun`），`conversations` 只服务 UI，`messages` 列无人读写。
- 指标：`computeMetrics` 只统计 `mode in (api, chat)`，用 `percentile_cont` 算 p95。
- 子智能体相关：`AgentVersionConfig = { systemPrompt, model, fallbackModel, tools[], skills[], policy }`；`tools[]` 是解析后的快照；发布时 `buildAgentConfig` 生成。
- trace：OTel run span → Phoenix，`withRunSpan(runId, mode, parent)` 支持父上下文。
- 桩模型（`packages/stub-model`）按脚本返回，用于 e2e。

## 5. 决定

### D1. 评测 = 一批 `mode = evaluation` 的运行 + worker 内的评审扫描

- 用例集 `datasets`（名称、说明）与 `dataset_cases`（`input` 必填、`expected` 参考答案可空）。
- 评测 `evaluations`：`kind = offline` 时绑定智能体版本 + 用例集；创建即为每个用例插入一条 `runs`（`mode = evaluation`、`agent_version_id`、`evaluation_id`、`dataset_case_id`），状态 `queued`，走正常队列。
- 评审不在运行循环里做。worker 新增一个评审扫描 tick（默认 15 s）：找 `status = running` 的离线评测，若其全部运行已终态，则对每个用例调用 judge 写 `evaluation_scores`，评测置 `completed`；有运行失败时该用例分数为空、原因写「运行失败：<原因>」。
- 备选：运行结束时在 `processClaimedRun` 里顺手评审（更早出分）——把评审耦合进运行路径，评审失败会污染运行结果；且无法按用例批量对比。备选：独立评审进程——多一个容器，没有收益。

### D2. judge 在平台内，是一个纯函数 + 一次模型调用

- `packages/core/src/judge.ts`：`judgeScore({ modelClient, judge: ModelRef, rubric, case: { input, expected? }, output }) → { score: 1–5, reason }`。提示词 = 用户可编辑的评分标准（默认模板）+ 用例 + 参考答案 + 待评输出；要求只输出 JSON `{ "score": 1-5, "reason": "…" }`，zod 解析；解析失败重试一次，再失败记 `score = null, reason = "评审输出无法解析"`。
- judge 模型从已有供应商里选，默认与被评智能体同模型；评测页可改。
- 单测用 `FakeModelClient`，不碰真模型（设计文档 §5.11 要求）。

### D3. 在线抽样 = `kind = online` 的评测配置，分数挂在 Run 上

- `evaluations.kind = online`：绑定智能体（不绑版本，评当时的生产版本）、抽样比例 `sample_rate`（0–1）、judge、评分标准；状态 `active / paused`，每个智能体最多一条 active。
- 评审扫描同时处理 online：抽样该智能体下 `mode in (api, chat)`、`status = succeeded`、创建时间晚于配置创建时间、尚未打分的运行，按比例打分，写 `evaluation_scores.run_id`。
- 运行详情页显示该运行的评审分数与理由（有则显示）。
- 备选：在 agent 策略里加 `judgeSampleRate` 字段——策略是运行时行为，在线评审是观测配置，放一起会让快照多一个与运行无关的字段。

### D4. 告警规则 = 时间窗 + 指标 + 阈值；指标 SQL 与运行列表共用

- `alert_rules`：名称、智能体（空 = 全平台）、`window_minutes`（默认 60）、`metric ∈ { error_rate, p95_latency, judge_score_drop }`、`threshold`、`webhook_kind ∈ { slack, wecom, dingtalk }`、`webhook_url`、`enabled`、`breach_since`。
- 方向由指标隐含：`error_rate` / `p95_latency` 高于阈值、`judge_score_drop` 当前窗均分比上一窗均分下降超过阈值（1–5 分制的绝对分差）。
- 指标计算抽到 `packages/db/src/metrics.ts` 的 `computeRunMetrics(db, { agentId?, from, to })`，返回成功率、p95、judge 均分；运行列表页与告警扫描共用，口径一致（只算顶层 `api / chat` 运行，子运行不计）。
- worker 每 60 s 扫一次：对每条 `enabled` 规则算当前窗与上一窗；首次违规 → 发通知、写 `alert_events`、置 `breach_since`；持续违规不重复发；回到正常 → 清 `breach_since` 重新武装。
- webhook 三种请求体：Slack `{ "text": "…" }`；企微 / 钉钉 `{ "msgtype": "text", "text": { "content": "…" } }`。超时 10 s，失败只记日志与事件结果，不重试。
- 备选：邮件——见非目标。备选：按 Prometheus 规则引擎——引入新组件，违背单机 Compose 的目标。

### D5. 子智能体 = 内置工具类型；快照钉住子智能体的生产版本；三层防环

- 草稿：新表 `agent_subagents (agent_id, subagent_id)`，编辑页一个「子智能体」复选列表（只列已发布且非自己的智能体），与工具 / Skills 列表同款。
- 发布：`AgentVersionConfig.subagents[] = { agentId, name, description, versionId }`，`versionId` 在发布时解析为子智能体**当时的生产版本**；子智能体没有生产版本则发布被拒（「子智能体「x」尚未发布」）。快照因此自包含、不可变。
- 防环三层：
  1. 草稿保存：对 `agent_subagents` 关系图 DFS，含自引用即拒绝（409 + 环上的智能体名单）。
  2. 发布：对解析后的快照图（父 → 子版本 → 子版本的子版本…）DFS；版本不可变，所以环只可能来自草稿，这一层是对第 1 层的兜底。
  3. 运行时：执行器上下文携带祖先链，常量 `MAX_SUBAGENT_DEPTH = 5` 兜底，防止前两层有漏。
- 模型看到的工具：`run_subagent_<slug>`，描述取子智能体描述，入参 `{ input: string }`；`sensitive = false`（审批由子运行内部的真实工具各自触发）。
- 详情页：子智能体分区显示快照版本号；若子智能体当前生产版本已更新，显示一行「有新版本，重新发布后生效」。
- 备选：运行时解析子智能体生产版本（不钉）——父发布后子被改会改变父的行为，违背「已发布版本不受后续编辑影响」，且环可能在发布后形成。

### D6. 子运行 = 进程内嵌套循环 + 独立 `runs` 行；审批暂停时父不阻塞

- 执行器为子智能体创建 `runs` 行：`agent_id`、`agent_version_id = 快照里的 versionId`、`mode = 父.mode`、`parent_run_id`、`parent_tool_call_id`、`input = 入参`，状态 `running`、`worker_id / claim_token` 取自当前 worker；用 `PostgresRunStore` 在**当前进程**里跑 `runAgentLoop`（配置从 `agent_versions.config` 装配，与 `resolveRun` 同一套逻辑抽成函数复用）。
- 子运行受父运行的 `perToolTimeoutMs` 约束（已有的 race + abort）；子运行自己的策略（`maxSteps` 等）照常生效。父 worker 把子运行句柄加入心跳列表，避免长模型调用期间被陈旧回收。
- 结果：子运行成功 → `final_output` 作为工具结果；失败 → 错误文本「子智能体「x」运行失败：<原因>」回喂父模型，由父模型决定重试或换路。
- **审批暂停**：子运行遇到 sensitive 工具 → 子运行进入 `waiting_approval`（它有自己的 `pending_approval`，运行详情页已有批准 / 拒绝按钮）→ 父的工具调用返回「子智能体「x」的敏感工具「y」等待审批；批准后再次调用可获取结果」→ 父继续。批准后子运行被重新排队，由任意 worker 从持久化状态跑完。父再次调用同一子智能体时，执行器**幂等**：找该父运行下该子智能体最近的子运行——终态则直接返回其 `final_output`（不重跑），非终态则返回当前状态。
- 流程图：工具结果通过 `ToolResult.ref = { runId }` 把子运行 id 写进 `tool_result` 步骤，流程图据此懒加载子树。
- 备选：父运行挂起新状态 `waiting_children`，子运行完成后重新排队父——要改状态机、循环暂停 / 恢复路径、恢复时注入工具结果，改动面大；且「子运行等待审批」会连带冻结父运行。D6 的代价是父不自动续跑，靠模型再调用；阶段 3 的通知 / 审批收件箱会补这一段。

### D7. 节点重跑 = 派生一条调试运行，靠重放步骤输出重建消息状态

- `POST /api/runs/{id}/fork { seq }`：`seq` 必须是 `model_call` 或 `tool_call` 步骤。新运行：`mode = playground`（不计指标）、`session_id = null`（不进会话历史）、`forked_from_run_id`、`forked_at_seq`、`agent_version_id / snapshot / input / policy` 复制自源运行。
- 消息重建 `replayMessages(steps, beforeSeq)`：起点 = 源运行装配时的 `[system, …history, user]`（历史按「创建时间早于源运行」的同一会话成功运行重新派生），再按 `seq < beforeSeq` 重放：`model_call` → assistant（含 `toolCalls` 及其 id）；`tool_result` → tool（`toolCallId` 取自配对的 `tool_call`）。从 `model_call` 重跑 = 丢掉该次模型输出重新生成；从 `tool_call` 重跑 = 保留请求、不保留结果，循环的 `unresolvedToolCalls` 自然重做。
- 新运行 `messages` 预填重建结果，`runAgentLoop` 现有的「`messages` 非空就续跑」路径直接接手，循环不改。
- 工具步骤 `input` 补 `callId`（`tool_call / tool_result` 都写），新运行据此精确配对；旧运行按顺序配对。
- sensitive 工具在派生运行里重新走审批（`approvedToolCallIds` 为空）。
- 备选：每步存消息快照——存储随步数线性膨胀，而步骤输出已足够重建。备选：原运行原地重跑——破坏「运行记录是事实」的原则，且 `run_steps` 的 `(run_id, seq)` 唯一约束会冲突。

### D8. 流程图 = 树状可展开列表，复用过程面板；不加图形库

- `processItems` 升级为 `processTree(steps, run)`：
  - 连续带 `error` 的 `model_call` + 其后成功的 `model_call` 归并为一个「思考」节点，`attempts = k`，显示「重试 k 次」徽标，失败原因在节点详情里；若中途模型名变化，加「已切换备选模型」。
  - 同名工具连续失败后再出现同名工具，各自仍是独立节点，失败节点带 `destructive` 徽标与错误文本；节点上显示「第 n 次尝试」。
  - 子智能体工具节点带 `runId`，展开时懒加载子运行步骤渲染为子树（同一组件递归，受 `MAX_SUBAGENT_DEPTH` 限制显示深度）。
- 对话弹窗的 `ProcessPanel` 与运行详情页共用这棵树；每个模型 / 工具节点有「从此处重跑」。
- 备选：react-flow 画布——多一个依赖，而结构没有并行与分支，画布只是把列表画成方块。

### D9. 摘要在装配阶段生成，注入系统提示；只覆盖会话历史；顺带修正截断边界

- `conversations` 新增 `summary text`、`summarized_rounds integer`，删除死列 `messages`。
- `resolveRun` 装配历史时：读会话的现有摘要与 `summarized_rounds`；取其后的成功运行作为候选历史；估算「系统提示 + 摘要 + 候选历史 + 本次输入」的 token；超过 `contextWindow × 0.7` 时，把最早的若干轮（整轮、成对）交给运行模型生成新摘要（旧摘要 + 被折叠的对话 → 要点），写回 `conversations`，直到低于阈值或无可折叠。摘要调用 = 一次 `complete({ tools: [] })`，摘要指令固定、不可配置。
- 注入：`assembly.systemPrompt = buildSystemPrompt(config) + "\n\n# 此前对话摘要（第 1–N 轮）\n" + summary`；系统提示永不截断，摘要因此不会被丢。
- 范围：只有 `chat / playground` 会话（有 `conversations` 行）才有摘要；API 会话继续只靠截断。
- 截断边界修正：`truncateMessages` 丢消息时不得拆开 assistant + 其 tool 结果的配对（否则请求被供应商拒绝），且不得丢当前运行的用户消息；只按整组丢。循环内的截断仍是最后一道防线。
- 备选：在循环内 `truncateMessages` 丢消息时触发摘要——循环不知道会话与轮次，要把会话状态塞进 `RunStore`；备选：摘要作为 user 消息注入——各供应商对多条 system 的处理不一致，user 消息会干扰模型的对话感。
- 可见：会话记录页回放区头部默认折叠的「已将前 N 轮压缩为摘要」（shadcn `Collapsible`），对话弹窗消息区顶部同款提示；完整对话照常显示。

### D10. 页面与导航

- 新增侧栏项「评测」「告警」。
- `/evaluations`：两张表——评测记录（新建评测：弹窗，kind 切换显示不同字段）与用例集（新建用例集：弹窗）。
- `/evaluations/[id]`：报告——均分、分布、对比上一版本（同用例集最近一次已完成的其他版本评测，逐用例并排）；在线评测页显示抽样分布与最近打分。
- `/datasets/[id]`：用例表 + 添加用例（弹窗）。
- `/alerts`：规则表 + 新建（弹窗）/ 编辑（行内弹窗）/ 启停（`Switch`）/ 发送测试通知（`toast`）；下方「最近触发」事件表。
- 运行详情页：评审分数、父 / 子运行链接、派生自链接、「转为用例」（弹窗选用例集，输入预填）。
- 智能体详情页：「子智能体」复选列表。
- `ui-patterns.md` §1 补「会话内可展开的辅助信息 → Collapsible」一行；§7 的 a11y 清单与视觉基线补新页面。

### D11. 测试策略

- core：`judgeScore`（FakeModelClient，含解析失败重试）；`replayMessages`（含 callId 与顺序配对）；`truncateMessages` 配对边界；`processTree` 的重试归并与子树。
- worker：评审扫描（离线与在线，用 FakeModelClient）；告警扫描（注入假 `fetch`，验证进入 / 持续 / 恢复三种状态与三种 webhook 体）；子智能体执行器（嵌套循环、幂等、审批暂停返回、深度上限）；`resolveRun` 摘要触发（FakeModelClient）。
- web：防环 DFS（草稿、发布）；fork API；`getSession` 摘要字段；指标函数排除子运行。
- e2e：桩模型脚本化 judge 输出与子智能体回复，走通「建用例集 → 建评测 → 看报告」与「挂子智能体 → 运行 → 展开子树 → 从节点重跑 → 看派生运行」；会话页摘要折叠块；a11y 清单与视觉基线更新。

## 6. 数据变更（迁移 `0003_iteration_2.sql`）

| 表 | 变更 |
|---|---|
| `datasets`、`dataset_cases`、`evaluations`、`evaluation_scores`、`alert_rules`、`alert_events`、`agent_subagents` | 新建 |
| `runs` | `+ parent_run_id`、`+ parent_tool_call_id`、`+ forked_from_run_id`、`+ forked_at_seq`、`+ evaluation_id`、`+ dataset_case_id`；索引 `runs_created_at_idx`、`runs_parent_run_id_idx`、`runs_evaluation_id_idx` |
| `run_steps` | 无结构变更；`tool_call / tool_result` 的 `input` 增 `callId`，`tool_result` 增 `ref` |
| `conversations` | `+ summary`、`+ summarized_rounds`、`− messages` |
| `agent_versions.config` | `+ subagents[]`；旧版本缺该字段视为空 |

## 7. 风险 / 取舍

- **[子智能体审批后父不自动续跑]** → 工具描述与返回文本明确告诉模型「批准后再次调用」；流程图与详情页把子运行链接到父运行；阶段 3 的通知补齐。
- **[非幂等工具在重跑 / 恢复 / 子智能体重试时重复执行]** → 与崩溃恢复同一语义（at-least-once），文档明示；派生运行是调试模式，不计指标。
- **[评测成本 = 用例数 × (运行 + 评审)]** → 新建评测弹窗显示用例数与预估调用次数；并发沿用 worker 上限。
- **[告警扫描对大表的开销]** → `runs_created_at_idx`；窗口查询只扫窗口内行。
- **[摘要丢信息]** → 摘要可见；只折叠历史，不折叠当前运行；阈值 0.7 留足余量。
- **[子智能体版本钉住导致「改了没生效」的困惑]** → 详情页提示有新版本；发布说明里写清。
- **[截断拆开配对是既有隐患]** → 本迭代修并加单测。

## 8. 留给建造者

- 评审扫描与告警扫描的间隔用环境变量可覆盖，默认 15 s / 60 s。
- 流程图节点的具体布局与徽标样式，按 `ui-patterns.md`。
- `processTree` 的类型形状；`replayMessages` 与 `resolveRun` 的函数拆分。
- 报告页「分布」的画法（直方图用纯 CSS 或表格式，不引图表库）。
