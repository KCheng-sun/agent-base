# Tasks: agent-hosting-iteration-2

实现一律 TDD：先写失败测试，再写最小实现让测试通过。specs 定义行为，design 定义做法；发现冲突停下来改设计文档，不边做边改。

## 1. 数据库迁移、Schema 与共享指标

- [x] 1.1 编写迁移 `packages/db/migrations/0003_iteration_2.sql` 并更新 `packages/db/src/schema.ts`：新增 `datasets`、`dataset_cases`、`evaluations`（含部分唯一索引与 `last_scanned_at`）、`evaluation_scores`、`alert_rules`、`alert_events`、`agent_subagents`；`runs` 增 `parent_run_id`、`parent_tool_call_id`、`forked_from_run_id`、`forked_at_seq`、`evaluation_id`、`dataset_case_id` 与 3 个索引；`conversations` 增 `summary`、`summarized_rounds` 并删死列 `messages`。验证：`pnpm --filter @agent-base/db migrate` 在本地 Postgres 成功执行且 `pnpm -r typecheck` 通过。
- [x] 1.2 抽出共享指标查询 `packages/db/src/metrics.ts`（`computeRunMetrics`，统一过滤 `parent_run_id IS NULL AND mode IN ('api', 'chat')`，返回成功率、平均步数、平均 token、p95 延迟、judge 均分），替换运行列表页原有计算并补单测覆盖排除 `playground / evaluation / 子运行`。验证：`pnpm --filter @agent-base/db test` 与 `pnpm --filter @agent-base/web test` 全部通过。

## 2. 评测（用例集、离线评测、Judge、在线抽样）

- [x] 2.1 在 `packages/core/src/judge.ts` 实现 `judgeScore`（含默认评分标准模板、JSON 严格解析、解析失败重试一次、失败降级 `score: null`）并用 `FakeModelClient` 编写单测覆盖正常打分、首失败次成功、两次失败。验证：`pnpm --filter @agent-base/core test` 通过。
- [x] 2.2 在 `apps/web/src/lib/server/datasets.ts` 与 `apps/web/src/app/api/datasets/**` 实现用例集与用例的 CRUD（删除被评测引用的用例集返回 409 并列出引用者）及「运行转为用例」接口；补服务端单测。验证：`pnpm --filter @agent-base/web test` 中 datasets 相关用例全绿。
- [x] 2.3 在 `apps/web/src/lib/server/evaluations.ts` 与 `apps/web/src/app/api/evaluations/**` 实现离线评测发起（为每用例插入 `mode = evaluation` 运行）、报告查询（均分、分布、自动匹配同用例集最近其他已完成版本逐用例对比）及在线评审配置 CRUD（同智能体只允许一条 `active`，冲突 409）；补单测。验证：`pnpm --filter @agent-base/web test` 中 evaluations 相关用例全绿。
- [x] 2.4 在 `apps/worker/src/eval-scanner.ts` 实现评审扫描器并接入 `apps/worker/src/index.ts`（环境变量 `EVAL_POLL_INTERVAL_MS` 默认 15000，重入保护）：离线评测待全部运行终态后逐例调用 `judgeScore`（失败运行记 `score: null` 与失败原因）；在线评审按 `finished_at` 游标与 `sample_rate` 抽样打分。写单测用 `FakeModelClient` 覆盖离线正常/含失败运行、在线按比例抽样/暂停不打分。验证：`pnpm --filter @agent-base/worker test` 通过。
- [x] 2.5 更新 `apps/web/docs/ui-patterns.md`（若引入新场景）并实现评测前端：侧栏增「评测」入口、`/evaluations`（评测记录表 + 新建评测弹窗含离线/在线切换与预估调用次数 + 用例集表 + 新建用例集弹窗）、`/datasets/[id]`（用例表 + 添加用例弹窗）、`/evaluations/[id]`（离线报告含分布与版本对比 / 在线抽样分布与最近打分）、运行详情页展示评审分数与「转为用例」弹窗。验证：`pnpm --filter @agent-base/web typecheck` 与评测组件/路由测试通过。

## 3. 告警（规则、扫描器、Webhook、事件历史）

- [x] 3.1 在 `apps/worker/src/alert-scanner.ts` 实现 webhook 推送器（Slack、企微、钉钉三种请求体，10 s 超时，失败不重试）与周期扫描器（`ALERT_POLL_INTERVAL_MS` 默认 60000），基于 `computeRunMetrics` 支持 `error_rate`、`p95_latency`、`judge_score_drop`（环比），以 `breach_since` 实现进入触发一次、持续不重发、恢复重新武装、无样本不触发；注入假 `fetch` 写单测覆盖全部状态转移与三种载荷。验证：`pnpm --filter @agent-base/worker test` 通过。
- [x] 3.2 在 `apps/web/src/lib/server/alerts.ts` 与 `apps/web/src/app/api/alerts/**` 实现告警规则 CRUD（含指标对应阈值区间校验）、启停切换、最近触发事件列表、单规则「发送测试通知」接口；补单测。验证：`pnpm --filter @agent-base/web test` 通过。
- [x] 3.3 实现告警页面 `/alerts`（侧栏增「告警」入口；规则表 + 新建/编辑弹窗 + 行内 `Switch` 启停 + 发送测试通知 `toast` 反馈 + 下方「最近触发」事件表），遵循 `apps/web/docs/ui-patterns.md`。验证：`pnpm --filter @agent-base/web typecheck` 与前端测试通过。

## 4. 子智能体（防环、版本快照、子运行执行器）

- [x] 4.1 扩展 `AgentVersionConfig` 类型增可选 `subagents[]`（旧版本缺省为空），在 `packages/core/src/subagent.ts` 实现 `subagentToolName(name, agentId)`、`buildSubagentToolDef` 与环检测图 DFS（返回环上节点序列）；写单测覆盖直接自引用、多跳环、无环 DAG、slug 冲突。验证：`pnpm --filter @agent-base/core test` 通过。
- [x] 4.2 改造 `apps/web/src/lib/server/agents.ts` 与相关 API：草稿读写 `agent_subagents` 时校验已发布、无环、无 slug 冲突（409 返回详情）；`publishAgent` 解析并钉住各子智能体当前生产版本 id（未发布则 409 拒绝）并再做快照图防环；删除智能体时检查是否被其他未删除草稿引用（409 列出占用者）。补单测覆盖全部拒绝条件与快照隔离。验证：`pnpm --filter @agent-base/web test` 通过。
- [x] 4.3 重构 `apps/worker/src/runner.ts` 抽出 `buildRunContextFromConfig`，实现子智能体工具处理器：深度与祖先链检查（`MAX_SUBAGENT_DEPTH = 5`）、同 `(parent_run_id, agent_id, input)` 非失败子运行复用（支持审批通过后复调取结果）、在当前进程用 `PostgresRunStore` 跑子循环并加入活动心跳集合、`ToolResult.ref = { runId }` 落步、子运行进入 `waiting_approval` 时返回可读提示不阻塞父运行；`apps/worker/src/tracing.ts` 为子运行 span 附 `parent.run_id`。写单测覆盖成功、失败回喂、审批暂停 + 批准复调幂等、超深度拒绝。验证：`pnpm --filter @agent-base/worker test` 通过。
- [x] 4.4 更新前端智能体编辑与详情页：新增「子智能体」复选列表（仅列已发布且非自己），详情页展示快照版本号与「有新版本，重新发布后生效」提示；运行列表与详情页展示「子运行」标记与父 / 子运行互链。验证：`pnpm --filter @agent-base/web typecheck` 与相关测试通过。

## 5. 节点重跑（步骤 callId、消息重建、Fork API）

- [x] 5.1 扩展 `packages/core/src/agent-loop.ts` 与 `ToolResult`：在 `tool_call` 与 `tool_result` 步骤的 `input` 中持久化 `callId`，并在 `tool_result` 保留 `ref`；不破坏旧步骤兼容性。补单测验证每步写入 `callId` 与 `ref`。验证：`pnpm --filter @agent-base/core test` 通过。
- [x] 5.2 在 `packages/core/src/replay.ts` 实现 `replayMessagesBeforeStep(baseMessages, steps, targetSeq)`（支持从 `model_call` 或 `tool_call` 重建，有 `callId` 精确配对、无 `callId` 回退顺序配对，非法步骤类型报错）；写单测覆盖模型节点、工具节点、多工具并行中途节点、旧数据顺序回退。验证：`pnpm --filter @agent-base/core test` 通过。
- [x] 5.3 实现 `POST /api/runs/[id]/fork`（`apps/web/src/lib/server/runs.ts` + 路由）：校验目标步骤类型（非 `model_call`/`tool_call` 返回 400），重算 `baseMessages` 并调用 `replayMessagesBeforeStep` 预填新运行 `messages`，创建 `mode = playground`、`session_id = null`、`forked_from_run_id`、`forked_at_seq` 的排队运行，`approvedToolCallIds` 置空确保 sensitive 工具重新审批；在运行详情返回派生来源与派生子运行列表。写单测验证源运行不变、敏感工具重审批、不污染指标与会话。验证：`pnpm --filter @agent-base/web test` 与 `pnpm --filter @agent-base/worker test` 通过。

## 6. 调用过程流程图（树状视图、重试归并、子树与重跑入口）

- [x] 6.1 在 `packages/core/src/process-tree.ts` 实现纯函数 `buildProcessTree(steps)`：保留敏感工具双步骤合并与审批状态；将连续带 `error` 的 `model_call` 与紧随的 `model_call` 归并为一个思考节点（带 `attempts`、`errors[]`、`switchedFallback`、`seq`）；工具节点带 `seq`、`callId`、`error`、`childRunId`、同工具连续重试计数。写单测覆盖模型重试、切换备选模型、工具失败与子智能体节点。验证：`pnpm --filter @agent-base/core test` 通过。
- [x] 6.2 在 `apps/web/src/components/chat/process-panel.tsx`（或新共享 `process-tree.tsx`）升级为树状过程视图，并接入对话工作区与运行详情页：展示重试徽标 / 备选切换 / 失败标记，子智能体节点支持展开时懒加载子运行步骤递归渲染（超过深度上限显示跳转链接），模型与工具节点提供「从此处重跑」触发 `POST /api/runs/[id]/fork` 并跳转至新运行。验证：`pnpm --filter @agent-base/web typecheck` 与组件测试通过。

## 7. 会话摘要压缩与安全截断

- [x] 7.1 修正 `packages/core/src/context-truncation.ts`：按消息组（`user`、无工具 `assistant`、带工具 `assistant` + 对应 `tool` 整体）截断，绝不拆开配对且不丢最后一条 `user` 消息；补单测覆盖边界落在工具调用组中间的场景。验证：`pnpm --filter @agent-base/core test` 通过。
- [x] 7.2 在 `packages/core/src/summary.ts` 实现 `summarizeHistory`，并在 `apps/worker/src/runner.ts` 的 `resolveRun` 中对 `chat / playground` 会话（存在 `conversations` 行）接入滚动摘要：超 `contextWindow * 0.7` 时折叠最早整轮历史更新 `conversations.summary / summarized_rounds`，并将摘要拼入系统提示末尾；API 会话保持仅截断。写单测（`FakeModelClient`）验证触发阈值、未超不触发、注入格式、API 会话跳过。验证：`pnpm --filter @agent-base/core test` 与 `pnpm --filter @agent-base/worker test` 通过。
- [x] 7.3 先更新 `apps/web/docs/ui-patterns.md` §1 登记「会话内可展开的辅助信息 → Collapsible」，通过 shadcn 安装 `Collapsible` 组件，扩展会话详情接口返回 `summary` 与 `summarizedRounds`，在会话回放区头部与对话弹窗消息区顶部挂载默认折叠的 `SessionSummaryBanner`（仅 `summary` 非空时显示，完整对话照常展示）。验证：`pnpm --filter @agent-base/web typecheck` 与会话相关测试通过。

## 8. 桩模型扩展、部署配置、E2E 与质量门禁

- [x] 8.1 扩展 `packages/stub-model/src/server.ts` 支持 judge 提示词、子智能体调用脚本与摘要提示词的确定性返回；更新 `.env.example` 与 `compose.yaml` 补 `EVAL_POLL_INTERVAL_MS` 与 `ALERT_POLL_INTERVAL_MS` 说明。验证：`pnpm --filter @agent-base/stub-model test`（或启动校验）通过。
- [x] 8.2 编写 Playwright E2E 用例覆盖三条完整主链路：① 建用例集 → 建评测 → 看报告对比 & 运行转用例；② 建告警规则 → 测试通知；③ 挂子智能体 → 运行 → 展开子树 → 从节点重跑 → 查看派生运行；④ 带摘要会话的回放折叠块。更新 `apps/web/e2e/` 的 a11y 页面清单（加入 `/evaluations`、`/alerts`）与视觉基线。验证：`pnpm --filter @agent-base/web test:e2e` 全绿。
- [x] 8.3 全仓验证：执行 `pnpm -r typecheck && pnpm -r test && pnpm --filter @agent-base/web build` 全绿，并以 `docker compose up -d --build` 核验迁移自动执行与核心页面可用。

## Workflow follow-up

- 逐条对照 `openspec/changes/agent-hosting-iteration-2/specs/` 核对每项需求与场景均有测试覆盖（verification-before-completion）。
- 代码评审（requesting-code-review）。
- 等待用户审阅并确认提交信息后提交代码。
- 归档 change：`openspec archive agent-hosting-iteration-2`，归档后核对主 spec 的 Purpose 无 TBD，并将 `docs/superpowers/specs/2026-12-14-iteration-2-design.md` 状态更新为「已实现」。
