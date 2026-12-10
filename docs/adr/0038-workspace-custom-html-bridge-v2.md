# ADR-0038：Workspace `custom` HTML 沙箱写回 Bridge v2

- 状态：accepted
- 日期：2026-12-10
- 决策者：维护者 Otirik
- 关联提案：[`workspace-custom-html-bridge-v2`](../proposals/workspace-custom-html-bridge-v2.md)
- 关联文档：[`0037`](0037-workspace-custom-html-sandbox-v1.md)（承接其 Revisit Gate 第 2 条，原文保持不变）、[`0035`](0035-repo-layout-and-modular-boundaries.md)（模块化单体与 Web MVVM 边界）、[`0002-product-requirements.md`](../requirements/0002-product-requirements.md)（AGT-007/008/009/013、NFR-006）

## Context

[ADR-0037](0037-workspace-custom-html-sandbox-v1.md) 交付了 Workspace 第 5 类 `custom` 单页 HTML 安全沙箱 v1，但刻意在首版关闭了跨帧写回通道（将其列为 Revisit Gate 第 2 条）。进入 Phase 3 路线 A 切片 A1 后，`custom` 页面内的测验、筛选、进度卡片等交互需要跨页面刷新和跨版本重生成持久化，同时必须严守三项底线：不得放松 `sandbox="allow-scripts"` 与严格零网络 CSP、不得让沙箱脚本接触或覆盖用户宿主侧的 `notes`/`checklist` 真相、不得引入新的数据库表迁移或 HTTP 路由面。

## Decision

### 1. 独立 `customState` 槽位与严格纯 JSON 校验合同

- 在 `@cosmos/api-views`（`packages/api-views/src/workspace.ts`）中为 `WorkspaceInteractionState` 新增 `customState: WorkspaceCustomState`（默认值 `{}`，保持 `schemaVersion: 1`），并在 `UpdateWorkspaceInteractionStateCommand` 中新增可选 `customState`。
- `validateWorkspaceCustomState` 与 `workspaceCustomStateSchema` 实行 fail-closed 约束：
  - 根节点必须为纯对象（原型为 `Object.prototype` 或 `null`）；
  - 禁止 `__proto__`、`constructor`、`prototype` 键名（含 `JSON.parse` 与 structured clone 构造的自有属性），禁止稀疏数组、Symbol 键、不可枚举自有属性、非有限数（`NaN`/`Infinity`）及非 JSON 值；
  - 边界常量固化于 `workspaceLimits`：最大嵌套深度 `6`（`maxCustomStateDepth`）、递归总键数上限 `200`（`maxCustomStateKeys`）、UTF-8 序列化字节上限 `65536`（`maxCustomStateBytes`）。

### 2. 零迁移持久化与宿主/沙箱双向隔离

- 复用现有 `WorkspaceInteractionState.stateJson` 列与既有 `PUT /api/v1/workspaces/:workspaceId/interaction-state` CAS 端点，零 Prisma 迁移、零新增路由。
- 后端 `PrismaWorkspacesAdapter`：新建工作区时初始化 `{ notes: "", checklist: [], customState: {} }`；更新交互状态时若命令省略 `customState`（宿主侧栏保存路径），在同事务内读取并原样保留已持久化的 `customState`；若旧行缺失 `customState` 键则默认读取为 `{}`；领域事件 `workspace.interaction_updated.v1` 仍仅承载 `{ workspaceId, revision }`，不落日志或事件原文。
- Web ViewModel（`useWorkspaceInteraction` / `useWorkspaceDetail`）：维护同步更新且按 `workspaceId` 单调保护 revision 的 `committedRef` 与单飞互斥锁 `customWriteInFlightRef`；沙箱写回始终携带 `committed.notes` / `committed.checklist`（绝不提交或覆盖用户正在编辑的未保存草稿），409 冲突自动重载最新提交状态而不覆盖脏草稿。

### 3. `window.cosmosBridge` v1 跨帧协议、随机 token 与限流

- 保持 `<iframe sandbox="allow-scripts" referrerPolicy="no-referrer">` 与 `ADR-0037` 定义的严格零网络 CSP 字面量零放宽，并将 `window.cosmosBridge`（`version: 1`，含 `getState`、`setState`、`onStateChange`，通过 `Object.defineProperty` 冻结注入）与高度上报合并为 `<head>` 中单一宿主 `<script>`（位于 CSP `<meta>` 与主题 `<style>` 之后、作者 `<script>` 之前）；`srcDoc` 不嵌入 `customState`，写入不触发 iframe 重载。
- 宿主每次挂载使用 `crypto.getRandomValues`（16 字节）生成独立随机 token，token 仅驻留沙箱闭包不暴露到 `window`；消息解析强制校验 `event.origin === "null"`、`event.source === iframe.contentWindow`、token 与 `requestId` 格式。
- 写回处理遵循固定 fail-closed 顺序：`read_only` → `invalid_state` → `write_in_progress` → `conflict` → `rate_limited`（默认滑动窗口 10 次 / 10 秒）→ 服务端 CAS 持久化；客户端单实例未决请求上限 `32`、超时 `10_000` ms。
- 宿主仅在 `revision` 或 `readOnly` 相对 `lastSyncedRef` 发生变化且无本地在途写入时推送 `cosmos:bridge:state-sync`，避免回声循环并确保宿主侧保存或重置后沙箱内 revision 同步前进。

### 4. 历史版本只读、受控宿主重置与看板边界

- 切换查看历史版本时自动以 `readOnly: true` 挂载沙箱，宿主在本地直接返回 `read_only` 错误且发出 0 次 HTTP `PUT`，并展示只读提示文案。
- 当前版本存在非空 `customState` 时，宿主在隔离视图头部提供「重置页面状态」按钮与同级受控 `AlertDialog` 二次确认弹窗；确认后仅将 `customState` 重置为 `{}` 并经 `state-sync` 通知页面，保留 `notes`、`checklist` 与已生成版本。
- `custom` 系统提示词补充 `window.cosmosBridge` v1 API 与安全约束；首页看板（`/`）维持卡片展示与 0 `iframe`。

## Consequences

### 正面影响

- `custom` 交互页面在不牺牲任何沙箱隔离与零网络约束的前提下获得跨刷新、跨重生成与跨恶意生成拒发的持久化状态能力。
- 零数据库迁移、零新增路由、零新增第三方依赖，现有整库备份与恢复无需额外适配。
- 宿主侧草稿、已提交笔记/清单与沙箱 `customState` 彼此隔离，消除了双向覆盖风险。

### 代价与约束

- `customState` 与 `notes`/`checklist` 共享 `WorkspaceInteractionState.revision` CAS 序列；高频并存编辑依赖宿主 `state-sync` 同步最新 revision，极端并发下沙箱可能收到一次 `conflict` 并需按回传的 `currentRevision`/`state` 重试。
- 单工作区 `customState` 上限 64 KiB / 深度 6 / 200 键，仅适合交互进度与轻状态，不适合存放大体积媒体或业务主数据。

## Revisit Gate

满足以下任一条件时应重新评估本 ADR：

1. 交付多文件页面包（`renderMode = "bundle"`）且页面需要突破 64 KiB JSON 轻状态上限或存储二进制附件。
2. 需要向沙箱开放只读宿主上下文查询（例如按白名单读取绑定 Story 摘要或来源元数据），需新增显式能力声明与脱敏边界。
3. 引入多用户协作或不可信外部 HTML 上传，需重评按用户隔离状态与独立隔离源部署。

## 已同步规格

- [`docs/spec/README.md`](../spec/README.md)
- [`docs/spec/contracts/0001-public-contracts.md`](../spec/contracts/0001-public-contracts.md)
- [`docs/spec/interfaces/0005-web-client.md`](../spec/interfaces/0005-web-client.md)
- [`docs/spec/storage/0001-prisma-repository/part-03-persistence.md`](../spec/storage/0001-prisma-repository/part-03-persistence.md)
