# Design

动机与范围见 proposal.md，行为要求见 `specs/`；本文只记录技术决策。

## Context

- 栈：Next.js 16.5.1（App Router）、React 19、Tailwind 4.3.5、shadcn 4.24.1（`radix-nova`：Radix 基座、CSS 变量、lucide 图标）。已装组件只有 badge / button / card / input / label / scroll-area / textarea / tooltip。
- `globals.css` 是 shadcn 默认 neutral 令牌（含一份未启用的 `.dark`），字体为系统字体栈；`tw-animate-css` 已引入。
- 外壳：`(app)/layout.tsx` 顶栏 + `nav-links.tsx`（客户端组件，按 `usePathname` 高亮，admin 多两项）。工作区未提交的改动已把「新建智能体」做成原生 `<dialog>` + `showModal()`，带遮罩样式。
- 现状事实：原生 `<select>` 13 处；13 处 `router.refresh()` 静默刷新、0 处 toast；删除用 `confirm()`、审批失败用 `alert()`；0 个骨架屏；空状态是一行灰字。axe 基线：7 页中 6 页零违规，Playground 嵌套了两层 `<main>`。
- 测试：web 包的 vitest 是 node 环境（无 DOM），界面靠 Playwright e2e——11 个 spec，66 处 `getByLabel`、12 处 `selectOption`，`workers: 1`，自起 dev server 连测试库。
- 网络：本机可达 npm 与 `ui.shadcn.com` 注册表，`pnpm shadcn add` 可用；`github.com` 不可达，技能文件经 raw 下载。
- 约束：平台总设计 5.11 把「UI 组件库、页面布局与交互细节」留给建造者，本变更与之无冲突。

## Goals / Non-Goals

**Goals:**

- 一套令牌、一套组件、一页交互规则；之后的新页面不再临场决定样式与交互。
- 改造全程功能行为不变，e2e 始终保持通过。
- 审美类问题有可重复的检查手段：axe 门禁、截图基线、截图评审。

**Non-Goals:**

- 深色模式、i18n、字体文件自托管、聊天页 `(chat)` 换壳、后端与数据变更、Impeccable 等第三方评审工具的接入。

## Decisions

- **D1 浅色单主题：蓝色主色 + 冷灰表面 + 深色侧边栏**。令牌只改 `globals.css` 一处：

  | 令牌 | 取值（Tailwind 4.3.5 色阶） | 白底对比度 |
  |---|---|---|
  | `--primary` | blue-600 `oklch(54.6% 0.245 262.881)` | 5.26 |
  | `--foreground` | slate-900 `oklch(20.8% 0.042 265.755)` | 17.84 |
  | `--muted-foreground` | slate-600 `oklch(44.6% 0.043 257.281)` | 7.56 |
  | `--background` | slate-50 `oklch(98.4% 0.003 247.858)` | — |
  | `--card` / `--popover` | 白 | — |
  | `--muted` / `--secondary` / `--accent` | slate-100 `oklch(96.8% 0.007 247.896)` | — |
  | `--border` | slate-200 `oklch(92.9% 0.013 255.508)` | — |
  | `--input` | slate-300 `oklch(86.9% 0.022 252.894)` | — |
  | `--destructive` | red-600 `oklch(57.7% 0.245 27.325)` | 4.76 |
  | `--success`（新增） | emerald-700 `oklch(50.8% 0.118 165.612)` | 5.37 |
  | `--warning`（新增） | amber-700 `oklch(55.5% 0.163 48.998)` | 5.05 |
  | `--info`（新增） | violet-600 `oklch(54.1% 0.281 293.009)` | 5.88 |

  对比度为本机按 oklch → sRGB 实算。没选 600 色阶的 emerald（3.67）与 amber（3.19），是因为它们作浅底上的文字达不到 AA；弱化文字不用 slate-500，是因为它在 slate-50 底上只有 4.55，贴线。`.dark` 保持不动，只补三个语义色占位。替代方案：整包套用 tweakcn 或 shadcn preset——省事，但连带要调 `.dark` 与 sidebar 令牌，且用户在落地前无法判断好坏；选定方案先在样板页出图确认，再铺开。

- **D2 字号与间距固定成三档**：页面标题 `text-2xl font-semibold tracking-tight`，分区 `text-lg font-semibold`，卡片内 `text-base font-medium`，正文 `text-sm`；页边距 `p-6 md:p-8`，区块间距 `gap-6`，卡片内边距 `p-6`。数字类（token、耗时、ID）用 `tabular-nums`。替代方案：引入新的字体文件——自托管约束下收益小、成本高。
- **D3 侧边栏用 shadcn `Sidebar`**：`SidebarProvider` + 两组 `SidebarGroup`（分组数据与高亮逻辑沿用 `nav-links.tsx`），`SidebarFooter` 放邮箱与退出，`SidebarTrigger` 放进页头。替代方案：保留顶栏只修样式——改动小，但后台的导航项还会增加，内容区也会一直被顶栏压着。
- **D4 页头与分区标题做成两个小组件**（`PageHeader`、`SectionTitle`）而不是全局 CSS 类：由组件保证层级一致，也是 e2e 定位主操作的稳定锚点。
- **D5 容器选择照 shadcn 官方 skill 的 overlay 表**：需要输入的聚焦任务用 `Dialog`，破坏性确认用 `AlertDialog`，侧边详情 / 筛选面板用 `Sheet`；落为 `apps/web/docs/ui-patterns.md`。现有原生 `<dialog>` 换成 `Dialog`，行为不变。替代方案：保留原生 `<dialog>` 再手写其余弹窗——每个弹窗都要重复标题、关闭按钮和样式。
- **D6 toast 用 Sonner**（shadcn 对 Radix 基座的推荐），`Toaster` 挂根布局：成功 `toast.success`，非表单操作的失败 `toast.error`；表单内失败仍就地显示并保留输入。`confirm()` / `alert()` 全部移除。
- **D7 枚举映射集中在 `lib/ui/labels.ts`**（纯函数：取值 → 中文标签、Badge 变体），node 下单测，页面只调用它。替代方案：在各自页面里写三元表达式——正是现在中英混排的来源。
- **D8 列表用 `Table`，智能体用卡片网格**；日期筛选保留浏览器原生日期框（不引入日历组件），只统一尺寸与边框。Badge 新增 `success` / `warning` / `info` 三个柔和变体（浅色底 + 语义色文字）。
- **D9 e2e 同步改造**：`selectOption` 改为点开触发器后选择 `option`；`SelectTrigger` 用 `aria-labelledby` 关联标签，`getByLabel` 继续可用。新交互一律先改 e2e 让它失败，再改实现。
- **D10 质量门禁**：axe 用 `@axe-core/playwright`，`e2e/a11y.spec.ts` 一个文件遍历页面；源码约定用 vitest 扫描（无裸色类、无内联颜色、无原生 select / checkbox）；截图基线放独立项目 `visual`（`pnpm test:e2e:visual`），不进默认 e2e。
- **D11 AI 辅助**：实现前把 shadcn 官方 skill 装到 `~/.agents/skills/`（raw 下载，`/reload` 生效）；仓库根新增 `AGENTS.md` 指向 `apps/web/docs/ui-patterns.md`，让之后的 agent 会话也照规则做。改完的页面截图交视觉模型评审，结论只作建议，是否采纳在样板页确认环节决定。

## Risks / Trade-offs

- [e2e 随控件替换大面积失败] → 按页面分批：样板页先跑通一套替换写法，其余页面照做；每批结束全量 e2e 通过再进下一批。
- [主色与灰阶的实际观感不如预期] → 令牌只在 `globals.css` 一处，样板页确认后返工成本是一处改动。
- [Radix Select / Dialog 的键盘与焦点行为变化影响现有用例] → 每个替换点保留标签关联，并在 e2e 里以用户路径（点击、选择、提交）验证。
- [截图基线跨机器不稳定] → 基线项目独立、默认不跑；差异图只作评审输入，不阻塞合并。
- [`Sidebar` 在 Next 16 下需要额外配置] → 安装时按官方文档核对；`shadcn add sidebar` 会带上依赖组件。
- [范围蔓延到聊天页] → `(chat)` 明确不在本变更，只修它的嵌套 `<main>`。
- [视觉模型的评审意见不一致或脱离产品定位] → 逐条对照规格与交互规则，由人在确认环节裁决。

## Migration Plan

无数据与接口迁移。页面行为不变，变的只是入口位置（顶栏 → 侧边栏，页内表单 → 弹窗）。按页面逐个提交，任一步出问题回退该页的提交即可。

## Open Questions

- 主色最终取值：默认蓝；样板页确认时可换靛蓝、青或紫，只改一处令牌。
