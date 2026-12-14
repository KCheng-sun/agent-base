# Tasks

## 1. 设计依据与依赖准备

- [x] 1.1 修订 `docs/superpowers/specs/2026-12-08-agent-hosting-platform-design.md` §5.2（增补 Skill `.zip` 导入、独立编辑页与运行时按需读取文本附件说明）及 `apps/web/docs/ui-patterns.md`（Skill 独立编辑页 `/skills/[id]`、自定义文件上传区、多行键值对与删除 409 占用名单提示规则）；核对改动与 `specs/` 全部一致。
- [x] 1.2 在 `apps/web` 安装 `fflate`（轻量零依赖 zip 解压库），运行 `pnpm --filter @agent-base/web exec tsc --noEmit` 确认安装与类型解析无误。

## 2. 核心层能力（`packages/core`）

- [x] 2.1 在 `packages/core/src/tools/http-tool-executor.ts` 实现 URL `{param}` 路径占位符替换（URL 编码并从剩余 `query`/`body` 参数中剔除，缺失路径参数返回工具错误），先写 `packages/core/tests/http-tool-executor.test.ts` 失败用例覆盖路径参数与 query/body 混用及缺失报错，再实现转绿。
- [x] 2.2 新增 `packages/core/src/http-tool-parser.ts`（`parsedHttpToolSchema`、浏览器噪音头清洗、URL 查询串剥离与 `parseHttpToolWithModel`），扩展 `packages/core/src/schemas.ts`（`httpToolUpdateSchema` 支持可选 `headersPatch`）；先写 `packages/core/tests/http-tool-parser.test.ts`（用 fake/stub 模型覆盖 `curl` 与 HTTP 文档解析、代码块剥离、噪音头清洗、非法输出报错）并验证 `pnpm --filter @agent-base/core test` 全绿。
- [x] 2.3 扩展 `packages/core/src/agent-config.ts`（`skills[]` 可选 `attachments` 清单与 `SKILL_ATTACHMENT_TOOL_NAME` / `skillAttachmentToolDefinition`）与 `packages/core/src/system-prompt.ts`（含附件时追加可用附件路径提示、兼容无附件旧快照）；补写 `packages/core/tests/system-prompt.test.ts` 验证有附件、无附件与旧快照三种场景均通过。

## 3. 运行时按需读取 Skill 附件（`apps/worker` + `apps/web` 快照）

- [x] 3.1 在 `apps/web/src/lib/server/agents.ts` 的 `buildAgentConfig` 中查询挂载 Skill 的附件元数据写入 `config.skills[].attachments`（不读二进制列），补写快照单测验证元数据入快照且不含二进制内容。
- [x] 3.2 在 `apps/worker/src/runner.ts` 与 `apps/worker/src/executors.ts` 为挂载含附件 Skill 的运行自动注入非敏感内置工具 `read_skill_attachment`，校验 `skillName` 与 `filename` 白名单、按 `skill_id + filename` 读库、拒绝二进制与超长截断；在 `apps/worker/tests/` 新增单测覆盖成功读取、越权拒绝、二进制拒绝、无附件不注册四种场景并跑绿。

## 4. 后端 API 补齐（`apps/web`）

- [x] 4.1 扩展 `apps/web/src/lib/server/tools.ts` 的 `updateTool` 支持 `headersPatch`（合并 `set` 与 `remove`，未改动密文完整保留），并在 `apps/web/tests/tools.test.ts` 补单测验证密文保留与局部增删；新增 `POST /api/tools/parse-http` 路由（仅 admin，调用 `parseHttpToolWithModel`），补写接口单测覆盖 admin 鉴权、正常解析（连本地 stub）与非法入参 400。
- [x] 4.2 新增 `apps/web/src/lib/server/skill-zip.ts`（基于 `fflate` 解压、单顶层目录剥离、路径穿越/体积/文件数防护、`SKILL.md` frontmatter `name` 提取与内容类型推断）与 `POST /api/skills/import` 事务性导入接口；补写 `apps/web/tests/skill-zip.test.ts`（含仓库真实样例 `examples/skills/bilingual-copy-humanizer-1.0.0.zip` 与恶意路径/缺 `SKILL.md`/重名 409 用例）并跑绿。
- [x] 4.3 补齐 `apps/web/src/lib/server/skills.ts` 的 `deleteAttachment`（校验 `skill_id` 归属）与 `apps/web/src/app/api/skills/[id]/attachments/[attId]/route.ts` 的 `DELETE` 方法及 `GET` 归属校验和 `?inline=1` 支持；在 `apps/web/tests/skills.test.ts` 补单测验证上传、inline 预览、跨 Skill 越权 404 与删除返回 404。

## 5. 前端工具库升级（AI 解析回填 + 多 Header + 编辑与删除）

- [x] 5.1 扩展 `apps/web/src/lib/ui/mutate.ts`，在非 2xx 响应带 `agents` 名单时自动把占用智能体名称拼入错误 toast；先改/补 `apps/web/e2e/tools.spec.ts` 覆盖 HTTP 工具多 Header 创建、编辑保留原密文、AI 解析 `curl` 回填表单（指向 stub-model）、删除工具与 MCP 源（含草稿引用 409 名单提示）并先确认红灯。
- [x] 5.2 重构 `apps/web/src/app/(app)/tools/http-tool-form.tsx` 与 `http-tool-dialog.tsx`（受控表单、顶部「从 curl / 接口文档 AI 解析」区选择已配置供应商/模型并回填、多行自定义 Header 键值编辑器且编辑态脱敏占位）、新增 HTTP/MCP 编辑与工具/MCP 源删除确认弹窗并在 `apps/web/src/app/(app)/tools/page.tsx` 接入；重跑 `apps/web/e2e/tools.spec.ts` 全绿并过 `tsc --noEmit`。

## 6. 前端 Skill 库升级（列表删除/导入 zip + 独立页 `/skills/[id]`）

- [x] 6.1 更新 `apps/web/e2e/skills.spec.ts`：适配独立编辑页 `/skills/[id]`（改名、正文 Markdown 编辑/预览、自定义上传区上传、文本附件预览与删除单个附件），并新增 `.zip` 导入（实测 `examples/skills/bilingual-copy-humanizer-1.0.0.zip`）与列表删除（含草稿引用 409 占用提示）用例，先确认红灯。
- [x] 6.2 实现 `apps/web/src/app/(app)/skills/skill-import-dialog.tsx`（自定义上传区导入 `.zip`、支持重名改名）、列表页 `/skills` 接入导入入口、删除二次确认弹窗与附件数量摘要；新建独立页 `apps/web/src/app/(app)/skills/[id]/page.tsx` 与配套编辑/附件管理组件（移除旧 `skill-edit-dialog.tsx`），复跑 `apps/web/e2e/skills.spec.ts` 全绿并过 `tsc --noEmit` 与 `tests/ui-conventions.test.ts`。

## 7. 端到端集成与验收

- [x] 7.1 补一条端到端 Playwright 用例（`apps/web/e2e/chat.spec.ts` 或 `skills.spec.ts`）：导入带 `references/*.md` 附件的 Skill、挂载到智能体并对话触发 `read_skill_attachment`，验证模型拿到附件内容并完成回答、过程面板可见工具步骤且无需审批。
- [x] 7.2 跑完整单测与类型检查（`core` / `web` / `worker`）、跑受影响 e2e（`tools`、`skills`、`agents`、`chat`、`a11y`）及视觉回归（`playwright.visual.config.ts`，人工核对 diff 后按需更新 `skills` / `tools` 基线），逐条核对四个 `specs/*/spec.md` 全部场景已由测试与代码覆盖。

## Workflow follow-up

- 待用户评审并确认提交信息后再提交代码与执行 `openspec archive`（未获明确同意前不执行 `git commit`）。
