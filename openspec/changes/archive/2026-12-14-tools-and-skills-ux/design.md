# Design

## Context

本次变更是对平台工具库、Skill 库及智能体运行时 Skill 附件能力的集中增强（背景与动机见 `proposal.md`）。现有代码基础与约束：
- 模型调用适配层（`createLanguageModel`、`ai@^7.1.1`）位于 `packages/core`，`apps/web` 与 `apps/worker` 共享 `@agent-base/core`。
- 后端已有 `PATCH/DELETE /api/tools/[id]`、`DELETE /api/tool-sources/[id]`、`PATCH/DELETE /api/skills/[id]` 及草稿引用保护（被引用时返回 `409` + `{ error, agents }`），但前端尚未接入。
- `tools.http_headers_enc` 与 `HttpToolExecutor` 已支持任意多个键值对请求头，仅前端表单目前局限在单个 `Authorization` 字段。
- `skill_attachments` 表已存储 `(skill_id, filename, content_type, data)`，`filename` 为自由文本列，天然支持相对路径（如 `references/banned-words.md`）。
- 唯一设计依据 `docs/superpowers/specs/2026-12-08-agent-hosting-platform-design.md` §5.2 此前约定「第一版全部常驻注入，按需加载不做」，本次需先修订增补该条款以保持文档与实现一致。
- 仓库暂无 zip 解压依赖，且面向自托管/内网环境，不引入外网资源或重型编排框架。

## Goals / Non-Goals

**Goals:**
- 允许管理员粘贴 `curl` 或 HTTP 文档后调用已配置模型解析出结构化字段并回填表单，再人工审核修改并保存。
- HTTP 工具支持多条自定义 Header（创建、编辑保留既有密文、单条覆盖/删除）以及 URL `{param}` 路径参数替换。
- 工具库与 Skill 库在前端补齐完整的编辑、删除与草稿占用名单提示。
- Skill 支持 `.zip` 技能包事务性导入（含路径穿越与体积/文件数防护）及独立编辑页 `/skills/[id]`（改名、Markdown 预览、自定义上传、附件下载/预览/删除）。
- 智能体运行时在挂载含附件 Skill 时，向模型披露附件清单并提供受限只读工具 `read_skill_attachment` 按需读取文本附件，兼容历史版本快照。

**Non-Goals:**
- 不做 MCP 源定时/手动增量重同步。
- 不做单次多压缩包批量导入，也不做二进制附件（PDF/图片）解析或 OCR。
- 不做 HTTP 工具表单内「一键试发请求」功能。
- 不改既有鉴权边界（工具库仍仅 `admin`，Skill 库仍所有登录用户可读写）。

## Decisions

### 1. HTTP 工具 AI 解析走 `packages/core` + `generateText` JSON 提取（而非 `generateObject`）
- **决策**：在 `packages/core/src/http-tool-parser.ts` 实现 `parseHttpToolWithModel`，使用既有 `createLanguageModel` 调 `generateText` 要求模型输出单个 JSON 对象，再做代码块剥离、`JSON.parse`、`zod` 结构校验与 `validateInputSchema` 校验，并做确定性后处理（硬过滤浏览器噪音头、剥离与 `query` 参数重复的 URL 查询串）。`apps/web` 新增 `POST /api/tools/parse-http`（仅 `admin`），按 `providerId` 解密密钥后调用该函数。
- **理由**：`ai` 依赖已在 `packages/core`，避免在 `apps/web` 重复引入；许多 OpenAI 兼容国产模型对 `response_format: json_schema`（`generateObject`）支持参差不齐，用 `generateText` + 严格后校验兼容性最好，且单测/e2e 可直接对接 `@agent-base/stub-model` 完成闭环验证。
- **备选方案**：前端直接写纯正则 `curl` 解析器。放弃原因：纯正则无法处理自然语言 HTTP 文档，也无法从示例值推断语义描述与合理 JSON Schema；借助已配置模型一条路径同时覆盖 `curl` 与任意接口文档。

### 2. HTTP 工具编辑时的多 Header 局部更新（`headersPatch`）
- **决策**：保持 `httpToolUpdateSchema.headers` 语义不变以兼容既有调用方；额外支持可选 `headersPatch: { set?: Record<string, string>; remove?: string[] }`。编辑已有工具时，前端仅展示既有 Header 的键名与掩码占位，用户未修改的行不提交，新增/覆盖的键值放入 `set`，点删除的键名放入 `remove`；服务端在原解密字典上合并 `set` 并删除 `remove` 后重新加密。
- **理由**：彻底杜绝前端误把脱敏掩码（`****7e18`）当明文提交覆盖真实凭证的风险，同时保证老 API 单测零破坏。
- **备选方案**：要求编辑时重填全部 Header。放弃原因：体验极差，改一个描述就得重找所有鉴权头。

### 3. `HttpToolExecutor` 路径占位符替换
- **决策**：在 `packages/core/src/tools/http-tool-executor.ts` 执行发包前扫描 URL 中的 `{param}` 占位符，从已通过 Ajv 校验的 `args` 中取值做 `encodeURIComponent` 替换，缺失则直接返回工具错误；随后只将未被路径消耗的剩余参数拼入 `query` 或序列化为 JSON `body`。
- **理由**：极简（约 15 行代码），对无占位符的既有工具零影响，能覆盖大部分 REST 接口文档里的 `/resources/{id}` 形态。

### 4. Skill `.zip` 解压选型 `fflate` 与安全边界
- **决策**：在 `apps/web` 安装 `fflate`（零外部依赖、纯 JS、自带 TypeScript 类型、已核实版本 `0.8.4`），在 `apps/web/src/lib/server/skill-zip.ts` 封装纯函数 `parseSkillZip(bytes, opts)`：
  - 限制：原始压缩包 ≤ 10 MB，解压总字节 ≤ 10 MB，有效文件数 ≤ 100。
  - 过滤系统打包噪音（`__MACOSX/`、`.DS_Store`、空目录条目）；路径统一为 `/` 分隔并拒绝绝对路径及含 `..` 路径段。
  - 若全部有效文件共享唯一顶层目录前缀且该目录下含 `SKILL.md`，自动剥离该顶层目录。
  - 定位根目录 `SKILL.md`（大小写不敏感）作为 Skill 正文，用轻量 frontmatter 解析（不新增 YAML 依赖）读取 `name` 作为默认名称，回退到去 `.zip` 后缀的文件名；允许表单显式传入 `name` 覆盖。
  - 在单个数据库事务中写入 `skills` 与全部 `skill_attachments`；重名返回 `409`。
- **备选方案**：`jszip`（体积更大、还需额外 `@types` 或旧维护节奏）或调用系统 `unzip` 命令（跨平台差且存在命令注入面）。`fflate` 纯 JS 内存解压最轻量安全。

### 5. Skill 编辑从弹窗迁移至独立页 `/skills/[id]`
- **决策**：删除 `SkillEditDialog`，新增 `/skills/[id]/page.tsx`，沿用 `/agents/[id]` 的「返回列表 + 页头 + 分区卡片」骨架：
  - 卡片 1「基本信息与正文」：可改名称；正文区带「编辑 / 预览」标签切换（复用项目已有的 `react-markdown` + `remark-gfm`），大号等宽编辑框，底部右对齐保存按钮，统一用 `sonner` toast 反馈。
  - 卡片 2「附件」：去掉浏览器原生 `<input type="file">` 呈现，改为自定义上传区（底层 `sr-only` `<input type="file" multiple />` 保持无障碍与 e2e `setInputFiles` 可测性）；列表限高 `max-h-80 overflow-y-auto`，逐行展示路径、可读大小、文本预览（弹窗，调用 `GET .../attachments/[attId]?inline=1`）、下载与二次确认删除（新增 `DELETE /api/skills/[id]/attachments/[attId]`，并补齐 `GET`/`DELETE` 对 `skill_id === id` 的归属校验）。
- **同步清理**：`apps/web/docs/ui-patterns.md` 更新容器表与表单/上传规则；`e2e/skills.spec.ts` 同步适配独立页流程。

### 6. 运行时 Skill 附件按需读取（`read_skill_attachment`）
- **决策**：
  - 修订 `docs/superpowers/specs/2026-12-08-agent-hosting-platform-design.md` §5.2，记录附件清单随快照保存、运行时按需读取文本附件。
  - `AgentVersionConfig.skills` 项增加可选字段 `attachments?: Array<{ filename: string; contentType: string; size: number }>`；`buildAgentConfig` 查询 `skill_attachments` 的元数据列（不读 `data` 字节，快照体积可控且兼容无 `attachments` 字段的旧快照）。
  - `buildSystemPrompt` 对含附件的 Skill 在正文末尾列出附件路径清单并指明调用 `read_skill_attachment`。
  - `apps/worker/src/runner.ts` 与 `executors.ts`：仅当本次运行挂载的 Skill 至少有一个附件时，自动向工具清单注册非敏感内置工具 `read_skill_attachment(skillName, filename)`；执行器按 `config.skills` 白名单校验 `skillName` 与 `filename`，再按 `skill_id + filename` 查库返回 UTF-8 文本（单次上限 32,000 字符，超长截断提示；二进制内容返回明确错误文本，绝不把乱码灌给模型）。
- **备选方案**：发布时把所有附件正文直接全量拼进系统提示词。放弃原因：像 `bilingual-copy-humanizer` 这类包有 5 个 `references/*.md` 共 20KB+，全量常驻注入会严重浪费每轮 token 预算，也违背 `SKILL.md` 里「按需查阅参考」的设计。

### 7. 删除占用提示统一收敛到 `mutate` 辅助函数
- **决策**：扩展 `apps/web/src/lib/ui/mutate.ts`，当后端返回非 2xx JSON 且含 `agents: Array<{ name: string }>` 时，自动把占用名单拼入 toast 错误文案（如 `该工具仍被智能体草稿引用：退款客服`），工具、MCP 源与 Skill 删除弹窗共用同一套提示逻辑。

## Risks / Trade-offs

- **[Risk] AI 解析 `curl` / 文档时模型输出不稳定或夹带 Markdown 解释文字** → 在 `parseHttpToolWithModel` 中用结构化提示约束纯 JSON 输出、剥离围栏代码块，并经 `zod` + `validateInputSchema` 严格校验；解析结果仅回填前端表单，绝不自动落库，人工复核把关。
- **[Risk] 压缩包含恶意路径或超高压缩比炸弹（zip bomb）** → 在 `fflate` 解压过滤器与总字节累加中同时校验原始大小、解压后累计大小（10 MB）与条目数（100），并拒绝任何绝对路径、`..` 路径段与非法字符。
- **[Risk] `read_skill_attachment` 运行时按 `skill_id` 查库，若已发布版本指向的 Skill 后续增删了附件，回滚后可能找不到旧附件** → 快照中只存元数据，不存大块二进制（与凭证/模型配置同原则）；找不到文件时返回清晰错误给模型而非崩溃运行，且在设计文档与注释中明示此权衡。
- **[Risk] 更改 Skill 编辑入口（弹窗 → `/skills/[id]`）会影响既有 `e2e/skills.spec.ts` 与视觉快照** → 在任务中明确同步改造 `e2e/skills.spec.ts` 并检查/更新受影响的视觉基线。

## Migration Plan

- **数据库**：无需新增表或迁移脚本（现有 `tools`、`tool_sources`、`skills`、`skill_attachments` 与 `agent_versions.config` JSONB 均已满足要求；`config.skills[].attachments` 为可选字段，向后兼容旧版本记录）。
- **回滚**：代码级回滚即可，无破坏性数据变更；旧智能体版本快照无需重建。
