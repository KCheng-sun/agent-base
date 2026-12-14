# Proposal

## Why

Phase 1 的功能闭环已打通，但后台界面仍是 shadcn 默认 neutral 主题加原生控件拼出来的：白卡叠白底、13 个原生 `<select>`、状态没有语义色、同类任务三种做法（新建智能体是弹窗，新建工具 / 供应商 / Skill 是页内表单）、保存成功只静默刷新、删除用浏览器 `confirm()`。团队里没有人负责设计，页面的样式和交互靠每次实现时临场决定，越往后越不一致。需要在页面继续增多之前，把设计系统、交互规则和自动验收一次定下来。

## What Changes

- **设计令牌**：`globals.css` 定义品牌主色、语义色（success / warning / info）与分层表面（页面底色浅灰、卡片白色），保持浅色单主题；不引入外部字体与 CDN（自托管约束）。
- **应用外壳**：`(app)` 由顶栏改为侧边栏（分组「智能体 / 运行记录 / Playground / Skill 库」与「管理：模型供应商 / 工具库」，管理组仅 admin 可见）；每页有统一页头（标题、说明、主操作）；登录页改为分栏布局，卡片与背景可辨。
- **组件统一**：补装 shadcn 组件（select、checkbox、switch、dialog、alert-dialog、sheet、table、separator、skeleton、alert、empty、sonner、sidebar），替换全部原生 `<select>` / `<input type="checkbox">` / 原生 `<dialog>`；枚举值统一显示中文标签，状态用带语义色的 Badge。
- **交互模式**（写入 `apps/web/docs/ui-patterns.md`，作为之后所有界面改动的依据）：列表页「新建」用 Dialog；破坏性操作用 AlertDialog 确认；行详情与筛选面板用 Sheet；保存成功与非表单操作的失败用 toast 反馈；加载用骨架屏与按钮进行中状态；空状态用 Empty 加入口；单字段开关页内即时生效。
- **列表呈现**：运行记录、工具、MCP 源、供应商、Skill 改为表格；智能体改为响应式卡片网格；表单统一两栏栅格。
- **自动验收**：e2e 新增 axe 无障碍检查（全部页面零违规，修复 Playground 嵌套 `<main>`）与可选的截图基线项目；现有 e2e 随交互改造同步更新。
- **AI 辅助**：实现时使用 shadcn 官方 skill 的组件组合规则（本机经 raw 下载安装）。

不在本次范围：深色模式、i18n、字体文件自托管、聊天页 `(chat)` 换壳、后端接口与数据变更、Impeccable 等评审工具的接入。

## Capabilities

### New Capabilities

- `ui-design-system`: 后台页面的视觉令牌与呈现规则——品牌色与语义色、表面分层、标题层级、枚举值的中文标签、不使用原生控件与裸色类、列表与表单的呈现形式。
- `ui-app-shell`: 后台外壳——侧边栏导航的分组、角色可见性与当前栏目高亮，统一页头与主操作，登录页布局。
- `ui-interaction-patterns`: 各类操作的统一交互——新建 / 编辑的容器选择、保存与失败反馈、破坏性确认、进行中状态、空状态、页内即时开关，以及记录这些规则的文档。
- `ui-quality-gates`: 界面的自动验收——全部页面 axe 零违规与唯一主地标、可选的截图基线。

### Modified Capabilities

（无。现有能力的需求不变；页面结构原先只由 e2e 固定，随本变更同步更新。）

## Impact

- `apps/web`：`src/app/globals.css`（令牌）、`(app)/layout.tsx` 与 `(app)/nav-links.tsx`（外壳）、`login/`、全部后台页面及其表单 / 操作组件、`components/ui/*`。
- 新增：`apps/web/docs/ui-patterns.md`、仓库根 `AGENTS.md`（指向交互规则）、`apps/web/src/lib/ui/labels.ts`（枚举 → 中文标签与 Badge 变体的纯函数，node 下单测）、`PageHeader` 等共享组件。
- 依赖：shadcn 组件及其依赖 `sonner`、`next-themes`，测试依赖 `@axe-core/playwright`（均可经 npm 安装；`ui.shadcn.com` 注册表本机可达）。
- 测试：`apps/web/e2e/*` 随控件替换更新（`selectOption` 改为点击选项等）；新增 `e2e/a11y.spec.ts`、截图基线用例、`tests/ui-labels.test.ts`、`tests/ui-conventions.test.ts`。
- 文档：平台总设计 5.11「页面布局与交互细节」补一句指向 `apps/web/docs/ui-patterns.md`。
- 不涉及 worker、数据库、对外 `/v1` 接口。
- 基线：工作区中 `agent-hosting-phase-1` 尚未提交的改动（新建智能体弹窗、`nav-links.tsx`）属于本变更的起点。
