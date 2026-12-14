# Spec Delta

## Purpose

平台级工具注册表：把 MCP server 或 HTTP 接口登记为智能体可挂载的工具，支持敏感标记与凭证加密，供智能体按引用挂载。

## ADDED Requirements

### Requirement: MCP 工具源注册
系统 SHALL 允许登录用户注册 MCP server 类型工具源（HTTP 或 SSE 传输，含地址与可选鉴权头），并从该 server 发现可用工具（名称、描述、输入 JSON Schema）。

#### Scenario: 注册并发现工具
- **WHEN** 用户注册一个可访问的 MCP server 地址
- **THEN** 系统列出该 server 提供的工具及其参数 schema

#### Scenario: server 不可达
- **WHEN** 用户注册一个无法连接的 MCP server 地址
- **THEN** 注册失败并返回连接错误信息

### Requirement: HTTP 工具注册
系统 SHALL 允许登录用户注册 HTTP 工具：名称、描述、方法、URL、请求头、输入 JSON Schema，以及参数放置方式（body 或 query）。

#### Scenario: 注册 HTTP 工具
- **WHEN** 用户填写名称 get_order、方法 GET、URL、含 order_id 的输入 schema，参数放 query
- **THEN** 工具出现在工具库中，可被智能体挂载

#### Scenario: schema 非法
- **WHEN** 用户提交的输入 schema 不是合法 JSON Schema
- **THEN** 保存被拒绝并指出错误

### Requirement: 敏感标记
每个工具 SHALL 可单独标记为 sensitive；运行时 sensitive 工具被调用前 MUST 进入人工批准流程，非 sensitive 工具直接执行。

#### Scenario: 标记 sensitive
- **WHEN** 用户把工具 refund_api 标记为 sensitive 并保存
- **THEN** 之后任何智能体调用 refund_api 前都会进入 waiting_approval

### Requirement: 工具凭证加密
工具源的鉴权信息（如请求头中的 token）MUST 加密保存，页面与接口 MUST NOT 回显明文。

#### Scenario: 查看带凭证的工具
- **WHEN** 用户打开一个配置了鉴权头的工具源
- **THEN** 鉴权字段显示为掩码

### Requirement: 删除保护
删除工具或工具源时，若仍被任何智能体草稿引用，系统 MUST 拒绝删除并提示引用方；已发布版本因持有快照不受影响。

#### Scenario: 删除被引用工具
- **WHEN** 用户删除一个被智能体草稿挂载的工具
- **THEN** 删除被拒绝并列出引用它的智能体

#### Scenario: 已发布版本不受影响
- **WHEN** 用户删除一个只被已发布版本（不再被草稿引用）使用的工具
- **THEN** 删除成功，该版本运行时仍可调用此工具
