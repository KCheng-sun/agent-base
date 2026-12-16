# Design

## Context

技术方案与取舍见 [迭代 3 设计](../../../docs/superpowers/specs/2026-12-15-iteration-3-design.md)（D1 分页、D2 流程图、D3 评测编辑），本文件只写落地细节。

现状：12 个 `list*` 函数全部无 `LIMIT`，页面都是服务端组件直接调用；`listRuns` 已带筛选与指标；会话列表行内嵌全部运行但 UI 没用到；运行详情与对话过程面板共用 `ProcessTree`（原生 `<details>` 嵌套列表）；`/v1/runs/{id}/events` 已提供 SSE（cookie 可用），`readRunEvents` / `triggersRefresh` 在 `chat-model.ts`；`PATCH /api/evaluations/{id}` 已支持 `name / rubric / judge / sampleRate` 与在线启停，但没有守卫也没有 UI。

## Goals / Non-Goals

**Goals:**
- 列表接口与页面（含嵌套列表）的内存 / 响应开销与总量无关。
- 流程图成为运行详情与对话面板的默认视图，运行未结束时实时刷新，e2e 稳定选择器延续。
- 评测编辑 UI 与「新建评测」同构。

**Non-Goals:**
- 游标分页、无限滚动、列排序。
- 修改已完成的离线评测的 judge / rubric。
- 修改已结束运行的历史步骤。

## Decisions

1. **分页实现：`packages/db` 加 `paginate()` 助手，web 各 `list*` 统一返回 `{ items, total }`。** 助手接收 drizzle 查询与 `{ page, pageSize }`，追加 `limit/offset` 与 `sql<number>\`count(*) over() as total\``，0 行时 total 取 0；`pageSize` 夹在 1–100。备选「每个函数各写两遍 count 查询」——重复且多一次往返。
2. **API 层：路由用统一 zod `pagingSchema` 解析 `page / pageSize`，不合法 400；响应保留数组键 + `pagination`。** 页面层忽略非法 `?page=`。备选「改响应为 `{ items, pagination }`」——破坏所有现有调用与 e2e。
3. **`listRuns` 的指标继续走 `computeRunMetrics`（SQL 聚合）**，与分页查询分开；筛选对象原样传给两者。
4. **嵌套列表分页不新开路由，复用列表接口 + 筛选：**
   - 会话回放的运行列表 → `GET /api/runs?sessionId=&page=`（`listRuns` 已有 sessionId 筛选），回放区挂 `Pager`。
   - 子运行 / 派生运行 → `listRuns` 新增 `parentRunId` / `forkedFromRunId` 筛选；运行详情页只显示前 20 条 + 「在运行记录中查看全部 N 条」链接到 `/runs?parent=<id>` / `/runs?forked=<id>`。
   - 用例集详情用例表 → `GET /api/datasets/{id}?page=`，`getDataset` 的 `cases` 分页。
   - 评测报告用例表 → `GET /api/evaluations/{id}?page=`，`report.cases` 分页；`scoreSummary` 仍按全部用例计算。
   - 会话列表行去掉 `runs` 数组（UI 未使用），改为 `runCount` + `lastRun` 摘要。
5. **流程图组件 `ProcessGraph`**（`apps/web/src/components/process-graph.tsx`）：
   - 布局：CSS grid（主干 / 子框），节点卡片间用绝对定位的 `<svg>` 画竖线 + 箭头；子智能体子流程包在带标题的 `<fieldset>` 风格容器框内，与父节点用折线连接。不计算自由坐标，连线只依赖卡片间距。
   - 状态：`selectedSeq`、`collapsedIds`（子智能体容器框默认全部展开，只记用户收起的；子运行详情按需 fetch）、`view: "graph" | "list"`、`live`（运行未结束时订阅 `/v1/runs/{id}/events`，`step` / `status` 事件触发重取 `GET /api/runs/{id}` 并重建节点，终态时停止）。节点状态由步骤的 `finished_at` / `error` 与运行状态推出：进行中 / 等待批准 / 失败 / 完成。
   - 节点详情用 `Sheet`（右侧，`SheetTitle` = 节点名），内容：输入 / 输出 / token / 耗时 / 错误 / 失败尝试 + 「从此处重跑」「打开子运行」；Esc 关闭并回焦。
   - `ProcessPanel`（对话）复用 `ProcessGraph`，子智能体容器框在窄屏全宽。
   - 节点保留 `data-node-kind` / `data-seq`；现有 e2e 改到图节点上，「列表视图」保留一条用例。
6. **评测编辑守卫放在 `updateEvaluation`**：按 `kind` 判断，离线评测带 `rubric / judge / sampleRate` 返 `{ error }` → 路由 409。UI 为 `evaluation-edit-dialog.tsx` + `evaluation-edit-form.tsx`，字段集按 kind 裁剪。
7. **`Pager` 组件**（`apps/web/src/components/pager.tsx`）：服务端组件，`<Link>` 保留查询串，`aria-label="分页"`；只有一页时返回 null。`ui-patterns.md` 补「长列表 → 页脚 `Pager`」「流程图节点 → 按钮 + 右侧 `Sheet`」两行。

## Risks / Trade-offs

- API 默认 20 条是兼容性收紧：README 与接入文档写明；e2e harness 取全量的地方加 `pageSize=100`。
- 流程图用绝对定位 SVG 连线，依赖固定卡片高度差——节点多行文本时用 `min-h` 固定间距；复杂结构（并行分支）目前不存在。
- 实时刷新每个 step 事件重取一次详情；步骤很多的运行请求数等于步数，单次运行可接受。
- 测试改动面大（9 个测试文件直接调 `list*`）：机械替换 `listX()` → `(await listX()).items`，用共享 fixture 减少重复。
