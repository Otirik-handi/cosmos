/**
 * 对话（`/chat`、`/chat/:id`）集中文案。
 *
 * 严格遵守 `ui-copy-review-v1` 术语表：不使用内部禁用词。
 */
export const chat = {
    title: "对话",
    description: "围绕信息库中的 Story、原文、话题、工作区与 Entity 进行多轮问答，回答均附带可回溯的来源引用。",

    sidebar: {
        heading: "对话列表",
        newConversation: "新建对话",
        creating: "创建中…",
        emptyTitle: "暂无对话",
        emptyDescription: "点击上方「新建对话」或在右侧直接输入问题开始交流。",
        messageCount: (count: number) => `${count} 条消息`,
        runningBadge: "生成中",
        rename: "重命名",
        delete: "删除",
        unnamed: "新对话",
    },

    dialogs: {
        renameTitle: "重命名对话",
        renameLabel: "对话标题",
        renamePlaceholder: "输入对话标题",
        renameRequired: "请输入对话标题。",
        renameSaving: "保存中…",
        renameConfirm: "保存",
        deleteTitle: "删除对话",
        deleteDescription: (title: string) =>
            `确定删除对话「${title}」吗？该对话的所有消息记录将被永久移除，此操作不可撤销。`,
        deleting: "删除中…",
        deleteConfirm: "确认删除",
        cancel: "取消",
    },

    header: {
        newSessionTitle: "新对话",
        modelLabel: "模型",
        systemDefaultModel: "系统默认模型",
        systemDefaultWithName: (name: string) => `系统默认模型（${name}）`,
        totalTokensLabel: "累计 Token",
        totalCostLabel: "累计费用",
    },

    thread: {
        loading: "正在加载对话…",
        notFound: "未找到该对话，可能已被删除。",
        backToChat: "回到对话首页",
        emptyTitle: "开始一次新的知识对话",
        emptyDescription:
            "你可以围绕已收录的 Story、话题、工作区或 Entity 提问，助手会自动检索相关资料并附带来源链接。",
        userLabel: "你",
        assistantLabel: "知识助手",
        toolTraceSummary: (count: number) => `检索与读取过程（${count} 步）`,
        toolStepResultCount: (count: number) => `${count} 条结果`,
        toolStepDuration: (ms: number) => `${ms} ms`,
        toolStepStatus: {
            running: "执行中",
            succeeded: "已完成",
            failed: "失败",
        },
        citationsHeading: "引用来源",
        citationTypes: {
            story: "Story",
            entry: "原文",
            topic: "话题",
            workspace: "工作区",
            entity: "Entity",
        },
        usageLabel: (tokens: number) => `${tokens} tokens`,
        modelMeta: (provider: string, model: string) => `${provider} / ${model}`,
    },

    turn: {
        queued: "已排队，等待助手响应…",
        running: "助手正在检索并组织回答…",
        cancel: "停止生成",
        cancelling: "正在停止…",
        cancelledNotice: "已停止本次生成。",
        failedPrefix: "生成失败：",
    },

    composer: {
        label: "输入问题",
        placeholder: "输入问题，向知识助手提问…",
        hint: "Enter 发送，Shift+Enter 换行",
        send: "发送",
        sending: "发送中…",
    },

    tools: {
        search_stories: "检索 Story",
        get_story_detail: "读取 Story 详情",
        read_entry_content: "读取原文内容",
        list_topics: "查看话题列表",
        get_topic_detail: "读取话题详情",
        list_workspaces: "查看工作区列表",
        get_workspace_detail: "读取工作区详情",
        list_entities: "查看 Entity 列表",
        get_entity_detail: "读取 Entity 详情",
        list_saved_views: "查看已保存视图",
    },

    errors: {
        timeout: "本次回答生成超出允许时限，请稍后重试。",
        authentication_required: "模型服务需要有效凭证，请检查模型服务商凭证后重试。",
        rate_limited: "模型服务暂时繁忙，请稍后重试。",
        budget_exhausted: "本次请求超出模型可处理的预算上限，请缩短对话或切换模型后重试。",
        invalid_configuration: "模型配置无效，请检查模型设置后重试。",
        dependency_unavailable: "模型服务暂时不可用，请稍后重试或切换模型。",
        malformed_payload: "模型返回的结果无法解析，请重试或切换模型。",
        generation_failed: "回答生成失败，请稍后重试。",
        loadListFailed: "读取对话列表失败，请刷新重试。",
        loadDetailFailed: "读取对话内容失败，请重试。",
        createFailed: "创建对话失败，请稍后重试。",
        updateFailed: "更新对话失败，请稍后重试。",
        conflict: "对话内容已被更新，已为你刷新最新状态，请重试。",
        deleteFailed: "删除对话失败，请稍后重试。",
        sendFailed: "发送消息失败，请稍后重试。",
        turnActiveConflict: "当前对话仍有回答正在生成，请等待完成或停止后再发送。",
        cancelFailed: "停止生成失败，请稍后重试。",
        retry: "重试",
    },
} as const;
