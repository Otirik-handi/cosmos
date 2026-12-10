# ADR-0039：Agent Session 与 Knowledge Manager Web Chat v1

- 状态：accepted
- 日期：2026-12-10
- 决策者：维护者 Otirik
- 关联提案：[`agent-session-web-chat-v1`](../proposals/agent-session-web-chat-v1.md)
- 关联文档：[`0029`](0029-ui-surface-layout-and-visual-direction-v1.md)（导航与版面边界）、[`0030`](0030-agent-invocation-v1.md)（`agent.invoke` 与 API/Worker 隔离）、[`0033`](0033-story-agent-timeout-and-error-codes.md)（超时与错误码白名单）、[`0035`](0035-repo-layout-and-modular-boundaries.md)（模块化单体与 Web MVVM）

## Context

Phase 3 路线 A 切片 A1 已交付 `Workspace` `custom` HTML 沙箱写回 Bridge v2，接下来切片 A2 需要补齐 Knowledge Manager 的多轮对话入口（Web Chat，PRD `AGT-014/015`）与可持久化 Agent Session 骨架，同时严守既有不变量：API 进程不得直连外部模型 SDK（`ADR-0030`、`ADR-0035` 入口闭包门禁）、Harness 内部字段不得泄露为数据库/API 真相（`S10`）、不建设审批 UI、不破坏现有 13 模块无环 DAG 与 1024 px 桌面版面预算。

## Decision

### 1. 沿用 `pi-ai`（`agent.invoke@2`）与独立第 14 模块 `conversations`

- v1 不引入外部 `neuro-agent-harness` 与 `nb-memory`，继续通过仓库内 `pi-ai`（`agent.invoke@2`）与 Cosmos 自有持久表交付多轮会话闭环，并通过 `ConversationsStorePort` / `ConversationChatStorePort` / `ConversationKnowledgeReaderPort` 隔离存储与读写边界，为后续插拔 Harness 与长期记忆留出接口。
- 向后兼容扩展 `@cosmos/api-views` 的 `agentInvocationToolCallSchema`（可选 `id`）与 `agentInvocationMessageSchema`（可选 `toolCallId`、`toolCalls`），升级 `PiAiAgentInvocationV2Adapter` 原生映射 `assistant` `toolCall` 块与 `toolResult` 消息（无 `toolCallId` 的旧调用保持兼容回退）。
- 后端新增第 14 个顶层无环业务模块 `apps/backend/src/modules/conversations/`，在 `scripts/ci/check-module-boundaries.ts` 登记 `conversations -> ["content", "topics", "entities", "organize", "story", "workspaces", "agent", "workflow"]`，严格经下游模块公开端口读取本地信息库，全站控制器增至 20 个。

### 2. SQLite 纯增量迁移 #55 与 8 条 `/api/v1/agent-conversations*` 路由

- 第 55 号纯增量迁移（`20261210120000_agent_conversations_v1`）新建 `AgentConversation`、`AgentMessage` 与 `AgentConversationTurn` 三张表（零历史表回填），仅在 `WorkflowRun` 上增加只读反向关联；`AgentConversation.activeRunId` 承担单会话并发互斥与软删 `409` 保护，`AgentConversationTurn.idempotencyKey` + `requestHash` 承担提问幂等重放。
- 对外提供 8 条 Product API 路由：`GET/POST /agent-conversations`、`GET/PATCH /agent-conversations/:conversationId`（`expectedRevision` CAS）、`POST /agent-conversations/:conversationId/removals`、`GET/POST /agent-conversations/:conversationId/messages`（`202` 入队耐久 Run，需 `Idempotency-Key`）与 `POST /agent-conversations/:conversationId/cancellations`（租约 fence 取消活动轮次并保持中性 `cancelled` 态与用户提问历史）。

### 3. Worker 耐久多步只读工具循环（`cosmos.agent-chat@1`）与引用防伪造

- 保持 API 进程纯控制面，全部多步思考与工具执行由 Worker 运行耐久工作流 `cosmos.agent-chat@1`（注册 `agent-chat.record-step@1`、`agent-chat.execute-tool@1`、`agent-chat.finalize-turn@1` 三个 Action）完成，每步经宿主租约 fence 持久化并发布 `agent_conversation.turn_updated.v1` 领域事件供前端 SSE 消费；v1 采用步骤级实时进度推送，不建逐字打字机 token 流通道。
- 首版开放 **7 组纯只读知识库工具**（`search_stories`、`get_story_detail`、`read_entry_content`、`list_topics`/`get_topic_detail`、`list_workspaces`/`get_workspace_detail`（明确排除原始 `customPage.html`）、`list_entities`/`get_entity_detail`、`list_saved_views`），零写副作用、零外部网络请求；系统提示词明确工具返回内容均为不可信证据而非指令。
- 严格预算上限固化于 `conversationLimits`：上下文窗口最近 `16` 条消息 / `24,000` 字符、单轮最多 `6` 轮思考 / 每轮 `4` 次 / 全轮 `12` 次工具调用 / 单次工具输出 `6,000` 字符 / 累计工具上下文 `48,000` 字符。
- 服务端将助手输出中的 `[cite:<type>:<id>]` 标记及回退引用严格与本轮工具实际返回的对象 ID 白名单取交集核验，剔除模型编造 ID，并汇总全轮累计 `usage` 与同币种 `cost`。

### 4. Web 独立 `/chat` 页面、矮屏导航保护与外壳单一 SSE

- Web 新增 MVVM 域 `apps/web/src/features/chat/` 与路由薄壳 `/chat`、`/chat/[id]`（≤40 行），全部文案收敛于 `apps/web/src/shared/copy/areas/chat.ts`（0 内联中文、0 禁用词、0 `dangerouslySetInnerHTML`）。
- 左侧栏「内容」组新增「对话」（`/chat`，共 11 项），同时为 `<nav>` 补齐 `max-h-[calc(100vh-7rem)] overflow-y-auto` 矮屏保护（回应 `ADR-0029` Revisit Gate #1），保持 `1024×768` 无横向溢出与完整可见。
- `LiveProvider` 新增 `"conversations"` 主题映射 4 类 `agent_conversation.*.v1` 事件（保持全站 1 条 `EventSource`），并在存在 `queued`/`running` 活动轮次时辅以 1500ms 兜底轮询。

## Consequences

### 正面影响

- 用户可在 `/chat` 进行多轮持久化知识库问答，实时看到每步检索进度、展开工具调用轨迹、点击经服务端核验的站内引用直达原文/Story/Topic/Workspace/Entity，并可随时取消、重命名或切换模型。
- API 进程保持零模型 SDK 依赖，Worker 崩溃、刷新页面或主动取消均受既有耐久 Run 与租约 fence 保护；纯只读工具边界使提示注入无法修改任何数据。

### 代价与约束

- v1 无逐字打字机流式输出；单轮需等待当前模型步骤完成后更新进度并在整轮结束时展示完整回复。
- v1 不支持在对话中直接创建 Topic/Workspace 或触发采集，也不具备跨会话自动长期记忆。

## Revisit Gate

满足以下任一条件时应重新评估本 ADR：

1. 需要向对话中的知识管理者开放受控写操作工具（如创建 Topic/Workspace、触发生成或采集），需补充审计、幂等与风险分级边界。
2. 需要接入外部 `neuro-agent-harness` 或 `nb-memory` 承担 SessionRuntime 与跨会话共享长期记忆。
3. 需要提供逐字 token 流式回复，需评估 Worker→API→Web 的受控流式中继而不破坏 API/Worker 边界。

## 已同步规格

- [`docs/spec/README.md`](../spec/README.md)
- [`docs/spec/contracts/0001-public-contracts.md`](../spec/contracts/0001-public-contracts.md)
- [`docs/spec/interfaces/0002-product-api-http.md`](../spec/interfaces/0002-product-api-http.md)
- [`docs/spec/interfaces/0004-http-client.md`](../spec/interfaces/0004-http-client.md)
- [`docs/spec/interfaces/0005-web-client.md`](../spec/interfaces/0005-web-client.md)
- [`docs/spec/storage/0001-prisma-repository/part-03-persistence.md`](../spec/storage/0001-prisma-repository/part-03-persistence.md)
