import {
  ERROR_CAUSES,
  KNOWLEDGE_MODULES,
  KP_MAP,
} from '../data/shanghaiTaxonomy';
import { MistakeRecord } from '../db/repository';
import { KpMasteryState } from '../engine/bktDag';
import { computeFsrsPriorityScore } from '../engine/fsrs';

export type MistakeStatusFilter = 'all' | 'due' | 'mastered';

export interface MistakeGroupingFilter {
  moduleId?: string;
  status?: MistakeStatusFilter;
  query?: string;
}

export interface KpMistakeGroup {
  kpId: string;
  kpName: string;
  moduleId: string;
  moduleName: string;
  moduleShortName: string;
  primaryMistakes: MistakeRecord[];
  relatedMistakes: MistakeRecord[];
  totalCount: number;
  dueCount: number;
  masteredCount: number;
  masteryPct: number;
  latestAt: number;
}

export interface ModuleMistakeSection {
  moduleId: string;
  moduleName: string;
  moduleShortName: string;
  totalMistakes: number;
  dueMistakes: number;
  groups: KpMistakeGroup[];
}

/**
 * 将含 LaTeX 的题干清洗为适合窄列表紧凑展示的单行摘要。
 */
export function extractStemPreview(stemLatex: string, maxLen = 48): string {
  if (!stemLatex) return '（未填写题干）';
  let s = stemLatex
    .replace(/\r?\n+/g, ' ')
    .replace(/\\\[|\\\]|\$\$/g, ' ')
    .replace(/\$/g, '')
    .replace(/\\frac\{([^{}]+)\}\{([^{}]+)\}/g, '($1)/($2)')
    .replace(/\\sqrt\{([^{}]+)\}/g, '√($1)')
    .replace(/\\left|\\right/g, '')
    .replace(/\\perp/g, '⊥')
    .replace(/\\parallel/g, '∥')
    .replace(/\\le/g, '≤')
    .replace(/\\ge/g, '≥')
    .replace(/\\ne/g, '≠')
    .replace(/\\in/g, '∈')
    .replace(/\\cap/g, '∩')
    .replace(/\\cup/g, '∪')
    .replace(/\\infty/g, '∞')
    .replace(/\\pi/g, 'π')
    .replace(/\\times/g, '×')
    .replace(/\\cdot/g, '·')
    .replace(/\\text\{([^{}]+)\}/g, '$1')
    .replace(/\\[a-zA-Z]+/g, '')
    .replace(/[{}]/g, '')
    .replace(/\s+/g, ' ')
    .trim();

  if (!s) return '（数学公式题干）';
  return s.length > maxLen ? `${s.slice(0, maxLen).trimEnd()}…` : s;
}

export function isMistakeDue(m: MistakeRecord, now = Date.now()): boolean {
  if (m.mastered) return false;
  const info = computeFsrsPriorityScore(m.fsrs, now);
  return m.fsrs.nextReviewAt <= now || info.inCriticalWindow;
}

/**
 * 将错题按「14 大模块 → 64 二级考点」结构分组统计，便于一级分类展示、二级菜单紧凑入口浏览。
 */
export function groupMistakesByKnowledgePoint(
  mistakes: MistakeRecord[],
  kpStates: Record<string, KpMasteryState>,
  filters: MistakeGroupingFilter = {},
  now = Date.now(),
): {
  sections: ModuleMistakeSection[];
  moduleCounts: Record<string, number>;
  allGroupsByKpId: Record<string, KpMistakeGroup>;
} {
  const { moduleId = 'ALL', status = 'all', query = '' } = filters;
  const kw = query.trim().toLowerCase();

  // 先统计全量各模块错题数（供顶部模块胶囊徽标使用）
  const moduleCounts: Record<string, number> = {};
  for (const m of mistakes) {
    const modId = KP_MAP[m.primaryKpId]?.moduleId ?? 'OTHER';
    moduleCounts[modId] = (moduleCounts[modId] ?? 0) + 1;
  }

  const matched = mistakes.filter((m) => {
    const kp = KP_MAP[m.primaryKpId];
    if (moduleId !== 'ALL' && kp?.moduleId !== moduleId) return false;

    const due = isMistakeDue(m, now);
    if (status === 'due' && !due) return false;
    if (status === 'mastered' && !m.mastered) return false;

    if (kw) {
      const causeLabel = ERROR_CAUSES[m.errorCause]?.label ?? '';
      const hit =
        m.stemLatex.toLowerCase().includes(kw) ||
        m.primaryKpId.toLowerCase().includes(kw) ||
        (kp?.name.toLowerCase().includes(kw) ?? false) ||
        causeLabel.toLowerCase().includes(kw) ||
        (m.title || '').toLowerCase().includes(kw);
      if (!hit) return false;
    }
    return true;
  });

  const groupMap = new Map<string, KpMistakeGroup>();

  const ensureGroup = (kpId: string): KpMistakeGroup => {
    const existing = groupMap.get(kpId);
    if (existing) return existing;
    const kp = KP_MAP[kpId];
    const mod = KNOWLEDGE_MODULES.find((x) => x.id === kp?.moduleId);
    const pLearn = kpStates[kpId]?.pLearn ?? 0.55;
    const grp: KpMistakeGroup = {
      kpId,
      kpName: kp?.name ?? `${kpId} 其他考点`,
      moduleId: mod?.id ?? 'OTHER',
      moduleName: mod?.name ?? '其他综合考点',
      moduleShortName: mod?.shortName ?? '其他',
      primaryMistakes: [],
      relatedMistakes: [],
      totalCount: 0,
      dueCount: 0,
      masteredCount: 0,
      masteryPct: Math.round(pLearn * 100),
      latestAt: 0,
    };
    groupMap.set(kpId, grp);
    return grp;
  };

  for (const m of matched) {
    const g = ensureGroup(m.primaryKpId);
    g.primaryMistakes.push(m);
    g.totalCount += 1;
    if (isMistakeDue(m, now)) g.dueCount += 1;
    if (m.mastered) g.masteredCount += 1;
    if (m.createdAt > g.latestAt) g.latestAt = m.createdAt;
  }

  // 把 secondaryKpIds 挂到已存在的考点分组下作为“综合题关联考察”
  for (const m of matched) {
    for (const secId of m.secondaryKpIds ?? []) {
      if (secId === m.primaryKpId) continue;
      const g = groupMap.get(secId);
      if (g && !g.relatedMistakes.some((x) => x.id === m.id)) {
        g.relatedMistakes.push(m);
      }
    }
  }

  const allGroupsByKpId: Record<string, KpMistakeGroup> = {};
  const sectionMap = new Map<string, ModuleMistakeSection>();

  for (const g of groupMap.values()) {
    g.primaryMistakes.sort((a, b) => {
      const aDue = isMistakeDue(a, now) ? 1 : 0;
      const bDue = isMistakeDue(b, now) ? 1 : 0;
      if (aDue !== bDue) return bDue - aDue;
      return b.createdAt - a.createdAt;
    });
    allGroupsByKpId[g.kpId] = g;

    let sec = sectionMap.get(g.moduleId);
    if (!sec) {
      sec = {
        moduleId: g.moduleId,
        moduleName: g.moduleName,
        moduleShortName: g.moduleShortName,
        totalMistakes: 0,
        dueMistakes: 0,
        groups: [],
      };
      sectionMap.set(g.moduleId, sec);
    }
    sec.groups.push(g);
    sec.totalMistakes += g.totalCount;
    sec.dueMistakes += g.dueCount;
  }

  const sections = Array.from(sectionMap.values()).map((sec) => {
    sec.groups.sort((a, b) => {
      if (a.dueCount !== b.dueCount) return b.dueCount - a.dueCount;
      if (a.totalCount !== b.totalCount) return b.totalCount - a.totalCount;
      return b.latestAt - a.latestAt;
    });
    return sec;
  });

  sections.sort((a, b) => {
    if (a.dueMistakes !== b.dueMistakes) return b.dueMistakes - a.dueMistakes;
    if (a.totalMistakes !== b.totalMistakes) return b.totalMistakes - a.totalMistakes;
    return a.moduleId.localeCompare(b.moduleId);
  });

  return { sections, moduleCounts, allGroupsByKpId };
}
