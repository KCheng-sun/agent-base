# list-pagination Specification

## Purpose
列表查询在数据量增长时保持固定的内存与响应开销：服务端分页、统一的参数与响应形状、页面可翻页且页码可分享。

## Requirements

### Requirement: 分页参数与响应形状
所有列表查询 SHALL 接受 `page`（从 1 起）与 `pageSize`（默认 20，上限 100）；查询 SHALL 在稳定排序后只返回该页记录，并带回满足筛选条件的总记录数。HTTP 列表接口 SHALL 把参数暴露为同名查询参数，响应保留原有数组键并新增 `pagination: { page, pageSize, total, totalPages }`；`page` 非正整数或 `pageSize` 不在 1–100 内 SHALL 返回 400。

#### Scenario: 翻页
- **WHEN** 共有 21 条记录，请求 `page=2&pageSize=20`
- **THEN** 数组里只有第 21 条，`pagination` 为 `{ page: 2, pageSize: 20, total: 21, totalPages: 2 }`

#### Scenario: 非法参数
- **WHEN** 请求 `page=0` 或 `pageSize=500`
- **THEN** 返回 400 并指出不合法的字段

#### Scenario: 不传分页参数
- **WHEN** 请求不带 `page` / `pageSize`
- **THEN** 返回第 1 页最多 20 条，`pagination.total` 为全量数

### Requirement: 覆盖范围
分页 SHALL 覆盖：智能体、运行、会话、Skill、工具、工具源、模型供应商、用例集、用例集详情的用例表、评测、告警规则、告警事件、智能体详情的版本表、用户列表接口。运行列表的指标（成功率、耗时等）SHALL 仍按全部筛选结果计算，不随页码变化；筛选条件 SHALL 与分页共存。

#### Scenario: 运行指标不受分页影响
- **WHEN** 某智能体有 60 条运行，请求第 1 页
- **THEN** 返回 20 条，指标按 60 条计算

### Requirement: 嵌套列表分页
嵌套在大记录下的列表 SHALL 同样服务端分页、参数与响应形状同上：会话回放中的运行列表、某运行的子运行与派生运行列表（可经运行列表按父运行 / 派生来源筛选得到）、用例集详情的用例表、评测报告的用例表。会话列表行 SHALL 不再内嵌该会话的全部运行，只带运行数与最后一条运行的摘要。

#### Scenario: 长会话回放
- **WHEN** 某会话有 120 条运行，用户打开回放并翻到第 3 页
- **THEN** 只加载第 41–60 条，分页器显示「第 3 / 6 页 · 共 120 条」

#### Scenario: 查看全部子运行
- **WHEN** 用户在某运行的详情页点击「查看全部子运行」
- **THEN** 进入按该运行为父运行筛选的运行列表页，可翻页

### Requirement: 页面分页器
列表页与详情页的表格 SHALL 在底部显示分页器：上一页、下一页、「第 x / y 页 · 共 n 条」；翻页 SHALL 通过 URL `?page=` 进行并保留现有筛选参数；只有一页时分页器 SHALL 不显示；URL 中非法的 `page` SHALL 当作第 1 页。

#### Scenario: 带筛选翻页
- **WHEN** 运行页按状态筛选后有 2 页，点击「下一页」
- **THEN** URL 变为 `?status=…&page=2`，表格显示第 2 页，筛选保持
