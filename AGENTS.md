# AGENTS.md

本仓库的项目级约定，只写本项目特有的事实。

## 前端界面（apps/web）

- 改动任何页面的布局、控件或交互前，先读 `apps/web/docs/ui-patterns.md`，照其中的容器选择与反馈方式做；表里没有的场景，先补文档再实现。
- 颜色只用 `apps/web/src/app/globals.css` 里的语义令牌（`bg-primary`、`text-success` 等），不写调色板裸色类（如 `bg-blue-600`）和内联颜色；下拉、复选、开关、弹窗用 `apps/web/src/components/ui/` 下的 shadcn 组件，不用浏览器原生控件。
- 界面行为由 `apps/web/e2e/` 的 Playwright 用例保证：改交互先改用例让它失败，再改实现。
