/**
 * 归一化实体名或别名，仅用于同类型重复候选聚组（不修改实体展示名称）：
 * NFKC 归一化、去首尾空白、转小写、剥除常见标点与连字符并折叠连续空白。
 */
export function normalizeEntityName(name: string): string {
    return name
        .normalize("NFKC")
        .trim()
        .toLowerCase()
        .replace(/[\p{P}\u2010-\u2015\u2212-]+/gu, "")
        .replace(/\s+/gu, " ")
        .trim();
}
