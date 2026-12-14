# skills Specification

## Purpose

平台级共享的 skill 库：用 markdown 写给模型看的操作手册，可附资源文件；智能体挂载后其内容注入系统提示，第一版全部常驻注入。

## Requirements

### Requirement: Skill 创建与编辑
登录用户 SHALL 可以创建、编辑、删除 skill；skill 包含名称、markdown 正文、可选附件。

#### Scenario: 创建 skill
- **WHEN** 用户创建 skill refund_policy，填写 markdown 正文并上传 policy.pdf
- **THEN** skill 出现在库中，附件可下载

#### Scenario: 编辑正文
- **WHEN** 用户修改 skill 正文并保存
- **THEN** 之后新发布的智能体版本使用新内容；已发布版本内容不变

### Requirement: 挂载与注入
智能体挂载的 skill，其正文 MUST 在每次运行的系统提示中完整注入；未挂载的 skill 不影响运行。

#### Scenario: 挂载后注入
- **WHEN** 智能体挂载了 skill refund_policy 并运行
- **THEN** 该次运行的模型请求系统提示包含 refund_policy 的正文

#### Scenario: 未挂载不注入
- **WHEN** 库中存在 skill A，但智能体未挂载它并运行
- **THEN** 系统提示不包含 A 的正文

### Requirement: 删除保护
删除 skill 时，若仍被任何智能体草稿引用，系统 MUST 拒绝删除并提示引用方；已发布版本因持有内容快照不受影响。

#### Scenario: 删除被引用 skill
- **WHEN** 用户删除一个被智能体草稿挂载的 skill
- **THEN** 删除被拒绝并列出引用它的智能体

### Requirement: Skill 压缩包导入
登录用户 SHALL 能够上传 `.zip` 技能压缩包导入为新的 Skill：系统解压并读取包根目录（或唯一顶层目录下）的 `SKILL.md` 作为 Skill 正文，默认名称取自其 YAML frontmatter 的 `name` 字段（缺失时取去后缀的压缩包文件名，且允许导入表单中手动指定或修改名称），压缩包内其余常规文件保留归一化后的相对路径一并作为附件保存；导入过程 MUST 拒绝路径穿越（`..` 或绝对路径）、超过文件数上限、超过解压总大小上限或缺少 `SKILL.md` 的压缩包。

#### Scenario: 导入标准技能压缩包
- **WHEN** 用户上传包含 `SKILL.md`（frontmatter `name: bilingual-copy-humanizer`）与 `references/banned-words.md` 等多个附属文件的 `.zip` 压缩包
- **THEN** 平台事务性地创建同名 Skill 及其全部附件（保留 `references/banned-words.md` 相对路径），用户可在列表与编辑页查看正文与附件

#### Scenario: 导入带唯一顶层包裹目录的压缩包
- **WHEN** 用户上传的 `.zip` 中所有文件位于单一顶层目录（如 `my-skill/SKILL.md`、`my-skill/references/a.md`）
- **THEN** 系统自动剥离该顶层前缀，以 `SKILL.md` 为正文、`references/a.md` 为附件路径

#### Scenario: 压缩包缺少 SKILL.md 或包含非法路径
- **WHEN** 用户上传不含 `SKILL.md`、包含 `../secret` 路径条目或总解压体积超限的压缩包
- **THEN** 服务端返回 `400` 与可读错误原因，数据库不产生任何残留 Skill 或附件

#### Scenario: 导入时 Skill 名称冲突
- **WHEN** 压缩包解析出的名称与已有 Skill 重名且用户未指定新名称
- **THEN** 服务端返回 `409` 提示名称已存在，允许用户在弹窗中修改目标名称后重试

### Requirement: Skill 列表删除与附件摘要展示
登录用户 SHALL 能在 Skill 列表页直接删除 Skill，删除前 MUST 经二次确认；若该 Skill 仍被未删除的智能体草稿引用，删除被拒绝并明确列出引用智能体名称；列表页「附件」列 MUST 以数量或单行省略方式呈现，避免多附件撑出页面横向滚动。

#### Scenario: 删除未被引用的 Skill
- **WHEN** 用户在 Skill 列表点击某条未被草稿挂载的 Skill 的「删除」并在确认框中确认
- **THEN** 该 Skill 及其所有附件一并被删除，列表移除该行并提示删除成功

#### Scenario: 删除被草稿引用的 Skill
- **WHEN** 用户尝试删除仍被「会议纪要助手」草稿挂载的 Skill
- **THEN** 删除被拒绝并明确提示仍被「会议纪要助手」引用，该 Skill 保留在列表中

### Requirement: Skill 独立编辑页与附件管理
Skill 的编辑入口 SHALL 导航至独立页面 `/skills/[id]`，支持修改 Skill 名称与 Markdown 正文、切换正文「编辑 / 预览」视图并用统一 toast 反馈保存结果；附件管理区 SHALL 采用自定义上传按钮/拖放区（不裸露浏览器原生文件输入样式），展示每个附件的相对路径与可读文件大小，支持下载、文本附件快捷预览以及删除单个附件（`DELETE /api/skills/[id]/attachments/[attId]`）；附件数量较多时附件列表 MUST 在固定最大高度内滚动。

#### Scenario: 在独立页修改名称与正文并预览 Markdown
- **WHEN** 用户从 Skill 列表点击「编辑」进入 `/skills/[id]`，修改名称与 Markdown 正文、切换「预览」查看渲染效果后点击保存
- **THEN** 名称与正文保存成功并弹出成功提示，刷新页面后仍为最新内容

#### Scenario: 上传与删除单个附件
- **WHEN** 用户在 `/skills/[id]` 的附件区选择文件上传，上传成功后点击该附件的「删除」并确认
- **THEN** 上传后该附件立即出现在列表中并显示文件名与可读大小，删除后立即从列表消失且下载接口返回 `404`

#### Scenario: 预览文本附件
- **WHEN** 用户在 `/skills/[id]` 点击一个 `.md` / `.txt` / `.json` / `.yaml` 文本附件的「预览」
- **THEN** 弹窗或展开区域展示该附件的 UTF-8 文本内容而不触发浏览器强制下载
