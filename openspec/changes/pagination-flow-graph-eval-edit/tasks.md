# Tasks

## 1. 分页基础

- [x] 1.1 `packages/db` 新增 `paginate(query, { page, pageSize })` 助手（`limit/offset` + `count(*) over()`，0 行 total=0，pageSize 夹 1–100）与 `pagingSchema`（page ≥ 1、pageSize 1–100）；单测覆盖两页、0 行、越界夹值
- [x] 1.2 `apps/web/src/components/pager.tsx`（服务端组件，上一页 / 下一页 outline 按钮 + 「第 x / y 页 · 共 n 条」，`<Link>` 保留查询串，一页时不渲染）；`ui-patterns.md` 新增「长列表 → 页脚 Pager」「流程图节点 → 按钮 + 右侧 Sheet」两行

## 2. 服务端列表分页

- [x] 2.1 `listAgents`、`listSkills`、`listTools`、`listSources`、`listProviders`、`listDatasets`、`listEvaluations`、`listAlertRules`、`listAlertEvents` 改为 `{ items, total }` + 稳定排序；每个函数一条单测（造 pageSize+1 条 → 两页、total 正确）
- [x] 2.2 `listSessions` 分页（筛选保留；行内去掉 `runs` 数组，改 `runCount` + `lastRun` 摘要）、`listVersions(agentId)` 分页、`getDataset` 用例表分页、用户列表接口分页；单测覆盖会话行摘要与用例分页
- [x] 2.3 `listRuns` 加 `{ items, total }` 与 `parentRunId` / `forkedFromRunId` 筛选，指标仍按全部筛选结果计算；`RunDetail.childRuns` / `forkedRuns` 只带前 20 条 + 总数；单测：60 条运行取第 1 页 → 20 条、指标按 60 条；按父运行筛选分页
- [x] 2.4 `getEvaluationReport` 用例表分页（`scoreSummary` 仍按全部用例）；单测

## 3. API 路由

- [x] 3.1 列表路由解析 `page / pageSize`（`pagingSchema`，不合法 400）并在响应加 `pagination`：agents、runs（含 `parentRunId` / `forkedFromRunId` 筛选参数）、sessions、skills、tools、tool-sources、model-providers、datasets、datasets cases、evaluations、alerts、alerts/events、agents versions、users、sessions/[id]（运行分页）、datasets/[id]、evaluations/[id]；路由测试覆盖 `page=0` → 400 与 `pagination` 形状
- [x] 3.2 README 与接入文档写明列表接口默认 20 条、`pageSize` 上限 100；e2e harness 里需要全量的调用加 `pageSize=100`

## 4. 页面接入

- [x] 4.1 智能体、运行、会话、Skill、工具、供应商、评测、告警页读取 `?page=` 并挂 `Pager`（保留筛选参数）；非法 `page` 当第 1 页
- [x] 4.2 嵌套列表：智能体详情版本表、用例集详情用例表、评测报告用例表、会话回放运行列表挂 `Pager`；运行详情子运行 / 派生运行显示前 20 条 + 「查看全部」链接；运行页支持 `parent` / `forked` 筛选
- [x] 4.3 e2e：运行页带筛选翻页（URL 含 `status=…&page=2`、表格换页、筛选保持）；会话回放翻页；一页以内不渲染分页器；视觉基线刷新

## 5. 运行流程图

- [x] 5.1 `process-graph.tsx`：纵向主干布局、SVG 连线、子智能体带标题容器框、节点角标（失败 / 重试 k 次 / 已切备选 / 等待批准 / 进行中）、`data-node-kind` / `data-seq`；单测（静态渲染含节点、连线与角标文案）
- [x] 5.2 节点详情右侧 `Sheet`（输入 / 输出 / token / 耗时 / 错误 / 失败尝试 / 从此处重跑 / 打开子运行），Esc 关闭回焦；「流程图 / 列表」切换；实时模式：运行未结束订阅 `/v1/runs/{id}/events`，`step` / `status` 事件重取详情，终态停止；单测
- [x] 5.3 运行详情页接入（「步骤时间线」改「运行流程图」）；`ProcessPanel` 换成 `ProcessGraph`；`chat-message.test.tsx` 调整
- [x] 5.4 e2e 迁移：`runs.spec`、`iteration2.spec` ⑤、`compose/full-chain.spec`、`demo-tour.spec` 改到图节点与抽屉；a11y 用例覆盖流程图与列表两种视图；视觉基线刷新

## 6. 评测编辑

- [x] 6.1 `updateEvaluation` 守卫：离线评测带 `rubric / judge / sampleRate` → 409「离线评测已结束，只能改名」；路由测试（在线可改全部、离线改名成功、离线改 judge 409）
- [x] 6.2 `evaluation-edit-dialog.tsx` + `evaluation-edit-form.tsx`（名称 / 评分标准 / judge；在线加抽样率；离线只留名称并说明）；评测列表行加「编辑」
- [x] 6.3 e2e：编辑在线评测改名与评分标准后列表更新；编辑离线评测只能改名

## 7. 验证

- [x] 7.1 `pnpm -r typecheck`、根目录 `pnpm test`、`next build` 全绿
- [x] 7.2 全套 e2e（含视觉）与 `test:e2e:compose` 通过；逐条核对 `specs/` 需求
