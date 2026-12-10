# Workspace `custom` HTML 沙箱写回 Bridge（v2）

- 状态：accepted
- 日期：2026-12-10
- 决策者：维护者 Otirik
- 关联需求：PRD [`§7.7 AGT-007 / AGT-008 / AGT-009 / AGT-013`](../requirements/0002-product-requirements/part-07-3.md)、[`§10 NFR-006 / §12 Phase 3`](../requirements/0002-product-requirements/part-10-12.md)
- 关联架构：[`§10.7 可视化页面安全`](../architecture/0001-cosmos-foundation/part-07-12.md)、[`信息领域模型 Workspace 模板`](../architecture/0002-information-model/part-05-10.md)
- 前置决定：[`ADR-0037`](../adr/0037-workspace-custom-html-sandbox-v1.md)（承接其 Revisit Gate 第 2 条，不修改 `ADR-0037` 原文）
- 稳定决定：[`ADR-0038`](../adr/0038-workspace-custom-html-bridge-v2.md)

## 问题、目标与非目标

`Workspace` `custom` HTML 安全沙箱 v1（[ADR-0037](../adr/0037-workspace-custom-html-sandbox-v1.md)）已落地单页隔离渲染与服务端 `parse5` fail-closed 校验，但沙箱内交互组件（如测验进度、卡片筛选、折叠状态、练习评分）无法持久化：刷新页面或重新生成版本后交互状态即丢失。

本提案针对 `ADR-0037` Revisit Gate 第 2 条，在不放松浏览器沙箱与零网络 CSP 安全边界的前提下，交付 **Workspace `custom` HTML 沙箱写回 Bridge v2**：

- 在现有 `WorkspaceInteractionState.stateJson` 内新增独立的纯 JSON `customState` 槽位（零 Prisma 迁移、零新增 HTTP 路由），与宿主管理的 `notes` 和 `checklist` 彻底隔离。
- 由宿主向 `srcDoc` `<head>` 注入冻结只读的 `window.cosmosBridge`（`version: 1`），提供 `getState()`、`setState(nextState, expectedRevision?)` 与 `onStateChange(listener)`，支持跨刷新、跨合法重生成与恶意生成拒发后的状态保留。
- 当前版本默认启用受限即时写回（10 次 / 10 秒滑动窗口限流 + 单飞串行互斥 + CAS 冲突回传），历史版本自动切换为只读并在宿主侧阻断全部写回请求（0 次 `PUT`）。
- 宿主在存在已保存 `customState` 时提供「重置页面状态」按钮与二次确认弹窗，仅清空 `customState` 并同步推送至沙箱，不影响右侧清单、个人笔记或已生成版本。

明确的非目标（本切片不做）：

- 不开放沙箱读取或改写宿主 `notes`、`checklist`、工作区元数据、来源正文、Secret 或任意 `/api/v1/*` 接口。
- 不放松 `iframe` 的 `sandbox="allow-scripts"` 与严格零网络 CSP，不添加 `allow-same-origin` 等任何放宽项。
- 不交付多文件页面包（`renderMode = "bundle"` / `<dataRoot>/artifacts/`）与 Agent Session / Web Chat（留待后续切片）。

## 当前行为与证据

- [`packages/api-views/src/workspace.ts`](../../packages/api-views/src/workspace.ts)：v1 的 `workspaceInteractionStateSchema` 与 `updateWorkspaceInteractionStateCommandSchema` 仅包含 `notes` 与 `checklist`，无独立页面状态槽位与 JSON 深度/键数/原型键校验。
- [`apps/backend/src/modules/workspaces/adapters/workspaces-adapter.ts`](../../apps/backend/src/modules/workspaces/adapters/workspaces-adapter.ts)：`updateInteractionState` 直接按 `{ notes, checklist }` 覆写 `stateJson`。
- [`apps/web/src/features/workspaces/model/custom-html-sandbox.ts`](../../apps/web/src/features/workspaces/model/custom-html-sandbox.ts) 与 [`workspace-custom-html-view.tsx`](../../apps/web/src/features/workspaces/view/sections/workspace-custom-html-view.tsx)：v1 仅接受只读 `cosmos:custom-height` 高度回传，并采用由 `useId` + `revision.id` 派生的确定性 token；无跨帧读写协议、限流或重置入口。

## 方案与取舍

### 1. 槽位作用域：独立 `customState` 槽位（`custom_only`）

- **选用方案**：沙箱仅能读写 `WorkspaceInteractionState.stateJson.customState`，完全隔离宿主 `notes` 与 `checklist`；宿主保存侧栏时省略 `customState` 以保留后端已有值，沙箱保存时宿主始终回传已提交的 `committed.notes` / `committed.checklist` 而非未保存的输入框草稿。
- **放弃方案**：允许沙箱读写共享 `notes`/`checklist`。会造成不可信模型生成脚本篡改用户人工真相、并与侧栏编辑产生双向草稿覆盖冲突。

### 2. 写回授权策略：默认启用受限即时写回 + 历史版本自动只读（`auto_enabled`）

- **选用方案**：当前版本默认允许 `window.cosmosBridge.setState`，依靠纯 JSON 强校验（深度 ≤ 6、总键数 ≤ 200、UTF-8 ≤ 64 KiB、禁 `__proto__`/`constructor`/`prototype`/稀疏数组/Symbol/不可枚举属性）、单飞互斥、CAS 版本号与 10 次 / 10 秒滑动窗口限流防洪；切换到历史版本自动置 `readOnly: true` 并本地拒写。
- **放弃方案**：每次写入弹人工确认或默认关闭需手动解锁。测验、筛选、折叠等高频轻交互会被弹窗打断，降低自定义页面可用性。

### 3. 持久化载体：复用 `WorkspaceInteractionState.stateJson`（零迁移）

- **选用方案**：保持 `schemaVersion: 1` 与既有 `PUT /api/v1/workspaces/:workspaceId/interaction-state` 路由，在 `stateJson` 中增量携带 `customState`；读取旧行缺失 `customState` 时默认回退 `{}`，写入在同一 Prisma 事务内完成 CAS 与留存合并；领域事件仍仅记录 `{ workspaceId, revision }`，不写入原始 `customState`。
- **放弃方案**：新建独立 `WorkspaceCustomState` 表与新路由。增加迁移与前端双版本同步复杂度，却无独立生命周期诉求。

## 数据、接口、安全、迁移与回滚影响

- **数据与迁移**：零 Prisma 迁移，零历史表回填；旧库 JSON 自动向上兼容。
- **公共契约（`@cosmos/api-views`）**：新增 `workspaceLimits.maxCustomStateBytes`（65536）、`maxCustomStateDepth`（6）、`maxCustomStateKeys`（200），导出 `WorkspaceCustomState`、`validateWorkspaceCustomState`、`workspaceCustomStateSchema`；`workspaceInteractionStateSchema` 增 `customState`（默认 `{}`），`updateWorkspaceInteractionStateCommandSchema` 增可选 `customState`；`entry-surface.txt` 增 3 项导出，无删除或破坏性变更。
- **安全边界**：
  - 每次挂载生成 `crypto.getRandomValues` 16 字节随机 token（闭包私有，不挂 `window`）；宿主仅接受 `event.origin === "null"`、`event.source === iframe.contentWindow`、token 与合法 `requestId` 全匹配的请求。
  - `srcDoc` 不内嵌 `customState`，写入不触发 `iframe` 重载；CSP `<meta>` 保持 `<head>` 首位且字面量零放宽；`window.cosmosBridge` 在作者 `<script>` 之前以不可写、不可配置冻结对象注入。
  - `postMessage` 校验顺序严格 fail-closed：`readOnly` → `invalid_state` → `write_in_progress` → `conflict` → `rate_limited` → 持久化提交。
- **发布与回滚**：无数据库结构变更，可随时通过代码回退；既有 `stateJson` 中保留的 `customState` 字段在回滚前或升级后均不影响 `notes`/`checklist` 读取。

## 对稳定文档的预期改动

- 新增稳定架构决定 [`docs/adr/0038-workspace-custom-html-bridge-v2.md`](../adr/0038-workspace-custom-html-bridge-v2.md) 并登记到 [`docs/adr/README.md`](../adr/README.md)（保持 `ADR-0037` 原文不变）。
- 同步 [`docs/spec/README.md`](../spec/README.md)、[`docs/spec/contracts/0001-public-contracts.md`](../spec/contracts/0001-public-contracts.md)、[`docs/spec/interfaces/0005-web-client.md`](../spec/interfaces/0005-web-client.md)、[`docs/spec/storage/0001-prisma-repository/part-03-persistence.md`](../spec/storage/0001-prisma-repository/part-03-persistence.md) 与 [`docs/status/README.md`](../status/README.md)。

## 决策记录

- **2026-12-10（accepted 并完成 worktree 实现与验证）**：维护者 Otirik 确认 3 项边界（独立 `customState` 槽位、默认启用受限即时写回 + 历史版本自动只读、隔离 worktree `.worktree/workspace-custom-html-bridge-v2` / `feat/workspace-custom-html-bridge-v2` 实施）并批准方案与同步文档。稳定决定已固化为 [ADR-0038](../adr/0038-workspace-custom-html-bridge-v2.md)。
