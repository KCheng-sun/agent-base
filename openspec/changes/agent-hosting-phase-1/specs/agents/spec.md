# Spec Delta

## Purpose

智能体是一份可版本化的配置：模型、系统提示、挂载的工具与 skill、运行策略。发布生成不可变版本并可一键回滚；每个智能体一个稳定 API key 供外部调用。

## ADDED Requirements

### Requirement: 智能体草稿
登录用户 SHALL 可以创建、编辑、复制、删除智能体草稿，配置项包括：名称、模型（provider/model）、系统提示、挂载的工具、挂载的 skills、运行策略（maxSteps、timeoutMs、perToolTimeoutMs、maxRetries、tokenBudget、fallbackModel）。

#### Scenario: 创建草稿
- **WHEN** 用户填写名称、选择模型、写系统提示并保存
- **THEN** 智能体以草稿形式存在，未发布，不可通过外部 API 调用

#### Scenario: 校验
- **WHEN** 用户保存时 maxSteps 小于 1 或 tokenBudget 为负
- **THEN** 保存被拒绝并指出字段

### Requirement: 发布与不可变版本
发布 SHALL 生成带递增版本号的不可变版本；快照 MUST 包含系统提示、模型引用、所挂载工具的定义（名称、描述、参数 schema、端点）与 skill 的内容；工具凭证与供应商配置按引用不快照。

#### Scenario: 首次发布
- **WHEN** 用户对一个从未发布的智能体点击发布
- **THEN** 生成版本 v1，生产指针指向 v1

#### Scenario: 已发布版本不受后续编辑影响
- **WHEN** v1 发布后用户修改系统提示、编辑所挂载工具的描述、修改所挂载 skill 的正文
- **THEN** 通过 v1 运行时仍使用 v1 发布时的提示、工具描述和 skill 内容

#### Scenario: 轮换凭证无需重新发布
- **WHEN** 用户更新了某个工具的鉴权 token
- **THEN** v1 运行时使用新 token，无需重新发布

### Requirement: 生产指针与回滚
每个智能体 SHALL 有一个生产指针指向某个已发布版本；用户 SHALL 能把生产指针切回任意历史版本（回滚），不产生新版本。

#### Scenario: 回滚
- **WHEN** 智能体有 v1、v2、v3 且生产指向 v3，用户对 v1 点击"回滚到此"
- **THEN** 生产指针指向 v1，外部 API 默认调用按 v1 运行，版本列表仍为 v1、v2、v3

### Requirement: 智能体 API key
每个智能体 SHALL 有一个平台签发的稳定 API key；外部调用默认打到生产版本，带 version 参数时 MUST 调用指定版本；发布新版本不改变 key。

#### Scenario: 发布后 key 不变
- **WHEN** 智能体从 v1 发布到 v2
- **THEN** 原 API key 继续有效，默认调用打到 v2

#### Scenario: 钉住版本
- **WHEN** 外部调用带 version=v1
- **THEN** 按 v1 运行，即使生产指针已指向 v2

#### Scenario: 重置 key
- **WHEN** 用户点击"重置 API key"
- **THEN** 生成新 key，旧 key 立即失效

### Requirement: 运行策略默认值
新建智能体的运行策略 SHALL 有默认值：maxSteps 20、timeoutMs 300000、perToolTimeoutMs 60000、maxRetries 3、tokenBudget 不限、fallbackModel 无。

#### Scenario: 新建智能体
- **WHEN** 用户创建智能体且不修改运行策略
- **THEN** 运行时按上述默认值执行

### Requirement: 删除
删除智能体 SHALL 保留配置与运行记录但不再出现在列表中，其 API key 立即失效。

#### Scenario: 删除后调用
- **WHEN** 智能体被删除后用其 API key 调用
- **THEN** 返回 404
