import { ERROR_CAUSES, ErrorCauseType, KP_MAP } from '../data/shanghaiTaxonomy';
import {
  buildNewMistakeRecord,
  MistakeDiagram,
  MistakeRecord,
  PracticeSetRecord,
} from '../db/repository';
import { SelectedPaperItem } from '../engine/irtPaperBuilder';
import { MistakeProviderId, normalizeKpId } from '../services/llmService';
import { evaluateCodeLogsStatus, verifyEquationHint } from '../services/mathVerifier';

export interface AnalyzedMistakePayload {
  stem_latex: string;
  q_type?: 'fill_blank' | 'single_choice' | 'solution';
  primary_kp_id?: string;
  secondary_kp_ids?: string[];
  thought_tags?: string[];
  difficulty?: number;
  error_cause?: ErrorCauseType;
  handwriting_diagnosis?: string;
  shanghai_solution_md: string;
  final_answer?: string;
  verification_note?: string;
  verification_hint?: string;
  diagram?: MistakeDiagram;
}

export interface QueuedImageInput {
  base64: string;
  mimeType: string;
  dataUrl: string;
}

export type QueueJobStatus = 'waiting' | 'queued' | 'running' | 'completed' | 'failed' | 'cancelled';
export type QueueTaskKind = 'mistake' | 'variant';

export interface VariantGenPayload {
  variant_stem_latex: string;
  q_type?: 'fill_blank' | 'single_choice' | 'solution';
  options?: string[];
  solution_md: string;
  final_answer: string;
  math_check_expr?: string;
}

export interface VariantVerifyPayload {
  is_well_posed: boolean;
  independent_answer: string;
  matches_claimed: boolean;
  issues?: string;
}

export interface VariantQueueMeta {
  practiceSetId: string;
  practiceSetTitle: string;
  itemOrder: number;
  originalQuestionId: string;
  kpId: string;
  kpName: string;
  difficulty: number;
  errorFocus: string;
  originalStemLatex: string;
  enableIndependentVerify: boolean;
}

export interface AnalysisQueueJob {
  id: string;
  /** 任务类型：错题解析（默认）或组卷 AI 同构变式改编 */
  taskKind?: QueueTaskKind;
  provider: MistakeProviderId;
  modelId: string;
  modelLabel: string;
  effort: string;
  effortLabel: string;
  status: QueueJobStatus;
  createdAt: number;
  startedAt?: number;
  finishedAt?: number;
  stemPreview: string;
  progressText: string;
  userNote: string;
  confirmedStemLatex?: string;
  enableCodeExecution: boolean;
  syncToBank: boolean;
  images: QueuedImageInput[];
  remoteJobId?: string;
  resultMistakeId?: string;
  resultRecord?: MistakeRecord;
  /** 仅 taskKind === 'variant' 时携带的组卷题目元信息 */
  variantMeta?: VariantQueueMeta;
  errorMsg?: string;
  rateLimited?: boolean;
  serviceUnavailable?: boolean;
  /** 是否已持久化在本地暂存队列中（用于防断网/杀进程丢题及完成后清理） */
  persistedPending?: boolean;
}

export interface QueueSummaryStats {
  total: number;
  waitingCount: number;
  runningCount: number;
  queuedCount: number;
  completedCount: number;
  failedCount: number;
  cancelledCount: number;
  activeCount: number;
}

export function summarizeQueue(jobs: AnalysisQueueJob[]): QueueSummaryStats {
  let waitingCount = 0;
  let runningCount = 0;
  let queuedCount = 0;
  let completedCount = 0;
  let failedCount = 0;
  let cancelledCount = 0;
  for (const j of jobs) {
    if (j.status === 'waiting') waitingCount += 1;
    else if (j.status === 'running') runningCount += 1;
    else if (j.status === 'queued') queuedCount += 1;
    else if (j.status === 'completed') completedCount += 1;
    else if (j.status === 'failed') failedCount += 1;
    else if (j.status === 'cancelled') cancelledCount += 1;
  }
  return {
    total: jobs.length,
    waitingCount,
    runningCount,
    queuedCount,
    completedCount,
    failedCount,
    cancelledCount,
    activeCount: runningCount + queuedCount,
  };
}

function reorderJobsByStatus(
  jobs: AnalysisQueueJob[],
  status: QueueJobStatus,
  fromIdx: number,
  toIdx: number,
): AnalysisQueueJob[] {
  const subset = jobs.filter((j) => j.status === status);
  if (
    fromIdx < 0 ||
    toIdx < 0 ||
    fromIdx >= subset.length ||
    toIdx >= subset.length ||
    fromIdx === toIdx
  ) {
    return jobs;
  }
  const reordered = [...subset];
  const [moved] = reordered.splice(fromIdx, 1);
  reordered.splice(toIdx, 0, moved);

  let ptr = 0;
  return jobs.map((j) => (j.status === status ? reordered[ptr++] : j));
}

function moveJobByStepByStatus(
  jobs: AnalysisQueueJob[],
  status: QueueJobStatus,
  jobId: string,
  action: 'up' | 'down' | 'top',
): AnalysisQueueJob[] {
  const subset = jobs.filter((j) => j.status === status);
  const idx = subset.findIndex((j) => j.id === jobId);
  if (idx === -1) return jobs;
  const targetIdx = action === 'top' ? 0 : action === 'up' ? idx - 1 : idx + 1;
  return reorderJobsByStatus(jobs, status, idx, targetIdx);
}

/**
 * 仅对处于 `queued`（排队待解析）状态的任务重新排列相对顺序，不打扰其它状态项。
 */
export function reorderQueuedJobs(
  jobs: AnalysisQueueJob[],
  fromQueuedIdx: number,
  toQueuedIdx: number,
): AnalysisQueueJob[] {
  return reorderJobsByStatus(jobs, 'queued', fromQueuedIdx, toQueuedIdx);
}

export function moveQueuedJobByStep(
  jobs: AnalysisQueueJob[],
  jobId: string,
  action: 'up' | 'down' | 'top',
): AnalysisQueueJob[] {
  return moveJobByStepByStatus(jobs, 'queued', jobId, action);
}

/**
 * 仅对处于 `waiting`（本地暂存待发送）状态的任务重新排列相对顺序，不打扰其它状态项。
 */
export function reorderWaitingJobs(
  jobs: AnalysisQueueJob[],
  fromWaitingIdx: number,
  toWaitingIdx: number,
): AnalysisQueueJob[] {
  return reorderJobsByStatus(jobs, 'waiting', fromWaitingIdx, toWaitingIdx);
}

export function moveWaitingJobByStep(
  jobs: AnalysisQueueJob[],
  jobId: string,
  action: 'up' | 'down' | 'top',
): AnalysisQueueJob[] {
  return moveJobByStepByStatus(jobs, 'waiting', jobId, action);
}

export function formatDurationSec(ms: number): string {
  const sec = Math.max(0, Math.round(ms / 1000));
  if (sec < 60) return `${sec}s`;
  const m = Math.floor(sec / 60);
  const s = sec % 60;
  return `${m}m${s}s`;
}

export function buildMistakeRecordFromPayload(params: {
  payload: AnalyzedMistakePayload;
  codeLogs: Array<{ kind: string; content: string }>;
  rawImageDataUrls: string[];
  meta?: {
    modelUsed?: string;
    retryCount?: number;
    codeExecutionUsed?: boolean;
    usedDeepSeekFallback?: boolean;
  };
}): {
  record: MistakeRecord;
  kpId: string;
  kpName: string;
  verificationStatus: 'verified' | 'mismatch' | 'skipped';
  statusTags: string[];
} {
  const { payload, codeLogs, rawImageDataUrls, meta } = params;
  const kpId = normalizeKpId(payload.primary_kp_id);
  const kpName = KP_MAP[kpId]?.name ?? kpId;

  const localVerify = verifyEquationHint(payload.verification_hint);
  const codeEval = evaluateCodeLogsStatus(codeLogs);
  const verificationStatus: 'verified' | 'mismatch' | 'skipped' =
    localVerify.status === 'mismatch' || (codeEval.executed && !codeEval.passed)
      ? 'mismatch'
      : codeEval.passed || localVerify.status === 'verified'
        ? 'verified'
        : 'skipped';

  const noteParts: string[] = [];
  if (meta?.usedDeepSeekFallback) {
    noteParts.push('本次已使用 DeepSeek 兜底完成解析');
  } else if (meta?.modelUsed) {
    noteParts.push(`模型：${meta.modelUsed}`);
  }
  if ((meta?.retryCount ?? 0) > 0) {
    noteParts.push(`遇服务器拥堵自动重试 ${meta!.retryCount} 次后成功`);
  }
  if (codeEval.passed) {
    noteParts.push(`云端 Python (SymPy) 独立验算通过：${codeEval.summary}`);
  } else if (codeEval.executed && !codeEval.passed) {
    noteParts.push(codeEval.summary);
  } else if (meta?.codeExecutionUsed === false && !meta?.usedDeepSeekFallback) {
    noteParts.push('本次未启用或未返回云端 Python 验算输出');
  }
  if (localVerify.status === 'verified' || localVerify.status === 'mismatch') {
    noteParts.push(localVerify.detail);
  } else if (!codeEval.passed && payload.verification_hint?.trim()) {
    noteParts.push(localVerify.detail);
  }
  if (payload.verification_note) {
    noteParts.push(payload.verification_note);
  }

  const validCause: ErrorCauseType =
    payload.error_cause && ERROR_CAUSES[payload.error_cause]
      ? payload.error_cause
      : 'method_stuck';

  const record = buildNewMistakeRecord({
    title: `${kpName} · 错题解析`,
    rawImageDataUrl: rawImageDataUrls[0],
    rawImageDataUrls: rawImageDataUrls.length > 0 ? rawImageDataUrls : undefined,
    stemLatex: payload.stem_latex,
    qType: payload.q_type || 'solution',
    primaryKpId: kpId,
    secondaryKpIds: (payload.secondary_kp_ids ?? []).map((id) => normalizeKpId(id)),
    thoughtTags: Array.isArray(payload.thought_tags) ? payload.thought_tags : [],
    difficulty: Math.min(5, Math.max(1, Number(payload.difficulty || 3))),
    errorCause: validCause,
    handwritingDiagnosis: payload.handwriting_diagnosis || '建议重点核对隐含条件与运算细节。',
    shanghaiSolutionMd: payload.shanghai_solution_md,
    finalAnswer: payload.final_answer || '',
    verificationStatus,
    verificationNote: noteParts.filter(Boolean).join(' ｜ '),
    codeLogs: codeLogs.length > 0 ? codeLogs : undefined,
    diagram: payload.diagram ?? null,
  });

  const statusTags: string[] = [];
  if (meta?.usedDeepSeekFallback) statusTags.push('DeepSeek 兜底完成');
  else if (codeEval.passed) statusTags.push('Python (SymPy) 验算通过');
  else if (localVerify.status === 'verified') statusTags.push('端侧代数验算通过');
  else if (verificationStatus === 'mismatch') statusTags.push('验算提示需复核');

  return { record, kpId, kpName, verificationStatus, statusTags };
}

/**
 * 纯函数：将 AI 生成的同构变式结果不可变写回指定练习卷的对应题号，确保多并发任务落库互不覆盖。
 */
export function applyVariantPayloadToPracticeSet(
  practiceSet: PracticeSetRecord,
  targetOrder: number,
  variant: VariantGenPayload,
  verifiedStatus: 'verified' | 'pending' | 'unverified',
  verifyIssues?: string,
): PracticeSetRecord {
  const updatedItems: SelectedPaperItem[] = practiceSet.items.map((item) => {
    if (item.order !== targetOrder) return item;
    return {
      ...item,
      isAiVariant: true,
      verifiedStatus,
      variantSolutionMd: `${variant.solution_md}\n\n${verifyIssues ? `> 独立核验日志：${verifyIssues}` : ''}`,
      question: {
        ...item.question,
        id: `${item.question.id}_var_${Date.now()}_${Math.random().toString(36).slice(2, 5)}`,
        stemLatex: variant.variant_stem_latex,
        qType: variant.q_type || item.question.qType,
        options: variant.options ?? item.question.options,
        referenceAnswer: variant.final_answer,
        figures: [], // 变式题数值改变时自动解绑旧图，防图文错位
      },
    };
  });
  return {
    ...practiceSet,
    items: updatedItems,
  };
}
