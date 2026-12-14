# Spec Delta

## Purpose

智能体运行时对 Skill 附件的按需读取能力：当挂载的 Skill 包含附件时，在系统提示词中向模型披露可用附件路径，并提供受限的内置只读工具按需读取文本附件。

## ADDED Requirements

### Requirement: 系统提示词披露已挂载 Skill 的附件清单
当智能体挂载的 Skill 包含附件时，系统组装的系统提示词 MUST 在对应 Skill 正文下方列出该 Skill 可按需读取的附件相对路径清单，并提示使用内置工具 `read_skill_attachment` 读取；不含附件的 Skill MUST NOT 附加冗余提示，且兼容未包含附件清单字段的历史版本快照。

#### Scenario: 挂载含附件的 Skill 运行
- **WHEN** 智能体挂载了包含 `references/banned-words.md` 与 `references/examples.md` 的 Skill 并发起运行
- **THEN** 发往模型的系统提示词同时包含该 Skill 的正文与这两个附件的相对路径清单

#### Scenario: 历史版本快照不含附件字段
- **WHEN** 运行一个在本变更之前发布的旧版本智能体（快照中的 `skills` 项无 `attachments` 字段）
- **THEN** 系统按无附件正常组装系统提示词，不报错且不注入附件读取工具

### Requirement: 内置只读工具 read_skill_attachment 按需读取文本附件
当且仅当本次运行挂载的 Skill 中至少有一个包含附件时，运行时 SHALL 自动向模型注册内置非敏感只读工具 `read_skill_attachment(skillName, filename)`；模型调用该工具时，执行器 MUST 校验目标 Skill 属于本次运行挂载集合，从数据库读取匹配附件的 UTF-8 文本并按单次长度上限截断返回；对未挂载的 Skill、不存在的文件名或非文本二进制附件 MUST 返回可读错误文本给模型（不崩溃运行）。

#### Scenario: 模型按需读取已挂载 Skill 的参考文档
- **WHEN** 智能体在运行过程中调用 `read_skill_attachment({ skillName: "bilingual-copy-humanizer", filename: "references/banned-words.md" })`
- **THEN** 工具调用无需人工审批，返回该附件的文本内容并记录正常 `tool_call` / `tool_result` 步骤

#### Scenario: 越权读取未挂载 Skill 或不存在的文件
- **WHEN** 模型尝试调用 `read_skill_attachment` 读取未挂载到当前智能体的 Skill 或不存在的文件名
- **THEN** 执行器返回明确错误文本（拒绝跨 Skill 访问），不泄露未挂载 Skill 的附件内容

#### Scenario: 无附件时不暴露内置工具
- **WHEN** 智能体未挂载任何 Skill 或挂载的 Skill 均无附件
- **THEN** 发往模型的工具列表中不包含 `read_skill_attachment`
