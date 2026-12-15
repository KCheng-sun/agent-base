# Spec Delta

## MODIFIED Requirements

### Requirement: 发布与不可变版本
发布 SHALL 生成带递增版本号的不可变版本；快照 MUST 包含系统提示、模型引用、所挂载工具的定义（名称、描述、参数 schema、端点）、skill 的内容以及所挂载子智能体及其当时的生产版本 id；工具凭证与供应商配置按引用不快照。

#### Scenario: 首次发布
- **WHEN** 用户对一个从未发布的智能体点击发布
- **THEN** 生成版本 v1，生产指针指向 v1

#### Scenario: 已发布版本不受后续编辑影响
- **WHEN** v1 发布后用户修改系统提示、编辑所挂载工具的描述、修改所挂载 skill 的正文或发布子智能体的新版本
- **THEN** 通过 v1 运行时仍使用 v1 发布时的提示、工具描述、skill 内容与子智能体版本

#### Scenario: 轮换凭证无需重新发布
- **WHEN** 用户更新了某个工具的鉴权 token
- **THEN** v1 运行时使用新 token，无需重新发布

### Requirement: 删除
删除智能体 SHALL 保留配置与运行记录但不再出现在列表中，其 API key 立即失效；若其他未删除智能体的草稿挂载它为子智能体，系统 MUST 拒绝删除并列出占用者。

#### Scenario: 删除后调用
- **WHEN** 智能体被删除后用其 API key 调用
- **THEN** 返回 404

#### Scenario: 作为子智能体被占用
- **WHEN** 智能体 A 的草稿挂载了 B，用户尝试删除 B
- **THEN** 返回 409，错误信息列出 A
