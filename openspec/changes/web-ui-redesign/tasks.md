# Tasks

## 0. 准备

- [x] 0.1 把 shadcn 官方 skill 装到 `~/.agents/skills/shadcn`（经 raw 下载 `skills/shadcn/` 下的全部文件），`/reload` 后确认技能出现在清单里；验证：能读到其 `rules/composition.md` 的 overlay 选择表
- [x] 0.2 新建 `apps/web/docs/ui-patterns.md`（交互模式表）与仓库根 `AGENTS.md`（指向该文档），并在平台总设计 5.11「页面布局与交互细节」后补一句指向；验证：文档覆盖 `ui-interaction-patterns` 规格的全部场景，文档里的路径都存在

## 1. 令牌与基础件

- [x] 1.1 `globals.css` 按 design D1 更换令牌并新增 `--success` / `--warning` / `--info`（经 `@theme inline` 暴露为颜色工具类）；验证：`pnpm typecheck` 与 `pnpm build` 通过
- [x] 1.2 `lib/ui/labels.ts`：枚举 → 中文标签与 Badge 变体的纯函数；验证：先写 `tests/ui-labels.test.ts`（供应商类型、传输方式、工具类型、运行 mode、运行状态全覆盖，未知取值原样返回）→ 运行失败 → 实现后通过
- [x] 1.3 `Badge` 新增 `success` / `warning` / `info` 变体；验证：`pnpm typecheck` 通过
- [x] 1.4 `PageHeader`、`SectionTitle` 两个组件；验证：`pnpm typecheck` 通过，并已在样板页使用（见 3.1、3.2）

## 2. 外壳与门禁

- [x] 2.1 `pnpm shadcn add sidebar sheet separator skeleton tooltip`；验证：`components/ui/` 出现对应文件，`pnpm build` 通过
- [x] 2.2 先写 e2e `shell.spec.ts`：侧边栏分组（member 四项、admin 六项）、详情页「智能体」带 `aria-current="page"`、页头标题与主操作同行；验证：对当前代码运行 → 失败
- [x] 2.3 `(app)/layout.tsx` 改为 `SidebarProvider` + `Sidebar`（两组、admin 可见性、高亮、底部邮箱与退出），`PageHeader` 内含 `SidebarTrigger`，各页换用 `PageHeader`；README 中导航入口的描述同步；验证：2.2 的用例与 `auth.spec.ts` 通过
- [x] 2.4 `(app)/loading.tsx` 路由级骨架；验证：文件存在且 e2e 全过，DevTools 限速下手工看到一次骨架
- [x] 2.5 登录页分栏布局（产品名 + 非纯白背景面板 + 卡片）；验证：`auth.spec.ts` 通过，`a11y.spec.ts` 对 `/login` 零违规
- [x] 2.6 `@axe-core/playwright` + `e2e/a11y.spec.ts`：遍历登录页与各后台页，断言 axe（wcag2a、wcag2aa、wcag21aa、best-practice）零违规且 `main` 恰一个；修复 Playground 嵌套 `<main>`；验证：`pnpm test:e2e` 通过

## 3. 样板页（方向确认点）

- [ ] 3.1 智能体列表：卡片网格 + 状态 Badge + 中文枚举 + 空状态 `Empty`；验证：`agents.spec.ts` 通过，1440px 与 390px 各截一张图
- [ ] 3.2 运行记录：筛选栏同行（`Select` + 中文标签）、指标卡、`Table` + 状态 Badge；验证：`runs.spec.ts` 按新控件改写后通过，截一张图
- [ ] 3.3 用户对照 3.1 / 3.2 的截图确认主色、密度与侧边栏；不通过则只调 `globals.css` 令牌或这两页后重出截图；验证：用户明确点头后才进入第 4 组

## 4. 交互模式逐页落地

- [ ] 4.1 `pnpm shadcn add dialog alert-dialog select checkbox switch table alert empty sonner`，`Toaster` 挂根布局；验证：`pnpm build` 通过
- [ ] 4.2 新建智能体：原生 `<dialog>` → `Dialog`，创建成功 `toast.success`；验证：e2e 先加断言（弹窗关闭后出现成功提示、列表出现新卡片、Esc 关闭后焦点回到按钮）→ 失败 → 实现后通过
- [ ] 4.3 删除智能体：`confirm()` → `AlertDialog` + 成功提示；验证：e2e（取消不删、确认后从列表消失并出现提示）通过
- [ ] 4.4 工具库：两个注册表单改弹窗（`Select`、两栏栅格），「敏感」改 `Switch` 就地切换（成功 / 失败提示、失败回弹），工具与 MCP 源列表改 `Table` + 中文枚举；验证：`tools.spec.ts` 改写后通过
- [ ] 4.5 模型供应商：新建改弹窗（类型 `Select`、模型行移除按钮、测试连接结果提示），列表改 `Table`；验证：`model-providers.spec.ts` 改写后通过
- [ ] 4.6 Skill 库：新建改弹窗，列表改 `Table`，空状态 `Empty` + 入口；验证：`skills.spec.ts` 改写后通过，含空状态入口用例
- [ ] 4.7 运行记录与运行详情：mode / 状态筛选 `Select` + 中文标签，审批失败 `alert()` → `toast.error`，失败原因用 `Alert`；验证：`run-approvals.spec.ts`、`runs.spec.ts` 通过
- [ ] 4.8 Playground：两个选择器改 `Select`；验证：`playground.spec.ts` 改写后通过，`a11y.spec.ts` 对其仍为零违规
- [ ] 4.9 智能体详情：表单两栏栅格、分区标题 `SectionTitle`、版本列表 `Table`；验证：`agents.spec.ts`、`readme-walkthrough.spec.ts` 通过
- [ ] 4.10 `docs/ui-patterns.md` 补齐实现中遇到的场景；验证：4.4–4.9 每页抽查一处，能在文档里找到对应条目

## 5. 集成检查

- [ ] 5.1 源码约定测试 `tests/ui-conventions.test.ts`：扫描 `src/app` 与 `src/components`，断言无调色板裸色类、无内联颜色、无原生 `<select>` / `<input type="checkbox">`；验证：运行后违例清单为空
- [ ] 5.2 截图基线项目：`playwright.config.ts` 增加 `visual` 项目与 `test:e2e:visual` 脚本，覆盖登录页与各后台页，基线图入库；验证：首次生成基线，二次运行通过；改一处样式后能报出差异
- [ ] 5.3 视觉评审一轮：全部页面截图，交视觉模型对照 `ui-patterns.md` 与令牌评审，逐条记录采纳与否；验证：评审清单与处理结果写进提交说明
- [ ] 5.4 全量验证：`pnpm -r typecheck` 0 错误、`pnpm test:e2e` 全过、`pnpm build` 成功；验证：三条命令的输出

## Workflow follow-up

- 开始实现前：先把工作区中 `agent-hosting-phase-1` 的未提交改动单独提交（提交说明需用户确认）。
- 归档顺序：先 `agent-hosting-phase-1`，再 `agent-chat-page`，最后本变更（主规格目前为空）。
