import {
  ERROR_CAUSES,
  ErrorCauseType,
  KNOWLEDGE_MODULES,
  KNOWLEDGE_POINTS,
  KP_MAP,
  PREREQUISITE_EDGES,
} from '../data/shanghaiTaxonomy';
import { clamp, computeRetrievability } from './fsrs';

export interface KpMasteryState {
  kpId: string;
  pLearn: number;       // BKT 掌握概率 P(L) ∈ [0.05, 0.99]
  mistakeCount: number;
  practiceCorrect: number;
  practiceTotal: number;
  stability: number;    // FSRS stability (days)
  lastReviewedAt: number;
}

export interface PrerequisiteRiskAlert {
  rootKpId: string;
  rootKpName: string;
  triggeredByKpId: string;
  triggeredByKpName: string;
  riskScore: number; // 0..1
  reason: string;
}

export interface ModuleDiagnosis {
  moduleId: string;
  moduleName: string;
  shortName: string;
  examWeight: number;
  avgMastery: number;     // 0..1
  weaknessScore: number;  // 0..1
  mistakeCount: number;
  dueCount: number;
}

export interface ScientificProfile {
  overallReadiness: number; // 0..100 综合备考指数
  kpWeaknessMap: Record<string, number>; // kpId -> [0, 1] 综合薄弱度
  kpEffectiveMastery: Record<string, number>; // kpId -> [0, 1] 含衰减有效掌握度
  moduleDiagnoses: ModuleDiagnosis[];
  prerequisiteAlerts: PrerequisiteRiskAlert[];
  causeDistribution: Array<{ cause: ErrorCauseType; label: string; count: number; ratio: number }>;
  dueKpIds: string[];
}

const DEFAULT_TRANSIT = 0.12; // 练习一次自然学会转移概率 P(T)
const DEFAULT_GUESS = 0.16;   // 盲猜/蒙对概率 P(G)

export function createInitialKpState(kpId: string, now = Date.now()): KpMasteryState {
  return {
    kpId,
    pLearn: 0.55,
    mistakeCount: 0,
    practiceCorrect: 0,
    practiceTotal: 0,
    stability: 4,
    lastReviewedAt: now,
  };
}

/**
 * 错因调制 BKT 贝叶斯更新：
 * 概念缺失 P(Slip)=0.04 导致答错时大幅拉低 P(L)；
 * 计算粗心 P(Slip)=0.35 对 P(L) 仅作温和惩罚。
 */
export function updateMasteryBKT(
  priorLearn: number,
  isCorrect: boolean,
  errorCause?: ErrorCauseType,
): number {
  const pL = clamp(priorLearn, 0.05, 0.99);
  const pSlip = errorCause ? ERROR_CAUSES[errorCause].bktSlip : 0.12;
  const pGuess = DEFAULT_GUESS;

  let posterior: number;
  if (isCorrect) {
    const num = pL * (1 - pSlip);
    const den = num + (1 - pL) * pGuess;
    posterior = den > 0 ? num / den : pL;
  } else {
    const num = pL * pSlip;
    const den = num + (1 - pL) * (1 - pGuess);
    posterior = den > 0 ? num / den : pL * 0.7;
  }

  // 学习转移概率仅在答对或复盘后正向迁移，答错时不自动上调
  const next = isCorrect
    ? posterior + (1 - posterior) * DEFAULT_TRANSIT
    : posterior;

  return Number(clamp(next, 0.05, 0.99).toFixed(4));
}

export interface MistakeDiagnosticInput {
  primaryKpId: string;
  secondaryKpIds: string[];
  errorCause: ErrorCauseType;
  mastered: boolean;
  createdAt: number;
  stability?: number;
  lastReviewedAt?: number;
}

export function buildScientificProfile(
  kpStates: Record<string, KpMasteryState>,
  mistakes: MistakeDiagnosticInput[],
  now = Date.now(),
): ScientificProfile {
  const DAY_MS = 24 * 60 * 60 * 1000;
  const kpEffectiveMastery: Record<string, number> = {};
  const kpWeaknessMap: Record<string, number> = {};
  const mistakeCountByKp: Record<string, number> = {};
  const causeCounts: Record<ErrorCauseType, number> = {
    concept_gap: 0,
    method_stuck: 0,
    boundary_omission: 0,
    reading_bias: 0,
    calc_slip: 0,
  };

  for (const m of mistakes) {
    causeCounts[m.errorCause] = (causeCounts[m.errorCause] || 0) + 1;
    mistakeCountByKp[m.primaryKpId] = (mistakeCountByKp[m.primaryKpId] || 0) + 1;
    for (const sec of m.secondaryKpIds) {
      mistakeCountByKp[sec] = (mistakeCountByKp[sec] || 0) + 0.5;
    }
  }

  const dueKpIds: string[] = [];

  for (const kp of KNOWLEDGE_POINTS) {
    const st = kpStates[kp.id];
    const baseMastery = st ? st.pLearn : 0.65;
    const elapsedDays = st ? Math.max(0, (now - st.lastReviewedAt) / DAY_MS) : 0;
    const stability = st ? st.stability : 7;
    const r = st ? computeRetrievability(stability, elapsedDays) : 0.95;

    if (st && st.mistakeCount > 0 && r <= 0.85) {
      dueKpIds.push(kp.id);
    }

    // 有效掌握度 = BKT 掌握概率 × (0.65 + 0.35 * FSRS 记忆提取率)
    const effective = clamp(baseMastery * (0.65 + 0.35 * r), 0.04, 0.99);
    kpEffectiveMastery[kp.id] = Number(effective.toFixed(4));
    kpWeaknessMap[kp.id] = Number((1 - effective).toFixed(4));
  }

  // DAG 前置知识反向风险传播 (α = 0.35)
  const riskAlertsMap = new Map<string, PrerequisiteRiskAlert>();
  for (const edge of PREREQUISITE_EDGES) {
    const targetWeakness = kpWeaknessMap[edge.to] ?? 0.3;
    const targetMistakes = mistakeCountByKp[edge.to] ?? 0;
    if (targetMistakes >= 1 && targetWeakness >= 0.42) {
      const propagated = Number(clamp(targetWeakness * 0.35, 0, 0.45).toFixed(3));
      const prevWeak = kpWeaknessMap[edge.from] ?? 0.3;
      kpWeaknessMap[edge.from] = Number(clamp(prevWeak + propagated * 0.4, 0, 0.98).toFixed(4));

      const rootKp = KP_MAP[edge.from];
      const trigKp = KP_MAP[edge.to];
      if (rootKp && trigKp) {
        const key = `${edge.from}->${edge.to}`;
        const existing = riskAlertsMap.get(key);
        if (!existing || propagated > existing.riskScore) {
          riskAlertsMap.set(key, {
            rootKpId: edge.from,
            rootKpName: rootKp.name,
            triggeredByKpId: edge.to,
            triggeredByKpName: trigKp.name,
            riskScore: propagated,
            reason: edge.reason,
          });
        }
      }
    }
  }

  const prerequisiteAlerts = Array.from(riskAlertsMap.values())
    .sort((a, b) => b.riskScore - a.riskScore)
    .slice(0, 6);

  const moduleDiagnoses: ModuleDiagnosis[] = KNOWLEDGE_MODULES.map((mod) => {
    const modKps = KNOWLEDGE_POINTS.filter((k) => k.moduleId === mod.id);
    const avgMastery =
      modKps.reduce((acc, k) => acc + (kpEffectiveMastery[k.id] ?? 0.65), 0) /
      Math.max(1, modKps.length);
    const weaknessScore =
      modKps.reduce((acc, k) => acc + (kpWeaknessMap[k.id] ?? 0.35), 0) /
      Math.max(1, modKps.length);
    const modMistakes = modKps.reduce((acc, k) => acc + (mistakeCountByKp[k.id] ?? 0), 0);
    const dueCount = modKps.filter((k) => dueKpIds.includes(k.id)).length;

    return {
      moduleId: mod.id,
      moduleName: mod.name,
      shortName: mod.shortName,
      examWeight: mod.examWeight,
      avgMastery: Number(avgMastery.toFixed(3)),
      weaknessScore: Number(weaknessScore.toFixed(3)),
      mistakeCount: Math.round(modMistakes),
      dueCount,
    };
  });

  // 综合备考指数：按上海高考分值权重加权平均
  const totalWeight = moduleDiagnoses.reduce((s, m) => s + m.examWeight, 0);
  const weightedMastery =
    moduleDiagnoses.reduce((s, m) => s + m.avgMastery * m.examWeight, 0) /
    Math.max(1, totalWeight);

  const totalMistakes = Math.max(1, mistakes.length);
  const causeDistribution = (Object.keys(ERROR_CAUSES) as ErrorCauseType[]).map((cause) => ({
    cause,
    label: ERROR_CAUSES[cause].shortLabel,
    count: causeCounts[cause],
    ratio: mistakes.length === 0 ? 0 : Number((causeCounts[cause] / totalMistakes).toFixed(3)),
  }));

  return {
    overallReadiness: Math.round(weightedMastery * 100),
    kpWeaknessMap,
    kpEffectiveMastery,
    moduleDiagnoses,
    prerequisiteAlerts,
    causeDistribution,
    dueKpIds,
  };
}
