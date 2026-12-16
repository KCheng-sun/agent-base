# Spec Delta

## MODIFIED Requirements

### Requirement: 侧边栏导航
后台 SHALL 使用侧边栏导航，分为两组：「智能体、会话记录、运行记录、评测、告警、审批」与「资源与配置：Skill 库、工具库、模型供应商」；「工具库」「模型供应商」MUST 仅对 admin 显示，「Skill 库」对所有登录用户可见，分组标题在组内至少有一项可见时显示；「审批」入口在存在待审批运行时 SHALL 显示数量角标。访问旧地址 `/playground` MUST 重定向至 `/agents`。

#### Scenario: 普通成员
- **WHEN** member 登录后打开任意后台页面
- **THEN** 侧边栏显示第一组六项「智能体、会话记录、运行记录、评测、告警、审批」，以及「资源与配置」组里只有「Skill 库」一项

#### Scenario: 管理员
- **WHEN** admin 登录后打开任意后台页面
- **THEN** 侧边栏显示两组共九项：第一组六项与「资源与配置」组的「Skill 库、工具库、模型供应商」

#### Scenario: 访问旧 Playground 地址
- **WHEN** 已登录用户直接访问 `/playground`
- **THEN** 页面重定向到 `/agents`

#### Scenario: 待审批角标
- **WHEN** 存在 2 条 waiting_approval 运行
- **THEN** 「审批」入口显示角标「2」；全部处理后角标消失
