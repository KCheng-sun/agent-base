# Tasks

## 1. 数据层：审批记录表

- [x] 1.1 新增迁移 `packages/db/migrations/0005_approval_decisions.sql`：表 `approval_decisions`（`id`、`run_id` FK runs ON DELETE CASCADE、`step_seq`、`decision` CHECK approved/rejected/timeout、`decided_by` FK users 可空 ON DELETE SET NULL、`decided_at`、`tool_calls` jsonb、`waiting_since`）、索引 `(decided_at desc)`、触发器 `approval_decisions_immutable`（BEFORE UPDATE 抛错）；`schema.ts` 导出 `approvalDecisions`。验证：`packages/db/tests/schema.test.ts` 新增用例「审批记录表：decision 约束与禁止 UPDATE」先红后绿，`cd packages/db && npx vitest run tests/schema.test.ts`

## 2. 写入审批记录

- [x] 2.1 `apps/web/src/lib/server/runs.ts`：`approveRun` / `rejectRun` 增加 `user` 参数，改为事务：条件更新 `RETURNING pending_approval`，命中后取闸门步骤 `started_at` 作 `waiting_since`，插入记录（拒绝 / 批准的决定、操作人、`[{name, args}]` 快照）；approve / reject 路由传入 `auth.user.id`。验证：`apps/web/tests/approvals.test.ts` 新增「批准写记录（操作人、工具、参数、等待起点）」「拒绝写记录」「第二次批准返回 409 且只有一条记录」先红后绿
- [x] 2.2 `apps/worker/src/approval-timeout-scanner.ts`：`RETURNING id, pending_approval`，每条在同一事务插入 `timeout` 记录（`decided_by` 为空）。验证：`apps/worker/tests/approval-timeout-scanner.test.ts` 新增「超时运行产生超时记录、无操作人、状态同时变更」先红后绿

## 3. 审批历史页签

- [x] 3.1 `apps/web/src/lib/server/approvals.ts` 新增 `listApprovalDecisions({ page, pageSize })`：按 `decided_at` 倒序，联表取智能体名、操作人显示名（name 为空取 email）、工具名列表、等待时长。验证：`tests/approvals.test.ts` 新增「已处理列表按时间倒序、分页、超时记录操作人显示为空」先红后绿
- [x] 3.2 审批页改为「待审批 / 已处理」两个页签（shadcn `Tabs`，受控于 `?view=done`）；「已处理」表格列：决定时间、智能体、工具、决定（Badge）、操作人、等待时长、「查看」；空态「暂无审批记录」；无任何修改操作。验证：`e2e/approvals.spec.ts` 新增用例「已处理页签列出已批准 / 已拒绝 / 超时三条并按时间倒序，点查看进入运行详情」「已处理空状态」先红后绿；`tests/ui-conventions.test.ts` 通过

## 4. 侧栏归类

- [x] 4.1 `nav-links.tsx`：第一组「智能体、会话记录、运行记录、评测、告警、审批」；第二组标题「资源与配置」，项 Skill 库（全部用户）、工具库、模型供应商（仅 admin），过滤后为空的组不渲染；`(app)/layout.tsx` 保持传角标数。验证：`e2e/shell.spec.ts` 改为「成员：六项 + 资源与配置组只有 Skill 库」「管理员：两组九项」并断言组标题文本，先红后绿

## 5. 对话框过程面板只留列表

- [x] 5.1 `process-graph.tsx` 增加 `views?: ("graph" | "list")[]`（默认两项，只有一项时不渲染切换栏）；`process-panel.tsx` 传 `["list"]`；运行详情页不变。验证：`e2e/chat.spec.ts` 新增「对话过程面板只有列表、无『流程图』切换；运行详情页仍有切换」先红后绿

## 6. 智能体卡片按钮

- [x] 6.1 `agent-card-actions.tsx`：左「使用 / 调试」「API key」，「发布」靠右并改为 `variant="outline"`。验证：`e2e/agents.spec.ts` 新增「卡片按钮顺序与样式：使用 / 调试、API key 在左，发布在右且有边框」先红后绿

## 7. 文档与全量验证

- [x] 7.1 文档：`apps/web/docs/ui-patterns.md` 更新侧栏分组、卡片操作排布、过程面板列表视图；`apps/web/docs/api.md` 注明批准 / 拒绝会写入审批记录；README「升级注意」补迁移 0005 与历史不回填。验证：临时 e2e 冒烟确认 `/docs` 渲染后删除
- [x] 7.2 视觉基线：先跑 `pnpm test:e2e:visual` 取 diff，核对差异只在侧栏、智能体卡片、对话过程面板，再 `--update-snapshots` 并复跑全绿
- [x] 7.3 全量：`pnpm test`、`pnpm -r typecheck`、`next build`、整套 e2e 全绿，`openspec validate approval-history-nav-polish --strict` 通过

## Workflow follow-up

- 实施前先归档 `approval-center-ssrf`（两者修改 `ui-app-shell` 与 `run-approvals` 的同一需求）
- 部署顺序：migrate → worker → web
