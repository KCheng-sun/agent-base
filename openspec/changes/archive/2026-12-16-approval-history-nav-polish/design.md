# Design

## Context

- 批准 / 拒绝现在是单条条件 `UPDATE runs`（`approveRun` / `rejectRun`，非 waiting 返回 null），路由已经通过 `requireUser` 拿到登录用户但没有往下传；运行恢复后 worker 会清空 `pending_approval`，所以批准后不留任何痕迹。超时由 worker `expireApprovalTimeouts` 批量条件更新，`RETURNING` 只带 id。
- `pending_approval` 的形状：`{ stepSeq, toolCalls: [{ call: { id, name, args }, sensitive: true }] }`，`stepSeq` 指向进入等待时写入的那条闸门 `tool_call` 步骤（`run_steps.started_at` 即开始等待的时刻）。一条运行可以多次进入等待（每次一个新步骤）。
- 审批页（迭代 4）只有待审批列表，服务端渲染 + `Pager`；shadcn `Tabs` 已在 `components/ui/`。
- 对话过程面板 `ProcessPanel` 直接渲染共享的 `ProcessGraph`，后者自带「流程图 / 列表」切换（`defaultView` 默认 `graph`）；运行详情页也用它。
- 侧栏 `nav-links.tsx` 现为「主组」+「管理组（整组 admin）」。
- 约束：先归档 `approval-center-ssrf`；不新增 npm 依赖；UI 只用语义令牌与 shadcn 组件。

## Goals / Non-Goals

**Goals:**
- 三种审批结果都落一条不可改的记录，写入与状态变更原子。
- 审批页能看历史，纯展示。
- 侧栏按方案二归类、权限不变；对话框只留列表；卡片按钮重排。

**Non-Goals:**
- 邮件通知、一键审批链接、IM 互动卡片。
- 回填迭代 4 之前的历史审批。
- 审批记录的筛选 / 导出。

## Decisions

**D1. 独立表 `approval_decisions`，而不是在 `run_steps` 上加列。**
列：`id`、`run_id`（FK runs，ON DELETE CASCADE）、`step_seq`、`decision`（CHECK approved / rejected / timeout）、`decided_by`（FK users，可空，ON DELETE SET NULL）、`decided_at`、`tool_calls` jsonb（`[{ name, args }]`，即 `pending_approval.toolCalls[].call` 去掉 id）、`waiting_since`（闸门步骤的 `started_at`）；索引 `(decided_at desc)`。
理由：一条运行可多次等待，按步骤一条记录天然对齐；列表查询是普通行而不是从 jsonb 拆；能单独禁改。替代方案（`run_steps` 加 `approval_decision / approval_by / approval_at`）列表要 join + 解析，且步骤表语义是「发生了什么」，混入「谁决定的」不清爽。

**D2. 「不可修改」用数据库触发器兜底。**
`CREATE TRIGGER approval_decisions_immutable BEFORE UPDATE ON approval_decisions ... RAISE EXCEPTION`；代码里没有任何更新 / 删除该表的路径，也没有对应接口。不禁 DELETE：删智能体 / 运行时随外键级联，否则会阻止既有删除流程。替代方案（REVOKE UPDATE）不可行：迁移与运行时用同一个数据库角色。

**D3. 写入与状态变更同一事务。**
- `approveRun(runId, user)` / `rejectRun(runId, user)`：`db.transaction` 内条件 `UPDATE ... RETURNING pending_approval`；命中 0 行返回 null、不写记录；命中则查 `run_steps.started_at`（`run_id + step_seq`）作 `waiting_since`，插入记录。路由把 `auth.user.id` 传进去。
- worker `expireApprovalTimeouts`：`RETURNING id, pending_approval`，对每条插 `timeout` 记录（`decided_by = null`），与状态更新同一事务。
- 记录插入失败则整个操作失败（宁可让批准报错，也不出现「状态变了但没记录」）。

**D4. 「已处理」页签受控于 URL。**
`/approvals` 默认「待审批」，`?view=done` 为「已处理」；页签是指向两个 URL 的链接（服务端渲染、无客户端状态，复用「流程图 / 列表」切换的外观，当前项带 `aria-current="page"`），可刷新、可深链。不用 Radix Tabs：它是客户端组件，而页签切换本质是导航。列表服务端渲染 + `Pager`，列：决定时间、智能体、工具名（多个用「、」）、决定（Badge：已批准 success / 已拒绝 destructive / 超时自动拒绝 secondary）、操作人（`users.name`，为空取 email；超时显示「—」，决定列已说明）、等待时长（`decided_at - waiting_since`，复用审批页的 `waitingTime` 格式）；行内「查看」进运行详情。空态「暂无审批记录」。
替代方案：独立菜单项「审批记录」——多一个入口，且与「审批」是一件事的两个页签。

**D5. 侧栏第二组按项控权。**
`nav-links.tsx`：第一组 `智能体、会话记录、运行记录、评测、告警、审批`；第二组标题「资源与配置」，项 `Skill 库`（全部用户）、`工具库`、`模型供应商`（`adminOnly`）；过滤后为空的组整组不渲染。成员看到第二组只有 Skill 库。

**D6. `ProcessGraph` 增加 `views` 属性。**
`views?: ("graph" | "list")[]`，默认两项；只有一项时不渲染切换栏并固定该视图。对话 `ProcessPanel` 传 `["list"]`，运行详情页不动。替代方案：对话里另写一份列表——重复 `ProcessGraph` 的列表实现。

**D7. 卡片按钮。**
`AgentCardActions`：`flex` 容器内顺序 `使用 / 调试`、`API key`，`发布` 加 `ml-auto` 并改为 `variant="outline"`。

## Risks / Trade-offs

- [迭代 4 之前的历史审批不会出现] → 文档注明；不回填。
- [`pending_approval` 形状若变，`tool_calls` 快照随之变] → 快照只取 `name / args`，解析用现有类型；变化时单测会红。
- [侧栏、审批页、对话框、卡片的 e2e 与视觉基线都要改] → 任务里逐项列出，先改用例再改实现。
- [触发器让将来「撤销误批」无法通过改记录实现] → 这是需求本意；将来若要撤销，新增一条反向记录。

## Migration Plan

migrate（0005 建表 + 触发器）→ worker（超时写记录）→ web（批准 / 拒绝写记录、页签、侧栏、对话框、卡片）。回滚：表保留无副作用，代码可独立回退。
