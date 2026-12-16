# Proposal

## Why

迭代 4 演示暴露了两个缺口：**批准 / 拒绝事后查不到**——批准只翻状态、清 `pending_approval`，运行恢复后与普通成功运行无异，谁批的、什么时候批的、批的是什么参数一概没有记录；审批页也只有「待审批」，没有历史。同时几处界面按用户试用反馈需要收口：对话框里的过程面板不需要图形视图，智能体卡片按钮排布不顺手，侧栏「管理」组只有两项显得孤立。

## What Changes

- **审批留痕**：新增只追加的审批记录表；批准、拒绝、超时自动拒绝各写一条（运行、步骤、决定、操作人或「超时」、时间、待批准的工具与参数、开始等待的时间）。记录 MUST NOT 被修改。
- **审批历史页签**：审批页增加「已处理」页签，按时间倒序列出审批记录（时间、智能体、工具、决定、操作人、等待时长），可点进运行详情；纯展示，无任何修改操作。
- **对话框过程面板只留列表**：去掉图形 / 列表切换，只以列表展示；流程图仍只在运行详情页提供。
- **智能体卡片按钮重排**：左「使用 / 调试」「API key」，右「发布」；「发布」改为边框按钮。
- **侧栏重新归类**：第一组「智能体、会话记录、运行记录、评测、告警、审批」，第二组改名「资源与配置：Skill 库、工具库、模型供应商」；工具库、模型供应商仍仅 admin 可见，Skill 库对所有登录用户可见（权限不变）。

不做：邮件通知通道、消息里带一键审批链接（用户决定暂缓）；运行记录列表不加新列。

## Capabilities

### New Capabilities

（无）

### Modified Capabilities

- `run-approvals`：新增「审批留痕」需求；「审批中心」增加「已处理」页签。
- `ui-app-shell`：侧边栏分组与命名调整，管理组改为按项控权的「资源与配置」。
- `agent-chat`：过程面板只以列表视图展示，不再提供图形视图。

## Impact

- **依赖顺序**：本变更与尚未归档的 `approval-center-ssrf` 同时修改 `ui-app-shell` 与 `run-approvals`，必须先归档 `approval-center-ssrf` 再实施本变更，否则归档时同一需求会被两个 delta 覆盖。
- **数据库**：新迁移 `0005_approval_decisions.sql`（新表 + 禁止 UPDATE 的触发器），对存量数据无影响；迭代 4 之前的历史审批不会补录。
- **代码**：`packages/db`（schema、迁移）；`apps/web`（`runs.ts` 的 `approveRun` / `rejectRun` 改为事务并记录操作人、approve / reject 路由、`approvals.ts` 新增列表查询、审批页、`nav-links.tsx`、`process-graph.tsx`、`process-panel.tsx`、`agent-card-actions.tsx`）；`apps/worker`（`approval-timeout-scanner.ts` 写超时记录）。
- **测试**：web / worker 单测、`approvals.spec.ts`、`shell.spec.ts`、`chat.spec.ts`、`agents.spec.ts`、视觉基线。
- **文档**：`apps/web/docs/ui-patterns.md`（卡片操作排布、侧栏分组）、`apps/web/docs/api.md`（批准 / 拒绝写入审批记录）、README 升级注意（迁移 0005）。
- 不新增 npm 依赖。
