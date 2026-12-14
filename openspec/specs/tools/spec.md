# tools Specification

## Purpose

平台级工具注册表：把 MCP server 或 HTTP 接口登记为智能体可挂载的工具，支持敏感标记与凭证加密，供智能体按引用挂载。

## Requirements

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

### Requirement: HTTP 工具 AI 辅助解析与回填
系统 SHALL 在注册 HTTP 工具的界面中提供辅助解析入口：管理员粘贴 `curl` 命令或 HTTP 接口文档并选择已配置的模型后，服务端调用该模型按结构化契约提取工具名称、描述、方法、URL、参数位置、业务请求头与输入 JSON Schema 并返回前端回填，绝不自动落库；解析过程 MUST 自动剥离浏览器抓包常见的噪音请求头（如 `sec-ch-ua*`、`sec-fetch-*`、`priority`、`accept-language` 等）。

#### Scenario: 粘贴 curl 生成参数并回填
- **WHEN** 管理员在「注册 HTTP 工具」弹窗粘贴一条含查询参数与多条请求头的 `curl` 命令，选择已配置模型并点击解析
- **THEN** 表单自动回填名称、描述、URL（去掉示例查询串）、方法、参数位置、过滤噪音后的业务请求头与合法 JSON Schema，管理员可继续编辑后手动点击保存

#### Scenario: 粘贴 HTTP 接口文档生成参数并回填
- **WHEN** 管理员粘贴一段描述接口地址、方法、入参字段与鉴权方式的 HTTP 文档文本并点击解析
- **THEN** 表单回填对应的 HTTP 工具字段与符合文档描述的 JSON Schema

#### Scenario: 模型调用失败或输出无法解析
- **WHEN** 所选模型不可达、鉴权失败或返回内容不符合目标结构
- **THEN** 服务端返回明确错误，弹窗就地展示错误提示且不清空管理员已输入的源文本和表单内容

#### Scenario: 未配置模型供应商时禁用辅助解析
- **WHEN** 平台尚未配置任何模型供应商
- **THEN** 弹窗内明确提示需先配置模型供应商，常规手动填写与注册流程仍可正常使用

### Requirement: HTTP 工具多条自定义 Header 管理
系统 SHALL 允许 HTTP 工具保存任意多条自定义请求头（键值对），并在创建与编辑表单中以可增删的多行键值输入呈现；编辑已有工具时，既有加密请求头的值 MUST 仅展示掩码占位，管理员不修改某条既有请求头时保留其原加密值，可新增、覆盖或删除单条请求头。

#### Scenario: 创建含多条请求头的 HTTP 工具
- **WHEN** 管理员在创建表单添加 `X-API-Key` 与 `Referer` 两条请求头并提交
- **THEN** 工具保存成功，运行时发出的 HTTP 请求携带这两条请求头，列表与编辑表单均不回显明文值

#### Scenario: 编辑 HTTP 工具时局部增删请求头
- **WHEN** 管理员编辑已有 HTTP 工具，保持 `Authorization` 未改动、新增 `X-Tenant` 并删除旧的 `X-Legacy` 后保存
- **THEN** `Authorization` 原密文完整保留，`X-Tenant` 加密生效，`X-Legacy` 被移除

### Requirement: HTTP 工具 URL 路径参数替换
当 HTTP 工具的 URL 模板包含 `{param}` 形式的路径占位符时，执行器 MUST 在入参校验通过后，将同名参数按 URL 编码替换进路径，并仅把剩余未消耗的参数按 `query` 或 `body` 方式发送。

#### Scenario: 路径参数与查询参数混用
- **WHEN** HTTP 工具 URL 为 `https://api.example.com/users/{id}/orders`、参数位置为 `query`，模型调用入参为 `{ "id": "u/1", "status": "paid" }`
- **THEN** 实际请求地址为 `https://api.example.com/users/u%2F1/orders?status=paid`，且查询串中不再重复包含 `id`

### Requirement: 工具列表与 MCP 源前端编辑及删除
管理员 SHALL 能在工具库页面直接编辑与删除工具、删除 MCP 源：HTTP 工具可编辑名称、描述、方法、URL、参数位置、请求头、输入 Schema 与敏感标记；MCP 工具仅允许编辑描述与敏感标记；删除工具或 MCP 源前 MUST 经二次确认，若被未删除的智能体草稿引用则拒绝删除并列出占用该工具的智能体名称。

#### Scenario: 编辑 HTTP 工具
- **WHEN** 管理员点击某条 HTTP 工具的「编辑」，修改描述与 URL 后保存
- **THEN** 保存成功并弹出提示，表格立即反映更新后的描述与地址

#### Scenario: 删除未被引用的 HTTP 工具
- **WHEN** 管理员点击某条未被草稿挂载的 HTTP 工具的「删除」并在确认框中确认
- **THEN** 工具从工具列表消失并弹出删除成功提示

#### Scenario: 删除被智能体草稿引用的工具或 MCP 源
- **WHEN** 管理员尝试删除仍被智能体「退款客服」草稿挂载的工具或其所属 MCP 源
- **THEN** 删除被拒绝，页面明确提示该工具仍被「退款客服」引用，列表内容保持不变

#### Scenario: 删除未被引用 MCP 源
- **WHEN** 管理员确认删除一个旗下工具均未被草稿引用的 MCP 源
- **THEN** 该 MCP 源及其发现的所有工具一同从列表中移除
