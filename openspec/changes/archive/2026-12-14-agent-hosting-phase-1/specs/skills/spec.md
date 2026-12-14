# Spec Delta

## Purpose

平台级共享的 skill 库：用 markdown 写给模型看的操作手册，可附资源文件；智能体挂载后其内容注入系统提示，第一版全部常驻注入。

## ADDED Requirements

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
