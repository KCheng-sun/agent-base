# Spec Delta

## Purpose

平台级工具注册与管理能力：扩展 HTTP 工具的 AI 辅助参数提取、多自定义 Header 管理与 URL 路径参数替换，并补齐工具列表与 MCP 源的前端编辑、删除及引用保护体验。

## ADDED Requirements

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
