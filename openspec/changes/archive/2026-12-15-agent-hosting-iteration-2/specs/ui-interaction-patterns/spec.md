# Spec Delta

## ADDED Requirements

### Requirement: 会话内可展开的辅助信息使用 Collapsible
会话回放与对话工作区内默认折叠、点击就地展开的辅助信息（如滚动摘要）SHALL 使用 shadcn `Collapsible` 组件并登记在 `apps/web/docs/ui-patterns.md` 中。

#### Scenario: 展开会话摘要
- **WHEN** 用户点击会话回放区头部的摘要触发器
- **THEN** 摘要正文在当前位置展开，再次点击收起，不打开弹窗或跳转页面
