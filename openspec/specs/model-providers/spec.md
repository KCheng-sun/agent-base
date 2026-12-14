# model-providers Specification

## Purpose

平台管理员维护可用的模型供应商（地址、密钥、模型列表与上下文窗口），供智能体按 provider/model 引用；密钥加密保存，对任何页面和接口都不回显明文。

## Requirements

### Requirement: 供应商配置项
系统 SHALL 允许 admin 创建、编辑、删除模型供应商，配置项包括：名称、类型（openai-compatible / anthropic / openai）、base URL、API key、模型列表（模型名与上下文窗口大小）。

#### Scenario: 创建 openai-compatible 供应商
- **WHEN** admin 填写名称、类型 openai-compatible、base URL、API key，并添加模型 deepseek-chat（上下文 64000）
- **THEN** 供应商出现在列表中，该模型可被智能体引用

#### Scenario: 缺少必填项
- **WHEN** admin 提交时缺少 API key 或模型列表为空
- **THEN** 保存被拒绝并指出缺失字段

### Requirement: 密钥加密与脱敏
系统 MUST 以加密形式保存 API key；任何接口和页面 MUST NOT 回显完整密钥，只返回掩码（如末 4 位）。

#### Scenario: 查看供应商
- **WHEN** admin 打开已保存的供应商
- **THEN** API key 字段显示为掩码，不显示明文

#### Scenario: 存储中不可读
- **WHEN** 直接读取持久化存储中的供应商记录
- **THEN** API key 字段是密文

### Requirement: 供应商引用与删除保护
删除供应商时，若仍被任何智能体草稿引用，系统 MUST 拒绝删除并提示引用方；已发布版本因按引用使用供应商，不阻止删除。

#### Scenario: 删除被引用的供应商
- **WHEN** admin 删除一个被某智能体草稿引用了模型的供应商
- **THEN** 删除被拒绝，并列出引用它的智能体

#### Scenario: 删除未被引用的供应商
- **WHEN** admin 删除一个没有任何智能体草稿引用的供应商
- **THEN** 删除成功

### Requirement: 连通性校验
系统 SHALL 允许 admin 在保存供应商前校验连通性（用给定配置发起一次最小请求），并返回成功或具体错误。

#### Scenario: 校验失败
- **WHEN** admin 填错 API key 并点击"测试连接"
- **THEN** 返回鉴权失败的错误信息

#### Scenario: 校验成功
- **WHEN** admin 填写正确配置并点击"测试连接"
- **THEN** 返回成功
