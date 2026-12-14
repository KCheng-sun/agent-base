# Proposal

## Why

平台当前的工具库与 Skill 库在日常配置中存在五处明显短板：注册 HTTP 工具需手工拆填名称、URL、方法、Header 与 JSON Schema，门槛偏高；工具列表、MCP 源与 Skill 列表均缺少前端编辑或删除入口（后端删除/更新接口大多已有但未接出）；Skill 不支持从常见 `.zip` 技能包（如 `SKILL.md` + `references/*.md`）导入，且运行时无法读取已存的参考附件；Skill 编辑被挤在窄弹窗内、无法改名、裸露浏览器原生文件选择框且不能删除附件。本次一次性补齐这些配置与运行链路。

## What Changes

- **HTTP 工具 AI 辅助填充与多 Header / 路径参数支持**：
  - 新增 `POST /api/tools/parse-http`（仅 admin）：接收粘贴的 `curl` 命令或 HTTP 接口文档文本，以及用户选定的已配置模型（供应商 + 模型 id），调用模型按结构化契约提取 `name`、`description`、`url`、`method`、`paramLocation`、`headers`、`inputSchema`（自动过滤浏览器抓包噪音头如 `sec-ch-ua*`、`priority`、`accept-language` 等）；结果仅回填前端表单，由人工核对修改后再保存。
  - HTTP 工具表单升级为支持多条自定义 Header（键值行，不再局限于单个 `Authorization` 框）；编辑既有工具时脱敏回显，未改动的已有 Header 保留原加密值，可新增、覆盖或删除单条 Header。
  - `HttpToolExecutor` 支持 URL 路径占位符（如 `/users/{id}`）：对应入参按 URL 编码替换进路径，剩余入参再按 `query` 或 `body` 发送。
- **工具库与 MCP 源管理补齐（编辑 / 删除）**：
  - 工具列表新增「操作」列：HTTP 工具支持「编辑」（弹窗，调用 `PATCH /api/tools/[id]`）与「删除」（`AlertDialog` 二次确认，调用 `DELETE /api/tools/[id]`）；MCP 工具支持「编辑」（仅描述与敏感标记）。
  - MCP 源列表新增「操作」列：支持「删除」（`AlertDialog` 二次确认，调用 `DELETE /api/tool-sources/[id]`，级联删除该源发现的工具）。
  - 删除因被智能体草稿引用返回 `409` 时，明确展示占用该工具的智能体名单。
- **Skill 删除与 `.zip` 压缩包导入**：
  - Skill 列表新增「删除」操作（`AlertDialog` 二次确认，调用 `DELETE /api/skills/[id]`，被引用时展示占用名单）；「附件」列改为数量摘要/单行省略，避免多附件撑宽表格。
  - 引入轻量 zip 解压库 `fflate`，新增 `POST /api/skills/import`：接收 `.zip` 上传，校验安全边界（拒绝路径穿越 `../`、绝对路径、超限文件数与超限解压总大小），读取根目录（或唯一顶层目录下）的 `SKILL.md` 作为正文，名称默认取其 YAML frontmatter 的 `name`（缺省取压缩包文件名，支持提交时覆盖），其余文件保留相对路径写入 `skill_attachments`。
- **Skill 编辑页重构为独立页面（`/skills/[id]`）与附件管理**：
  - 移除窄弹窗 `SkillEditDialog`，Skill 列表「编辑」跳转至独立编辑页 `/skills/[id]`（对齐 `apps/web/docs/ui-patterns.md` 长文本多分区规则）。
  - 独立页包含：修改名称、大号 Markdown 正文编辑与「编辑 / 预览」切换、统一 toast 反馈；附件区替换浏览器原生文件选择框为自定义上传按钮/区（支持多文件上传），列出附件相对路径、可读大小、下载、文本预览与删除（新增 `DELETE /api/skills/[id]/attachments/[attId]`），附件过多时固定高度内滚。
- **Skill 附件运行时按需读取（修订 `docs/superpowers/specs/2026-12-08-agent-hosting-platform-design.md` §5.2）**：
  - 版本快照与草稿配置的 `config.skills` 增加附件文件名清单（不拷贝二进制正文）；`buildSystemPrompt` 在带附件的 Skill 后附上可用附件路径清单。
  - 当智能体挂载了含附件的 Skill 时，worker 自动注册内置只读工具 `read_skill_attachment`，按 `skillName` 与 `filename` 读取文本附件内容（仅限当前运行挂载的 Skill、限制单次返回体积、二进制文件给出明确错误提示），使 `references/*.md` 等参考文档在对话中真正可用。

不在本次范围：MCP 源增量重同步、单次批量导入多个 zip、二进制附件（PDF/图片）解析与多模态直传、HTTP 工具表单内「在线发包调试」按钮、Skill 跨用户细粒度权限。

## Capabilities

### New Capabilities

（无新增顶层 capability，所有行为扩展均落入既有四个 capability。）

### Modified Capabilities

- `tools`: 新增 `POST /api/tools/parse-http` AI 辅助解析 `curl`/文档回填表单；HTTP 工具支持多条自定义 Header 编辑与 URL 路径参数替换；前端补齐 HTTP 工具编辑/删除、MCP 工具描述编辑、MCP 源删除及引用占用提示。
- `skills`: 新增 `.zip` 技能包导入（解析 `SKILL.md` 与相对路径附件及安全校验）、单个附件删除 API（`DELETE /api/skills/[id]/attachments/[attId]`）；Skill 列表补齐删除入口与附件列收敛；Skill 编辑迁移至独立页 `/skills/[id]`（改名、Markdown 预览、自定义上传与附件管理）。
- `agent-runtime`: 挂载带附件的 Skill 时，系统提示词列出附件文件名清单，worker 自动提供内置只读工具 `read_skill_attachment` 供模型按需读取已挂载 Skill 的文本附件。
- `ui-interaction-patterns`: Skill 编辑从行内弹窗调整为独立页面 `/skills/[id]`；补充文件上传控件（自定义上传区代替原生 `<input type="file">`）、多行键值对（自定义 Header）与表格删除确认（含 409 占用提示）规范。

## Impact

- **设计文档**：修订 `docs/superpowers/specs/2026-12-08-agent-hosting-platform-design.md` §5.2（Skill 附件按需读取说明）与 `apps/web/docs/ui-patterns.md`（Skill 独立编辑页、上传与键值对约定）。
- **依赖**：`apps/web` 新增 `fflate`（零依赖轻量 zip 解压库，含内置 TypeScript 类型声明）。
- **后端 & 核心包**：
  - `packages/core`：`HttpToolExecutor` 路径参数替换、`AgentVersionConfig` 扩展 `skills[].attachments`（可选，向后兼容旧快照）、`buildSystemPrompt` 附加附件目录清单、新增 HTTP 工具 AI 解析提示与结果校验 schema。
  - `apps/worker`：`runner.ts` / `executors.ts` 为含附件的运行自动挂载内置只读工具 `read_skill_attachment`。
  - `apps/web`：新增 `/api/tools/parse-http`、`/api/skills/import`、`DELETE /api/skills/[id]/attachments/[attId]`；`server/tools.ts` 支持编辑时合并/删除单条 Header（不丢失未改动密文）；`server/skills.ts` 支持事务性 zip 导入与删除附件；`server/agents.ts` 在构造快照时带入 Skill 附件清单。
- **前端页面**：`apps/web/src/app/(app)/tools/`、`apps/web/src/app/(app)/skills/`（含新路由 `[id]/page.tsx`）。
- **测试**：补齐 core / web / worker 单元测试与 Playwright e2e（含 `examples/skills/bilingual-copy-humanizer-1.0.0.zip` 真实包导入用例、`curl` AI 解析回填用例、工具/Skill 编辑删除用例、运行时按需读取 Skill 附件用例）；既有 `e2e/skills.spec.ts` 同步适配 `/skills/[id]` 独立编辑页。
