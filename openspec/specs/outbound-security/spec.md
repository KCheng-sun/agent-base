# outbound-security Specification

## Purpose

约束平台对外发起请求的目标地址：模型供应商、MCP 工具源、HTTP 工具、告警 webhook 的地址在保存前必须通过统一校验，防止登录用户借平台之手访问内网或本机服务（SSRF）。

## Requirements

### Requirement: 出站地址校验
新建或编辑模型供应商、MCP 工具源、HTTP 工具、告警规则时，地址 MUST 通过校验才保存：协议仅限 http / https；主机名不得为空、`localhost`、`.localhost`、`.local`、`.internal`；域名解析出的每个 IP 都不得落在私网、回环、链路本地、云元数据（169.254.0.0/16）或其 IPv4 映射的 IPv6 等价范围内。校验失败时表单就地显示错误并说明放行方式，不保存、不发请求（MCP 源 MUST NOT 在校验前发起发现请求）。部署方 MAY 用环境变量 `OUTBOUND_ALLOW_PRIVATE_HOSTS`（逗号分隔的主机名）放行内网目标：名单内的主机名跳过主机名黑名单与 IP 范围检查，协议检查照常。校验只在保存时进行，运行时请求不重复校验。

#### Scenario: 内网地址被拒
- **WHEN** 用户把 HTTP 工具的地址填为 `http://10.0.0.5/callback` 并保存
- **THEN** 提示地址不允许指向内网 / 本机，工具不保存

#### Scenario: 解析到回环的域名被拒
- **WHEN** 告警 webhook 地址的域名解析结果包含 127.0.0.1
- **THEN** 规则不保存，提示同上

#### Scenario: 放行名单
- **WHEN** 部署配置 `OUTBOUND_ALLOW_PRIVATE_HOSTS=example-mcp`，MCP 源地址为 `http://example-mcp:8080/mcp`
- **THEN** 校验通过，正常发起发现并注册

#### Scenario: 协议不在白名单
- **WHEN** 地址为 `ftp://example.com` 或 `file:///etc/passwd`
- **THEN** 提示只支持 http / https，不保存

#### Scenario: 存量配置不受影响
- **WHEN** 升级前已保存的内网地址未被编辑
- **THEN** 运行时照常使用，不做追溯校验
