/**
 * Entity 合并与重复候选发现文案（ORG-003）。
 *
 * 供 `features/entities/` 直接引用；`messages.ts` 的顶层分册清单由测试冻结，
 * 因此本文件作为独立分册存在，全部界面中文均集中于此。
 */
export const entityMergeCopy = {
    dedup: {
        sectionTitle: "疑似重复 Entity",
        sectionCount: (count: number) => `${count} 组`,
        sectionHint: "同类型下名称或别名相近的 Entity。请选择保留为主的一方，再合并其余条目；原名称会自动保留为别名。",
        reasonNormalizedName: "同名归一化",
        reasonAliasOverlap: "别名重叠",
        keepAsCanonical: "保留为主",
        canonicalBadge: "主实体",
        mergeGroupAction: "合并此组",
        mergingGroup: "正在合并…",
        groupMergedNotice: (canonicalName: string, count: number) =>
            `已将 ${count} 个重复 Entity 合并入「${canonicalName}」。`,
    },
    detailMerge: {
        sectionTitle: "合并 Entity",
        sectionDescription: "把重复或更细粒度的 Entity 合并在一起。关联内容、关系与名称别名都会并入主实体，旧链接会自动跳转。",
        searchLabel: "搜索要合并的 Entity",
        searchPlaceholder: "按名称筛选 Entity…",
        targetLabel: "选择目标 Entity",
        targetPlaceholder: "请选择另一个 Entity",
        noCandidates: "当前没有可合并的其它 Entity。",
        noSearchMatches: "没有匹配的 Entity。",
        directionLabel: "合并方向",
        directionIntoCurrent: "将其它 Entity 并入当前实体（保留当前实体为主）",
        directionCurrentIntoTarget: "将当前实体并入所选 Entity（保留目标为主）",
        crossTypeWarning: (canonicalTypeLabel: string, obsoleteTypeLabel: string) =>
            `跨类型合并提示：所选两个 Entity 类型不同（${obsoleteTypeLabel} → ${canonicalTypeLabel}），合并后将保留主实体的类型「${canonicalTypeLabel}」。`,
        submitAction: "执行合并",
        submittingAction: "正在合并…",
        mergedIntoCurrentNotice: (obsoleteName: string, canonicalName: string) =>
            `已将「${obsoleteName}」合并入「${canonicalName}」。`,
        mergedIntoTargetNotice: (obsoleteName: string, canonicalName: string) =>
            `已将「${obsoleteName}」合并入「${canonicalName}」，正在打开主实体页面。`,
    },
} as const;
