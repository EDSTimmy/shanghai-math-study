import { KP_MAP, MODULE_MAP } from '../data/shanghaiTaxonomy';
import type { MistakeDiagram } from '../db/repository';
import { ScientificProfile } from './bktDag';

export interface QuestionBankItem {
  id: string;
  paperId: string;
  paperTitle?: string;
  qNum: string;
  qType: 'fill_blank' | 'single_choice' | 'solution';
  stemLatex: string;
  options: string[];
  primaryKpId: string;
  secondaryKpIds: string[];
  thoughtTags: string[];
  difficulty: number; // 1-5
  figures: Array<{ page: number; dataUrl?: string; caption?: string }>;
  diagram?: MistakeDiagram;
  referenceAnswer?: string;
  practicedCount?: number;
}

export type PaperSlotRole = 'warmup_fsrs' | 'zpd_core' | 'interleave_transfer' | 'shanghai_challenge';

export interface SelectedPaperItem {
  order: number;
  role: PaperSlotRole;
  roleLabel: string;
  question: QuestionBankItem;
  expectedPassProb: number;
  fisherInfo: number;
  selectionReason: string;
  isAiVariant: boolean;
  verifiedStatus?: 'verified' | 'pending' | 'unverified';
  variantSolutionMd?: string;
}

export interface ScientificPaperReport {
  totalQuestions: number;
  expectedScoreRate: number;      // 预期得分率 0..1
  interleavingIndex: number;      // 交错切换率 0..1 (相邻题不同模块比例)
  coveredWeakKpNames: string[];
  coveredPrerequisiteCount: number;
  breakdown: Record<PaperSlotRole, number>;
  summaryText: string;
}

export interface PaperBuildConfig {
  totalCount: number;            // 推荐 8, 12, 16, 21
  includeChallenge: boolean;     // 是否包含 10% 上海压轴拉练
  focusModuleIds?: string[];     // 可选限定模块
  preferUnpracticed: boolean;
}

/**
 * IRT 2PL 模型：根据考生能力 θ ∈ [-2, 2] 与题目难度 (1-5 -> b ∈ [-1.6, 1.6]) 计算预期答对率与费雪信息量
 */
export function computeIrt2PL(theta: number, difficulty: number, discrimination = 1.25): {
  prob: number;
  fisherInfo: number;
} {
  const b = (difficulty - 3) * 0.8;
  const prob = 1 / (1 + Math.exp(-discrimination * (theta - b)));
  const fisherInfo = discrimination * discrimination * prob * (1 - prob);
  return {
    prob: Number(prob.toFixed(3)),
    fisherInfo: Number(fisherInfo.toFixed(3)),
  };
}

function masteryToTheta(mastery: number): number {
  const clamped = Math.min(0.95, Math.max(0.08, mastery));
  return Math.log(clamped / (1 - clamped)) * 0.85;
}

function interleaveOrder(items: SelectedPaperItem[]): SelectedPaperItem[] {
  if (items.length <= 2) return items;
  // 按题型与难度先分三区：热身 -> 中坚交错 -> 压轴
  const warmups = items.filter((i) => i.role === 'warmup_fsrs');
  const challenges = items.filter((i) => i.role === 'shanghai_challenge');
  const pool = items.filter((i) => i.role === 'zpd_core' || i.role === 'interleave_transfer');

  const orderedMiddle: SelectedPaperItem[] = [];
  let prevModule = warmups.length ? KP_MAP[warmups[warmups.length - 1].question.primaryKpId]?.moduleId : '';

  while (pool.length > 0) {
    let pickIdx = pool.findIndex(
      (cand) => KP_MAP[cand.question.primaryKpId]?.moduleId !== prevModule,
    );
    if (pickIdx === -1) pickIdx = 0;
    const [chosen] = pool.splice(pickIdx, 1);
    orderedMiddle.push(chosen);
    prevModule = KP_MAP[chosen.question.primaryKpId]?.moduleId || '';
  }

  return [...warmups, ...orderedMiddle, ...challenges].map((item, idx) => ({
    ...item,
    order: idx + 1,
  }));
}

export function buildScientificPracticePaper(
  questionBank: QuestionBankItem[],
  profile: ScientificProfile,
  config: PaperBuildConfig,
): { items: SelectedPaperItem[]; report: ScientificPaperReport } {
  const filteredPool = questionBank.filter((q) => {
    if (!config.focusModuleIds || config.focusModuleIds.length === 0) return true;
    const modId = KP_MAP[q.primaryKpId]?.moduleId;
    return modId ? config.focusModuleIds.includes(modId) : false;
  });

  if (filteredPool.length === 0) {
    return {
      items: [],
      report: {
        totalQuestions: 0,
        expectedScoreRate: 0,
        interleavingIndex: 0,
        coveredWeakKpNames: [],
        coveredPrerequisiteCount: 0,
        breakdown: {
          warmup_fsrs: 0,
          zpd_core: 0,
          interleave_transfer: 0,
          shanghai_challenge: 0,
        },
        summaryText: '当前筛选范围题库为空，请先在「试卷题库」导入或切分题目。',
      },
    };
  }

  const targetTotal = Math.min(config.totalCount, filteredPool.length);
  const challengeCount = config.includeChallenge ? Math.max(1, Math.round(targetTotal * 0.1)) : 0;
  const warmupCount = Math.max(1, Math.round(targetTotal * 0.2));
  const transferCount = Math.max(0, Math.round(targetTotal * 0.2));
  const zpdCount = Math.max(1, targetTotal - challengeCount - warmupCount - transferCount);

  const usedIds = new Set<string>();
  const selected: SelectedPaperItem[] = [];
  const prereqRootIds = new Set(profile.prerequisiteAlerts.map((a) => a.rootKpId));
  const dueSet = new Set(profile.dueKpIds);

  const pickBest = (
    role: PaperSlotRole,
    roleLabel: string,
    scorer: (q: QuestionBankItem) => { score: number; reason: string; prob: number; info: number },
  ): SelectedPaperItem | null => {
    let bestQ: QuestionBankItem | null = null;
    let bestMeta = { score: -Infinity, reason: '', prob: 0.7, info: 0.2 };

    for (const q of filteredPool) {
      if (usedIds.has(q.id)) continue;
      const res = scorer(q);
      const noveltyBonus = config.preferUnpracticed && (q.practicedCount ?? 0) === 0 ? 0.25 : 0;
      const totalScore = res.score + noveltyBonus;
      if (totalScore > bestMeta.score) {
        bestMeta = { ...res, score: totalScore };
        bestQ = q;
      }
    }

    if (!bestQ) return null;
    usedIds.add(bestQ.id);
    return {
      order: selected.length + 1,
      role,
      roleLabel,
      question: bestQ,
      expectedPassProb: bestMeta.prob,
      fisherInfo: bestMeta.info,
      selectionReason: bestMeta.reason,
      isAiVariant: false,
    };
  };

  // 1. 热身与 FSRS 抗遗忘 + 前置漏洞排查 (20%)
  for (let i = 0; i < warmupCount && selected.length < targetTotal; i++) {
    const picked = pickBest('warmup_fsrs', '抗遗忘与前置巩固', (q) => {
      const m = profile.kpEffectiveMastery[q.primaryKpId] ?? 0.65;
      const theta = masteryToTheta(m);
      const { prob, fisherInfo } = computeIrt2PL(theta, q.difficulty);
      const isDue = dueSet.has(q.primaryKpId) ? 0.7 : 0;
      const isPrereq = prereqRootIds.has(q.primaryKpId) ? 0.55 : 0;
      const comfortScore = 1 - Math.abs(prob - 0.82);
      const kpName = KP_MAP[q.primaryKpId]?.name ?? q.primaryKpId;
      const reason = isDue
        ? `FSRS 临界抗遗忘巩固 (${kpName})`
        : isPrereq
          ? `DAG 前置漏洞排查 (${kpName})`
          : `热身唤醒 (${kpName})`;
      return { score: comfortScore + isDue + isPrereq, reason, prob, info: fisherInfo };
    });
    if (picked) selected.push(picked);
  }

  // 2. ZPD 最近发展区核心薄弱攻坚 (50%)
  for (let i = 0; i < zpdCount && selected.length < targetTotal; i++) {
    const picked = pickBest('zpd_core', 'ZPD 薄弱攻坚', (q) => {
      const weakness = profile.kpWeaknessMap[q.primaryKpId] ?? 0.35;
      const m = profile.kpEffectiveMastery[q.primaryKpId] ?? 0.65;
      const theta = masteryToTheta(m);
      const { prob, fisherInfo } = computeIrt2PL(theta, q.difficulty);
      // 最优 ZPD 区间 P(θ) ∈ [0.55, 0.75]
      const zpdMatch = 1 - Math.abs(prob - 0.65) * 1.4;
      const kpName = KP_MAP[q.primaryKpId]?.name ?? q.primaryKpId;
      return {
        score: weakness * 1.6 + fisherInfo * 1.1 + zpdMatch * 0.6,
        reason: `针对薄弱点「${kpName}」精准提分 (预期答对率 ${Math.round(prob * 100)}%)`,
        prob,
        info: fisherInfo,
      };
    });
    if (picked) selected.push(picked);
  }

  // 3. 交错迁移练习 (20%)
  for (let i = 0; i < transferCount && selected.length < targetTotal; i++) {
    const picked = pickBest('interleave_transfer', '交错迁移训练', (q) => {
      const weakness = profile.kpWeaknessMap[q.primaryKpId] ?? 0.35;
      const m = profile.kpEffectiveMastery[q.primaryKpId] ?? 0.65;
      const { prob, fisherInfo } = computeIrt2PL(masteryToTheta(m), q.difficulty);
      const modId = KP_MAP[q.primaryKpId]?.moduleId;
      const alreadyModCount = selected.filter(
        (s) => KP_MAP[s.question.primaryKpId]?.moduleId === modId,
      ).length;
      const diversityBonus = alreadyModCount === 0 ? 0.6 : -alreadyModCount * 0.2;
      const modName = modId ? MODULE_MAP[modId]?.shortName : '综合';
      return {
        score: weakness + diversityBonus + fisherInfo * 0.5,
        reason: `跨模块交错迁移 · ${modName}`,
        prob,
        info: fisherInfo,
      };
    });
    if (picked) selected.push(picked);
  }

  // 4. 上海特色压轴拉练 (10%)
  for (let i = 0; i < challengeCount && selected.length < targetTotal; i++) {
    const picked = pickBest('shanghai_challenge', '上海压轴拉练', (q) => {
      const m = profile.kpEffectiveMastery[q.primaryKpId] ?? 0.65;
      const { prob, fisherInfo } = computeIrt2PL(masteryToTheta(m), q.difficulty);
      const diffScore = q.difficulty >= 4 ? 1.2 : q.difficulty * 0.2;
      const shFeatureBonus = KP_MAP[q.primaryKpId]?.shanghaiFeature ? 0.35 : 0;
      const solBonus = q.qType === 'solution' ? 0.3 : 0;
      return {
        score: diffScore + shFeatureBonus + solBonus,
        reason: `压轴思维拔高 (难度 ${q.difficulty}/5)`,
        prob,
        info: fisherInfo,
      };
    });
    if (picked) selected.push(picked);
  }

  const ordered = interleaveOrder(selected);

  // 计算交错指数
  let transitions = 0;
  for (let i = 1; i < ordered.length; i++) {
    const m1 = KP_MAP[ordered[i - 1].question.primaryKpId]?.moduleId;
    const m2 = KP_MAP[ordered[i].question.primaryKpId]?.moduleId;
    if (m1 && m2 && m1 !== m2) transitions += 1;
  }
  const interleavingIndex =
    ordered.length <= 1 ? 1 : Number((transitions / (ordered.length - 1)).toFixed(2));

  const expectedScoreRate =
    ordered.length === 0
      ? 0
      : Number(
          (ordered.reduce((s, it) => s + it.expectedPassProb, 0) / ordered.length).toFixed(3),
        );

  const weakNames = Array.from(
    new Set(
      ordered
        .filter((it) => (profile.kpWeaknessMap[it.question.primaryKpId] ?? 0) >= 0.35)
        .map((it) => KP_MAP[it.question.primaryKpId]?.name ?? it.question.primaryKpId),
    ),
  ).slice(0, 5);

  const coveredPrereq = ordered.filter((it) => prereqRootIds.has(it.question.primaryKpId)).length;

  const breakdown: Record<PaperSlotRole, number> = {
    warmup_fsrs: ordered.filter((i) => i.role === 'warmup_fsrs').length,
    zpd_core: ordered.filter((i) => i.role === 'zpd_core').length,
    interleave_transfer: ordered.filter((i) => i.role === 'interleave_transfer').length,
    shanghai_challenge: ordered.filter((i) => i.role === 'shanghai_challenge').length,
  };

  return {
    items: ordered,
    report: {
      totalQuestions: ordered.length,
      expectedScoreRate,
      interleavingIndex,
      coveredWeakKpNames: weakNames,
      coveredPrerequisiteCount: coveredPrereq,
      breakdown,
      summaryText: `共编排 ${ordered.length} 题，IRT 预估得分率 ${Math.round(expectedScoreRate * 100)}%（处于最佳最近发展区挑战区间），交错穿插指数 ${Math.round(interleavingIndex * 100)}%。`,
    },
  };
}
