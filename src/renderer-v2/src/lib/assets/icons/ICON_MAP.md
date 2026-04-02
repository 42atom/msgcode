---
owner: codex
assignee: codex
reviewer: user
why: 给 renderer-v2 的正式前端提供 icon 语义映射真相，避免执行时把 raw 文件名和界面语义混在一起
scope: src/renderer-v2/src/lib/assets/icons
risk: low
accept: 执行同学能按语义名找到对应 icon，不再靠猜文件名
implicit:
  waiting_for: ""
  next_check: ""
  stale_since: ""
links: []
---

# Icon Map

原则：
- 先按“界面语义”选 icon，再落到具体 svg 文件。
- 优先用本目录现有 icon；不要顺手退回 `lucide`。
- 如果 Sketch 里是“窗口控制语义图标”，不要直接拿普通箭头硬顶，先在这里补语义映射。

## 已确认映射

| 界面语义 | 资产文件 | 当前使用位置 | 备注 |
|---|---|---|---|
| settings-nav-icon | `settings-line.svg` | `routes/+page.svelte` `routes/settings/+layout.svelte` | Settings 入口与导航 |
| workspace-nav-icon | `workspace-line.svg` | `routes/settings/+layout.svelte` | Settings 左栏 Workspace |
| api-provider-nav-icon | `ai-line.svg` | `routes/settings/+layout.svelte` | Settings 左栏 API 提供商 |
| local-provider-nav-icon | `docker-model.svg` | `routes/settings/+layout.svelte` | Settings 左栏 本地提供商 |
| identity-nav-icon | `user-line.svg` | `routes/settings/+layout.svelte` | Settings 左栏 我的身份 |
| add-workspace-dir-icon | `new-workspace.svg` | `routes/settings/workspace/+page.svelte` | “添加其他目录”入口 |
| select-chevron-icon | `chevron-down.svg` | `ui/select/*` | Select 展开箭头 |
| finder-open-icon | `finder-line.svg` | 待接入 | 打开目录 / 在 Finder 中显示 |
| more-actions-icon | `more-line.svg` | 待接入 | 更多操作 |
| close-action-icon | `close-line.svg` | 待接入 | 关闭 / 清除 / dismiss |
| delete-action-icon | `trash-line.svg` | `settings-providers-editor.svelte` | 删除 provider / remove |
| external-link-icon | `external-link-line.svg` | 待接入 | 外链 / 打开外部资源 |
| secret-visible-icon | `eye-line.svg` | `settings-providers-editor.svelte` `settings/channels/feishu/+page.svelte` | 显示密钥 / secret visible |
| secret-hidden-icon | `eye-off-line.svg` | `settings-providers-editor.svelte` `settings/channels/feishu/+page.svelte` | 隐藏密钥 / secret hidden |

## 主窗口一级导航建议

| 界面语义 | 建议资产文件 | 备注 |
|---|---|---|
| neighbor-nav-icon | `neighbor-line.svg` | 主窗口左栏 邻居 |
| base-nav-icon | `base-line.svg` | 主窗口左栏 基座 |
| workspace-main-nav-icon | `workspace-line.svg` | 主窗口左栏 工作区 |

## 状态图标建议

| 界面语义 | 建议资产文件 |
|---|---|
| status-ok-icon | `status-ok-line.svg` |
| status-warning-icon | `status-warning-line.svg` |
| status-error-icon | `status-error-line.svg` |

## 待用户单独裁定的窗口控制图标

这两颗不要先用普通箭头冒充：

| 界面语义 | 当前状态 | 说明 |
|---|---|---|
| window-back-icon | pending | 用户已指出它是“分栏收起”语义，不是普通返回箭头 |
| window-expand-icon | pending | 用户会单独从参考图裁出；导入后再补正式映射 |

## 执行规则

1. 新页面先查本表，再选 svg。
2. 表里没有的语义，先补映射，再写代码。
3. 若必须新增 icon，先从 Sketch `Icons` 页导出，再补本表。
