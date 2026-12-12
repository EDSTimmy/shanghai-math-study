export type FsrsRating = 1 | 2 | 3 | 4; // 1=Again(重来), 2=Hard(困难), 3=Good(记得), 4=Easy(秒杀)

export interface FsrsCardState {
  difficulty: number;   // D ∈ [1, 10]
  stability: number;    // S (days)
  reps: number;
  lapses: number;
  lastReviewAt: number; // epoch ms
  nextReviewAt: number; // epoch ms
}

const DAY_MS = 24 * 60 * 60 * 1000;

export function clamp(val: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, val));
}

export function computeRetrievability(stability: number, elapsedDays: number): number {
  if (stability <= 0) return 0;
  if (elapsedDays <= 0) return 1;
  return Math.pow(1 + elapsedDays / (9 * stability), -1);
}

export function initFsrsCard(initialDifficulty = 5, now = Date.now()): FsrsCardState {
  const stability = clamp(2.6 - (initialDifficulty - 5) * 0.25, 0.8, 5);
  return {
    difficulty: clamp(initialDifficulty, 1, 10),
    stability,
    reps: 1,
    lapses: 0,
    lastReviewAt: now,
    nextReviewAt: now + Math.round(stability * DAY_MS),
  };
}

export function reviewFsrsCard(
  prev: FsrsCardState,
  rating: FsrsRating,
  now = Date.now(),
): FsrsCardState {
  const elapsedDays = Math.max(0, (now - prev.lastReviewAt) / DAY_MS);
  const r = computeRetrievability(prev.stability, elapsedDays);

  // FSRS-4.5 inspired concise update
  const difficultyDelta = (3 - rating) * 0.72;
  const nextDifficulty = clamp(
    prev.difficulty * 0.85 + (prev.difficulty + difficultyDelta) * 0.15 + difficultyDelta * 0.4,
    1,
    10,
  );

  let nextStability = prev.stability;
  let nextLapses = prev.lapses;

  if (rating === 1) {
    nextLapses += 1;
    nextStability = clamp(prev.stability * 0.42, 0.4, 3);
  } else {
    const hardPenalty = rating === 2 ? 0.75 : 1;
    const easyBonus = rating === 4 ? 1.35 : 1;
    const recallGain =
      Math.exp(1.1) *
      (11 - nextDifficulty) *
      Math.pow(Math.max(prev.stability, 0.5), -0.18) *
      (Math.exp((1 - r) * 1.45) - 1);
    nextStability = clamp(
      prev.stability * (1 + recallGain * hardPenalty * easyBonus),
      0.6,
      365,
    );
  }

  // Target retention 0.88 -> interval ≈ stability * (9 * (1/0.88 - 1)) ≈ 1.227 * stability
  const nextIntervalDays =
    rating === 1 ? Math.max(0.5, nextStability) : Math.max(1, Math.round(nextStability * 1.23));

  return {
    difficulty: Number(nextDifficulty.toFixed(2)),
    stability: Number(nextStability.toFixed(2)),
    reps: prev.reps + 1,
    lapses: nextLapses,
    lastReviewAt: now,
    nextReviewAt: now + Math.round(nextIntervalDays * DAY_MS),
  };
}

/**
 * 处于遗忘临界区 (0.70 <= R <= 0.88) 时触发提取练习收益最高，返回 [0, 1] 优先调度分。
 */
export function computeFsrsPriorityScore(card: FsrsCardState, now = Date.now()): {
  retrievability: number;
  priority: number;
  inCriticalWindow: boolean;
} {
  const elapsedDays = Math.max(0, (now - card.lastReviewAt) / DAY_MS);
  const r = computeRetrievability(card.stability, elapsedDays);
  const inCriticalWindow = r >= 0.68 && r <= 0.88;

  let priority = 0;
  if (r < 0.68) {
    priority = 0.88 + (0.68 - r) * 0.12;
  } else if (inCriticalWindow) {
    // 越接近 0.76 优先级最高
    priority = 1 - Math.abs(r - 0.76) * 1.2;
  } else {
    priority = Math.max(0.05, (1 - r) * 2.2);
  }

  return {
    retrievability: Number(r.toFixed(3)),
    priority: Number(clamp(priority, 0, 1).toFixed(3)),
    inCriticalWindow,
  };
}
