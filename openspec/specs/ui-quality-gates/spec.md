# ui-quality-gates Specification

## Purpose

让界面质量可被自动验证：端到端测试对全部页面做无障碍与地标检查，并提供可选的截图基线来发现非预期的视觉变化。

## Requirements

### Requirement: 无障碍自动检查
端到端测试 SHALL 遍历登录页与全部后台页面，按 WCAG 2.0 / 2.1 的 A、AA 级规则与常见最佳实践检查，违规数为 0 才通过。

#### Scenario: 运行端到端测试
- **WHEN** 运行 `pnpm test:e2e`
- **THEN** 无障碍用例覆盖全部页面且违规数为 0

### Requirement: 唯一主地标
每个页面 MUST 恰有一个 `main` 地标，且不嵌套在其他地标内。

#### Scenario: Playground
- **WHEN** 打开 Playground
- **THEN** 页面只有一个 `main` 地标

### Requirement: 截图基线
仓库 SHALL 提供独立的截图基线测试，覆盖登录页与各后台页面；它默认不随常规端到端测试运行，需显式执行，并提供更新基线的方式。

#### Scenario: 发现视觉变化
- **WHEN** 执行截图基线测试且某页面外观与基线不同
- **THEN** 对应用例失败并产出差异图
