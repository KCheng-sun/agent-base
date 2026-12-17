# 后台界面模式（ui-patterns）

适用于 `apps/web/src/app/(app)` 下的全部页面和登录页。**改任何页面的布局、控件或交互前先读这里，照做；表里没有的场景，先补这里再写代码。** 规格来源：`openspec/changes/web-ui-redesign/specs/`。

## 1. 容器：新建 / 编辑 / 详情 / 确认

| 场景 | 用什么 | 规则 | 例子 |
|---|---|---|---|
| 列表页的「新建 / 导入」，单步、一屏放得下 | `Dialog`（模态弹窗） | 必须有 `DialogTitle`；Esc 可关；关闭后焦点回到触发按钮，页面不跳转 | 新建智能体、注册 MCP 源、注册 HTTP 工具、新建供应商、新建 Skill、导入 Skill 压缩包 |
| 列表里某一行的轻量编辑 | 该行的 `Dialog` | 触发按钮写在「操作」列；标题带上记录名（`编辑工具「x」`） | HTTP / MCP 工具编辑 |
| 多步、长文本或多分区的创建 / 编辑 | 独立页面 | 不做成弹窗 | 智能体详情页、Skill 编辑页（`/skills/[id]`） |
| 某行的详情速览、筛选面板 | `Sheet`（侧边抽屉） | 必须有 `SheetTitle` | 目前未用，出现时照此 |
| 删除等不可逆操作 | `AlertDialog`（确认框） | 标题 + 一句后果说明；「取消」不做任何变化；点确认后弹窗立即关闭，结果用 toast 反馈（不在弹窗里维持加载态）；若后端返回 409 与 `agents` 占用名单，在错误 toast 中列出占用智能体名 | 删除智能体、删除工具、删除 MCP 源、删除 Skill、删除 Skill 附件 |
| 点击看小内容 / 轻量弹层 | `Popover` | 运行记录筛选栏的日期选择（`Popover` + `Calendar`，见 §4） | — |
| 会话内可展开的辅助信息（摘要、长说明） | `Collapsible`（默认折叠） | 触发行是「一句话说明 + 展开箭头」，展开后正文在同一位置铺开、不遮挡其它内容；没有内容时整个块不渲染；对话流里每条回答内的过程 / 思考折叠仍用原生 `<details>` | 会话摘要块 `SessionSummaryBanner`（会话记录页回放区头部、对话弹窗消息区顶部） |
| 占位高的图形（运行流程图） | 独立渲染区 | 图放在固定上限高度、内部滚动的容器里，自带「缩小 / 放大 / 重置」工具栏（50%–200%，步进 25%），缩放只作用于图、不改变页面其它部分；不放大会撑开页面的图、不用浏览器缩放替代 | 运行详情页与对话过程面板的 `ProcessGraph` |
| 运行流程图的节点详情 | 右侧 `Sheet` 抽屉 | 节点是可聚焦的按钮，点击在右侧抽屉展示完整输入 / 输出 / 耗时 / 错误与「从此处重跑」；Esc 关闭并回焦；子智能体子流程画在带标题的容器框内；不用弹窗、不用页面内面板 | 运行详情页与对话过程面板的 `ProcessGraph` |
| 长文档（API 接入文档） | 独立页：`PageHeader` + `Streamdown` 渲染仓库 `docs/api.md`（唯一来源） | 自托管不依赖外网链接；入口放在 API key 弹窗，不进侧栏导航 | `/docs/api` |
| 同一内容的几个互斥视图（审批页的「待审批 / 已处理」、流程图的「流程图 / 列表」） | `components/view-switch.tsx` 的 `ViewSwitch`：灰底容器 + 选项，链接式传 `href`、按钮式传 `onClick` | 选中项必须一眼可辨：白底 + 阴影浮起（`data-state="active"`，外观同 shadcn Tabs），未选项透明灰字；链接式用 `aria-current="page"`，按钮式用 `aria-pressed`。视图由 URL 决定时用链接式：可刷新、可深链、不用客户端 Tabs，服务端只查当前视图的数据 | 审批页 `/approvals`（`?view=done`）、运行详情页流程图切换 |
| 大号工作区（对话弹窗） | `DialogContent` 放宽到 `sm:max-w-5xl`、高度 `h-[85dvh]`，窄屏铺满 | 必须有 `DialogTitle`；内部为「左侧历史会话栏 + 右侧消息区」两栏，窄屏下会话栏收起；关闭不跳页、不丢后台运行（重开可从会话栏续接） | 智能体卡片的「使用 / 调试」 |
| 密钥查看 | `Dialog` + 值默认掩码 + 显示 / 隐藏按钮 + 复制 | 弹窗内附带带本智能体 id 的 curl 示例（可复制）和「完整接入文档」站内链接——光给 key 调用方不知道怎么接； 重置走 `AlertDialog` 二次确认；旧值无法还原时在弹窗内就地说明，不弹 toast 代替；查询失败显示「加载失败 + 重试」，不退化成「尚未签发」（那会露出能顶掉线上 key 的签发按钮）；剪贴板不可用（内网 http）时复制要 `toast.error` 提示 | 智能体卡片的「API key」 |

弹窗表单固定拆成两个文件：外层组件持有 `open` 状态、放 `DialogTrigger` / `DialogTitle` / `DialogDescription`，内层表单只管字段和提交，通过 `onCreated` / `onCancel` 回调通知外层关闭（见 `agents/agent-create-dialog.tsx` + `agent-create-form.tsx`）。弹窗页脚固定为「取消」（`variant="outline"`）+ 主按钮。

`DialogContent` 一律加 `max-h-[calc(100dvh-2rem)] overflow-y-auto`：上游组件没有最大高度，矮屏上长表单会把标题和关闭按钮顶出屏幕。

会随数据变长的后台表格（工具库、MCP 源）：承载表格的 `Card` 加 `[&>[data-slot=table-container]]:max-h-[32rem]`——`Table` 自带的容器已经是滚动端口（`overflow-x-auto`），限高要加在它上面，`thead` 的 sticky 才相对它生效；`TableHeader` 加 `sticky top-0 z-10 bg-card` 吸顶。行数少时不出滚动条、布局不变。

同一类操作全站只用一种容器。依据：shadcn 官方 skill 的 `rules/composition.md`。

## 2. 反馈

| 情况 | 做法 | 不要 |
|---|---|---|
| 创建 / 更新成功 | `toast.success("已创建「…」")`，然后 `router.refresh()` 刷新列表 | 只静默刷新 |
| 表单提交被服务端拒绝 | 表单保持打开，就地显示错误（`role="alert"`），已填内容保留 | 关掉表单或清空 |
| 只校验不保存的操作（「测试连接」） | 成功 `toast.success`；失败按上一行就地显示 | 成功也写进表单 |
| 非表单操作失败（审批、开关、删除、发布、回滚、签发 key、上传附件） | 页内 `toast.error`：只要成败结果的走 `lib/ui/mutate.ts` 的 `mutate()`（审批、发布、回滚、上传附件，显示服务端原因）；需要响应体或随后跳转的自行 `try/catch`（签发 key、删除显示服务端原因，开关为固定文案） | `window.alert()`、`window.confirm()` |
| 破坏性操作完成 | `toast.success` | — |
| 请求进行中 | 触发按钮 `disabled`（变淡即进行中状态），连点不重复请求 | 只靠 `busy` 变量不禁用按钮 |

页面内的保存结果：智能体详情草稿保留在表单旁 `role="status"`；其余页面与弹窗保存统一走 `toast.success`。

## 3. 加载、空数据、状态

- 路由切换时的加载：`(app)/loading.tsx` 的骨架屏，形状与真实布局一致。
- 客户端取数：`Skeleton` 占位，不留空白。
- 空状态：`Empty`（图标 + 标题 + 一句说明 + 有权限时的「新建」入口），不要只放一行灰字。**列表为空时「新建」入口只放在空状态里，页头不放；列表非空后入口回到页头**——全屏始终只有一个同名按钮（读屏不困惑，e2e 严格模式也不冲突）。
- 单字段布尔（如工具的「敏感」）：`Switch` 就地切换；成功 `toast.success`，失败回到原值并 `toast.error`。
- 状态与类型：`Badge` 变体——成功 / 已发布 `success`，进行中 `info`，待审批 `warning`，草稿 `secondary`（中性），失败 `destructive`。
- 失败原因：`Alert variant="destructive"`（标题「运行失败」+ 原因），不用红色文字；对话里的失败回答同样用它。表单里单条的校验失败才用 `text-destructive` 小字。
- 异步还原的历史内容（切换会话、回放）：还原期间禁用会覆盖它的操作（输入框），空位显示「加载对话…」；不要让用户在半截状态下操作。
- 可滚动的内容流（对话消息区）：只有视图贴着底部才自动跟随新内容，用户上滑回看时不拉回；用户自己发消息或切换内容时重新贴底。
- 对话里的过程面板只有列表视图且只展示步骤（`ProcessGraph` 传 `views={["list"]} forkable={false}`）：图形流程图与「从此处重跑」统一在运行记录的详情页，对话框里不占地方也不加切换。
- 需要用户处理的一块内容（如「待批准操作」）：`Card role="region" aria-label="…"`，用令牌色描边（`border-warning`）。**把带 `aria-label` 的容器换成 `Card` 之类的组件时，要把 `role` / `aria-label` 一起带上**，否则地标会丢。
- 数值 0 且业务上表示「暂无」（排队中运行的耗时、Token）显示「—」。

## 4. 列表与表单

- 多条同类记录用 `Table`，外包一层 `Card className="gap-0 overflow-hidden py-0"`（运行记录、工具、MCP 源、供应商、Skill、版本）；智能体用等宽卡片网格。窄屏下表格在卡片内横向滚动；主区 `<SidebarInset className="min-w-0">` 且含表格的 `grid` 容器带 `min-w-0`，避免宽内容撑出整页横向滚动。
- 条数会增长的列表（含嵌套列表：会话回放、用例表、评测报告、版本表）一律服务端分页，默认 20 条/页；卡片底部挂 `Pager`（`上一页` / `下一页` `outline` 按钮 + 「第 x / y 页 · 共 n 条」），翻页走 URL `?page=` 并保留筛选参数，第 1 页不带 `page`；只有一页时不渲染。不做滚动加载。
- 表格里可能很长的说明列（如工具库的「说明」）限定最大宽度（如 `max-w-md`）并用 `TruncatedText` 单行省略；仅在实际溢出时用 shadcn `Tooltip` 悬浮（及键盘聚焦）展示全文，短文本不弹重复提示。
- 任何 `truncate` 的网格 / 弹性子项必须带 `min-w-0`（如历史会话项），否则 nowrap 文本会把列撑宽、让列表出横向滚动条。
- 自动增高的多行输入（shadcn `Textarea` 自带 `field-sizing-content`）必须加 `max-h-40 overflow-y-auto`：超过约 8 行后内部滚动，不把弹窗撑满。
- 「操作」列右对齐；每行的同名按钮用 `aria-label="编辑 <记录名>"` 区分。
- 筛选栏：`Select` / `Input` 与「筛选」按钮同一行；日期用 `runs/date-field.tsx`（`Popover` + `Calendar`）：触发按钮与 `Input` 同高同宽，选中值写进同表单的隐藏域（`Input type="hidden"`，为空时不渲染）随「筛选」提交，弹层内给「清除」。
- `SelectContent` 默认 `position="popper"`：列表从触发器下方展开、与触发器等宽，不遮挡触发器；选中项带底色和对勾。
- 表单：两栏栅格 `grid gap-6 sm:grid-cols-2`，长文本字段（提示词、Schema、Skill 正文）`sm:col-span-2`；标签在控件上方；错误文字在字段下方。
- `Select`：Radix 不接受空串，「无 / 全部」这类空选项用固定占位值（`none`、`all`），提交前再换算回 `null`。上下级联动（供应商 → 模型）用受控 `value`，上级变化时把下级落到第一个合法值。
- 复选列表：`Checkbox` + `Label htmlFor`（`className="font-normal"`），靠 `name` / `value` 参与表单提交。数量可能很多的挂载列表（智能体详情页的「工具」「Skills」）保留标题在滚动区外，列表自身用 `max-h-72 overflow-y-auto pr-1` 独立滚动，少项时自然收缩。
- 在 `Card` 上分栏必须同时写 `grid`（如 `md:grid md:grid-cols-2`）：`Card` 自带 `flex flex-col`，只写 `grid-cols-*` 不会生效。并排的两栏加 `content-start`，否则矮的一栏会被撑到下面。
- 卡片的操作按钮组放 `CardFooter`，用 `flex flex-wrap gap-2`，主操作（如「使用 / 调试」）与 `outline` 次要操作（「API key」）在左，需要与日常操作分开的操作（「发布」，`outline` + `ml-auto`）靠右；不要把「发布」做成实心主色——发布是偶发动作，不该抢「使用 / 调试」的视觉重心；每张卡片的同名按钮用 `aria-label="<操作> <记录名>"` 区分。卡片标题行右侧有徽标时，跨列元素（如分隔线）要加 `col-span-full`。
- 文件上传（Skill 导入 `.zip`、Skill 附件上传）：统一使用自定义上传按钮或虚线上传区，底层 `<input type="file">` 仅用 `sr-only` 供无障碍与测试触发，不裸露浏览器原生「选择文件 未选择文件」外观。
- 多行键值对（HTTP 工具自定义请求头）：每行「键名 + 值 + 删除」并配「添加请求头」按钮；编辑既有加密项时键名只读、值框以脱敏掩码作 `placeholder`，留空保留原密文。
- Radix 的 `Select` / `Checkbox` 在 `<form>` 内会自带隐藏的原生控件参与提交，这是组件内部行为；页面代码里仍然不写原生控件。

## 5. 页面骨架

- 每页以 `PageHeader` 开头：`h1` 标题 + 可选一行说明 + 右侧主操作。只有一种记录的列表页，主操作就是它的「新建」。
- 一页有两张表（工具库）：每张表上方一行「`SectionTitle` + 右侧该表的新建按钮」。
- 详情 / 编辑页：`PageHeader`（标题为记录名，返回入口放 `actions`）+ 若干分区，每个分区 = `SectionTitle`（`h2`）+ `Card`；卡片内标题用 `h3`。
- `PageHeader` 固定为「切换侧边栏按钮 + 竖分隔线 + 标题」，不要让按钮紧贴标题。
- `Card` 默认**没有横向内边距**：内容放进 `CardHeader` / `CardContent` / `CardFooter`，或显式写 `px-6`（`px-4`）；直接放子元素又只写 `gap-6`，内容会贴着左右边框。
- 页边距 `p-6 md:p-8`，区块间距 `gap-6`。
- 主从两栏页（会话记录）：`md` 起页面骨架用 `md:h-[calc(100dvh-4rem)] md:grid-rows-[auto_minmax(0,1fr)]`（4rem 是主区上下内边距），卡内分栏 `min-h-0 flex-1 md:grid-rows-[minmax(0,1fr)]`，两栏各自 `md:overflow-y-auto`，整页不滚动；栏内的筛选表单 `md:sticky md:top-0 md:bg-card`；回放区消息列铺满栏宽，不沿用对话弹窗的居中 `max-w-3xl` 列；窄屏保持单栏、整页滚动。

## 6. 颜色与文案

- 只用语义令牌：`bg-primary`、`text-success`、`bg-muted`、`border-border`……；不写 `bg-blue-600`、`bg-white` 这类调色板裸色类和内联颜色。唯一例外是品牌标识：SVG 只有 `src/app/icon.svg` 一份（同时是 favicon，渐变色阶写死为品牌色），页面用 `<BrandMark />` 引用，不在页面里内联 SVG。
- 按钮、输入框、文本域、文件选择、下拉、复选、开关、弹窗一律用 `src/components/ui/` 下的 shadcn 组件；页面代码里不出现小写的 `<button>` `<input>` `<textarea>` `<select>`（`tests/ui-conventions.test.ts` 把关）。
- 枚举文案统一走 `src/lib/ui/labels.ts`（`providerTypeLabel` 等），不把 `openai-compatible`、`mcp-http` 这类内部标识直接显示给用户；新增枚举先加映射和单测，再用到页面。
- 数值带单位时用半角空格隔开（`150 ms`、`5 Token`），全站一致。
- shadcn 组件自带的英文读屏文案（`dialog.tsx` / `sheet.tsx` / `sidebar.tsx` 标题栏关闭按钮的「Close」等）已改为中文；`dialog.tsx` 里 `DialogFooter` 自带的「Close」按钮应用内没用到，没有改。重新生成这些组件后要重改。

## 7. 新增页面的顺序

1. `PageHeader`
2. 列表：`Table` 或卡片网格
3. 筛选：`Select` / `Input`
4. 空状态：`Empty`
5. 加载：骨架屏
6. 操作反馈：toast
7. 枚举文案：`labels.ts`
8. 测试：先改 `apps/web/e2e/` 用例（含 `a11y.spec.ts` 的页面清单）让它失败，再改实现

e2e 写法上踩过的坑：

- `Select` 统一写成「点触发器 → 点 option」；标签有包含关系时（「模型」与「回退模型」）用 `getByLabel(…, { exact: true })`。
- 日期字段：`getByLabel("开始日期" | "结束日期")` 点开弹层，在 `dialog` 里点 `td[data-today] button`（react-day-picker 10 把 `data-today` 挂在 `<td>` 上，不是 `<button>` 上）或底栏「今天」（`exact: true`）/「清除」；断言列表位置时比较 `listbox` 与触发器的 `boundingBox()`，不要读动画中的样式。
- 页面内容里出现与导航同名的链接时，限定在地标内（`getByRole("navigation", { name: "主导航" })`）。
- 不要用「页面里没有 `select`」判断是否用了原生控件（原因见 §4）。
- dev 模式按需编译，冷访问 2–6 秒；`e2e/global-setup.ts` 开跑前预热了所有页面与接口，页面首个断言仍给 `timeout: 60_000`，其余不要靠加长超时掩盖问题。
- `playwright test a.spec.ts b.spec.ts -g "…"` 的 `-g` 作用于所有文件，不匹配的用例会被静默跳过；多文件时不要带 `-g`。
- `getByText(x).first()` 可能选中隐藏元素（表单里 Radix Select 自带的隐藏 `<option>` 就排在表格前面），等内容用 `getByText(x).filter({ visible: true }).first()`，或限定到表格 / 地标内。
- 给 pnpm 脚本传参不要加 `--`（会被原样转给 Playwright，变成用例过滤器）：`pnpm test:e2e:visual --update-snapshots`。
- 截图用例里，页面上会出现的随机值（端口、时间）在造数据时写死。
- 样式改动后跑 `pnpm test:e2e:visual` 与基线比对（登录页与各后台页共 14 张，在 `e2e/visual/pages.spec.ts-snapshots/`）；是有意改的就用 `pnpm test:e2e:visual --update-snapshots` 更新并把新基线一起提交。基线依赖本机字体渲染，所以不进默认的 `test:e2e`。

## 8. 场景索引

对应 `openspec/changes/web-ui-redesign/specs/ui-interaction-patterns/spec.md`：

| 规格场景 | 本文位置 |
|---|---|
| 注册 HTTP 工具 | §1、§4 |
| 注册 MCP 源 | §1、§4 |
| 键盘关闭 | §1 |
| 智能体详情 | §1、§4、§5 |
| 列表里编辑一条记录 | §1、§4 |
| 新建智能体成功 | §2 |
| 校验失败 | §2 |
| 测试连接 | §2 |
| 审批被拒绝 | §2、§3 |
| 删除智能体 | §1、§2 |
| 重复点击 | §2 |
| 首次进入 | §3 |
| 空的 Skill 库 / 空的供应商 | §3 |
| 切换敏感标记 | §3 |
| 运行失败的原因 | §3 |
| 对话弹窗的目标选择器 | §1、§6 |
| 查阅规则 | 本文件 |
