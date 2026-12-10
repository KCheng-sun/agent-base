# 后台界面模式（ui-patterns）

适用于 `apps/web/src/app/(app)` 下的全部页面和登录页。**改任何页面的布局、控件或交互前先读这里，照做；表里没有的场景，先补这里再写代码。** 规格来源：`openspec/changes/web-ui-redesign/specs/`。

## 1. 容器：新建 / 编辑 / 详情 / 确认

| 场景 | 用什么 | 规则 | 例子 |
|---|---|---|---|
| 列表页的「新建」，不超过 5 个字段、单步 | `Dialog`（模态弹窗） | 必须有 `DialogTitle`；Esc 可关；关闭后焦点回到触发按钮，页面不跳转 | 新建智能体、注册 MCP 源、注册 HTTP 工具、新建供应商、新建 Skill |
| 多步、长文本或多分区的创建 / 编辑 | 独立页面 | 不做成弹窗 | 智能体详情页的配置 |
| 某行的详情速览、筛选面板 | `Sheet`（侧边抽屉） | 必须有 `SheetTitle` | 目前未用，出现时照此 |
| 删除等不可逆操作 | `AlertDialog`（确认框） | 标题 + 一句后果说明；「取消」不做任何变化；确认后执行并反馈 | 删除智能体 |
| 悬停速览 / 点击看小内容 | `HoverCard` / `Popover` | 目前未用 | — |

同一类操作全站只用一种容器。依据：shadcn 官方 skill 的 `rules/composition.md`。

## 2. 反馈

| 情况 | 做法 | 不要 |
|---|---|---|
| 创建 / 更新成功 | `toast.success("已创建 …")`，然后 `router.refresh()` 刷新列表 | 只静默刷新 |
| 表单提交被服务端拒绝 | 表单保持打开，就地显示错误，已填内容保留 | 关掉表单或清空 |
| 非表单操作失败（审批、开关、删除） | `toast.error(服务端返回的信息)` | `window.alert()`、`window.confirm()` |
| 破坏性操作完成 | `toast.success` | — |
| 请求进行中 | 触发按钮 `disabled` + Spinner；连点不重复请求 | 只靠 `busy` 变量不显示状态 |

## 3. 加载、空数据、状态

- 路由切换时的加载：`(app)/loading.tsx` 的骨架屏，形状与真实布局一致。
- 客户端取数：`Skeleton` 占位，不留空白。
- 空状态：`Empty`（图标 + 标题 + 一句说明 + 有权限时的「新建」入口），不要只放一行灰字。
- 单字段布尔（如工具的「敏感」）：`Switch` 就地切换；成功 `toast.success`，失败回到原值并 `toast.error`。
- 状态与类型：`Badge` 变体——成功 / 已发布 `success`，进行中 `info`，待审批 / 草稿 `warning`，失败 `destructive`。

## 4. 列表与表单

- 多条同类记录用 `Table`（运行记录、工具、MCP 源、供应商、Skill）；智能体用等宽卡片网格。
- 筛选栏：`Select` / `Input` 与「筛选」按钮同一行；日期用浏览器原生日期框套 `Input` 样式，不引日历组件。
- 表单：两栏栅格 `grid gap-6 sm:grid-cols-2`，长文本字段（提示词、Schema、Skill 正文）`sm:col-span-2`；标签在控件上方；错误文字在字段下方。

## 5. 页面骨架

- 每页以 `PageHeader` 开头：`h1` 标题 + 可选一行说明 + 右侧主操作。
- 分区标题用 `SectionTitle`（`h2`）；卡片内标题用 `h3`。
- 页边距 `p-6 md:p-8`，区块间距 `gap-6`。

## 6. 颜色与文案

- 只用语义令牌：`bg-primary`、`text-success`、`bg-muted`、`border-border`……；不写 `bg-blue-600`、`bg-white` 这类调色板裸色类和内联颜色。
- 下拉、复选、开关、弹窗只用 `src/components/ui/` 下的 shadcn 组件，不用浏览器原生控件。
- 枚举文案统一走 `src/lib/ui/labels.ts`（`providerTypeLabel` 等），不把 `openai-compatible`、`mcp-http` 这类内部标识直接显示给用户。

## 7. 新增页面的顺序

1. `PageHeader`
2. 列表：`Table` 或卡片网格
3. 筛选：`Select` / `Input`
4. 空状态：`Empty`
5. 加载：骨架屏
6. 操作反馈：toast
7. 枚举文案：`labels.ts`
8. 测试：先改 `apps/web/e2e/` 用例（含 `a11y.spec.ts` 的页面清单）让它失败，再改实现

## 8. 场景索引

对应 `openspec/changes/web-ui-redesign/specs/ui-interaction-patterns/spec.md`：

| 规格场景 | 本文位置 |
|---|---|
| 注册 HTTP 工具 | §1 |
| 键盘关闭 | §1 |
| 智能体详情 | §1 |
| 新建智能体成功 | §2 |
| 校验失败 | §2 |
| 审批被拒绝 | §2 |
| 删除智能体 | §1、§2 |
| 重复点击 | §2 |
| 首次进入 | §3 |
| 空的 Skill 库 | §3 |
| 切换敏感标记 | §3 |
| 查阅规则 | 本文件 |
