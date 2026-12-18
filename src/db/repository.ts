import Database from '@tauri-apps/plugin-sql';
import {
  ErrorCauseType,
  KNOWLEDGE_POINTS,
  KP_MAP,
} from '../data/shanghaiTaxonomy';
import {
  createInitialKpState,
  KpMasteryState,
  updateMasteryBKT,
} from '../engine/bktDag';
import { FsrsCardState, FsrsRating, initFsrsCard, reviewFsrsCard } from '../engine/fsrs';
import { QuestionBankItem, ScientificPaperReport, SelectedPaperItem } from '../engine/irtPaperBuilder';
import {
  AiSettings,
  ChatMistakePayload,
  isTauriRuntime,
  normalizeDeepSeekModel,
  resolveDeepSeekReasoningEffort,
} from '../services/llmService';
import { ThemePreference } from '../theme/materialYou';
import type { AnalysisQueueJob } from '../services/analysisQueue';

export interface PaperRecord {
  id: string;
  title: string;
  sourceDistrict: string;
  year: number;
  pageCount: number;
  summary: string;
  createdAt: number;
}

export interface Diagram2DSpec {
  xRange: [number, number];
  yRange: [number, number];
  curves?: Array<{ expr: string; color?: string; label?: string }>;
  lines?: Array<{ x1: number; y1: number; x2: number; y2: number; dashed?: boolean; color?: string; label?: string }>;
  ellipses?: Array<{ cx: number; cy: number; rx: number; ry: number; color?: string; dashed?: boolean; label?: string }>;
  points?: Array<{ x: number; y: number; label?: string; color?: string }>;
}

export interface Diagram3DSpec {
  vertices: Array<{ name: string; x: number; y: number; z: number }>;
  edges: Array<{ from: string; to: string; style?: 'solid' | 'dashed' | 'highlight'; color?: string }>;
  faces?: Array<{ vertices: string[]; color?: string; opacity?: number }>;
}

export type MistakeDiagram =
  | { kind: '2d'; spec_2d: Diagram2DSpec }
  | { kind: '3d'; spec_3d: Diagram3DSpec }
  | null;

export interface MistakeRecord {
  id: string;
  title: string;
  rawImageDataUrl?: string;
  rawImageDataUrls?: string[];
  stemLatex: string;
  qType: 'fill_blank' | 'single_choice' | 'solution';
  primaryKpId: string;
  secondaryKpIds: string[];
  thoughtTags: string[];
  difficulty: number;
  errorCause: ErrorCauseType;
  handwritingDiagnosis: string;
  shanghaiSolutionMd: string;
  finalAnswer: string;
  verificationStatus: 'verified' | 'mismatch' | 'skipped';
  verificationNote: string;
  codeLogs?: Array<{ kind: string; content: string }>;
  diagram: MistakeDiagram;
  fsrs: FsrsCardState;
  mastered: boolean;
  createdAt: number;
  /** 错题内容（题干、解析、图解、配图等）最后修改时间戳，独立于 FSRS 复习时间 */
  updatedAt?: number;
}

export interface PracticeSetRecord {
  id: string;
  title: string;
  items: SelectedPaperItem[];
  report: ScientificPaperReport;
  createdAt: number;
}

export interface ChatMessageRecord {
  id: string;
  role: 'user' | 'assistant';
  text: string;
  images?: Array<{ dataUrl: string; data: string; mimeType: string }>;
  mistakeContext?: ChatMistakePayload;
  modelLabel?: string;
  toolStatus?: string;
  createdAt: number;
}

export interface ChatSession {
  id: string;
  title: string;
  messages: ChatMessageRecord[];
  agySessionId?: string;
  createdAt: number;
  updatedAt: number;
}

export interface AppSettingsState {
  ai: AiSettings;
  theme: ThemePreference;
}

export interface DbChangeFingerprint {
  dataVersion: number;
  mistakeSig: string;
  paperSig: string;
  combined: string;
}

export interface AppSnapshot {
  settings: AppSettingsState;
  papers: PaperRecord[];
  questions: QuestionBankItem[];
  mistakes: MistakeRecord[];
  /** 已删除错题墓碑记录：mistakeId -> deletedAt 毫秒时间戳（用于跨端双向同步删除） */
  deletedMistakes?: Record<string, number>;
  kpStates: Record<string, KpMasteryState>;
  practiceSets: PracticeSetRecord[];
  chatSessions?: ChatSession[];
}

export const DEFAULT_APP_SETTINGS: AppSettingsState = {
  ai: {
    mode: 'api',
    apiKey: '',
    model: 'gemini-4-hydrogen',
    proxyUrl: '',
    enableCodeExecution: true,
    geminiThinkingLevel: 'high',
    confirmStemBeforeSolve: false,
    deepseekApiKey: '',
    deepseekModel: 'deepseek-flash',
    deepseekBaseUrl: 'https://api.deepseek.com',
    deepseekThinking: true,
    deepseekReasoningEffort: 'high',
    antigravityHost: '',
    antigravityToken: '',
    antigravityModelsCache: [],
    lastMistakeSelection: {
      provider: 'api',
      model: 'gemini-4-hydrogen',
      effort: 'high',
    },
    lastChatSelection: {
      provider: 'api',
      model: 'gemini-4-hydrogen',
      effort: 'high',
    },
    /** 「组卷」板块 AI 同构变式改编专用模型与验算配置 */
    variantConfig: {
      provider: 'api',
      model: 'gemini-4-hydrogen',
      effort: 'high',
      enableIndependentVerify: true,
      enableCodeExecution: true,
    },
    queueHoldMode: false,
  },
  theme: {
    seedId: 'sky',
    mode: 'dark',
    floatingNav: true,
    tabAnimation: 'slide',
  },
};

export interface MergeSnapshotOptions {
  /** 是否同时覆盖本地 AI / 外观设置，默认 false（保护本机 API Key、代理与主题偏好） */
  importSettings?: boolean;
  /** 合并后是否自动将新错题同步补齐至「拍照错题自动收录库」，默认 true */
  syncMistakesToBank?: boolean;
}

export interface MergeSummary {
  addedPapers: number;
  updatedPapers: number;
  addedQuestions: number;
  updatedQuestions: number;
  addedMistakes: number;
  updatedMistakes: number;
  deletedMistakes: number;
  mergedKpCount: number;
  addedPracticeSets: number;
  autoSyncedBankCount: number;
}

export interface MistakeSyncManifestItem {
  id: string;
  primaryKpId: string;
  stemFingerprint: string;
  createdAt: number;
  updatedAt: number;
  fsrsLastReviewAt: number;
  fsrsReps: number;
  hasDiagram: boolean;
  diagramSig: string;
  imageCount: number;
  contentSig: string;
}

function canonicalJson(val: unknown): string {
  if (val === null || typeof val !== 'object') {
    return JSON.stringify(val);
  }
  if (Array.isArray(val)) {
    return `[${val.map((item) => canonicalJson(item)).join(',')}]`;
  }
  const obj = val as Record<string, unknown>;
  const keys = Object.keys(obj)
    .filter((k) => obj[k] !== undefined)
    .sort();
  return `{${keys.map((k) => `${JSON.stringify(k)}:${canonicalJson(obj[k])}`).join(',')}}`;
}

export function computeStableHash(input: string): string {
  // FNV-1a 32-bit，前后端（TS / Python）实现完全一致
  let h = 0x811c9dc5;
  for (let i = 0; i < input.length; i++) {
    h ^= input.charCodeAt(i);
    h = Math.imul(h, 0x01000193) >>> 0;
  }
  return h.toString(16).padStart(8, '0');
}

export function getMistakeContentUpdatedAt(
  m: Pick<MistakeRecord, 'updatedAt' | 'createdAt'>,
): number {
  if (typeof m.updatedAt === 'number' && Number.isFinite(m.updatedAt) && m.updatedAt > 0) {
    return Math.floor(m.updatedAt);
  }
  return typeof m.createdAt === 'number' && Number.isFinite(m.createdAt)
    ? Math.floor(m.createdAt)
    : 0;
}

export function computeDiagramSig(diagram: MistakeDiagram | undefined): string {
  if (!diagram) return '';
  return computeStableHash(canonicalJson(diagram));
}

export function computeMistakeContentSig(m: MistakeRecord): string {
  const imgs = getMistakeImages(m).map(
    (u) => `${u.length}:${u.slice(0, 48)}:${u.slice(-32)}`,
  );
  const sigObj = {
    title: m.title || '',
    stemLatex: m.stemLatex || '',
    qType: m.qType || 'solution',
    primaryKpId: m.primaryKpId || '',
    secondaryKpIds: m.secondaryKpIds || [],
    thoughtTags: m.thoughtTags || [],
    difficulty: m.difficulty || 3,
    errorCause: m.errorCause || 'method_stuck',
    handwritingDiagnosis: m.handwritingDiagnosis || '',
    shanghaiSolutionMd: m.shanghaiSolutionMd || '',
    finalAnswer: m.finalAnswer || '',
    verificationStatus: m.verificationStatus || 'skipped',
    verificationNote: m.verificationNote || '',
    diagram: m.diagram ?? null,
    images: imgs,
  };
  return computeStableHash(canonicalJson(sigObj));
}

export function buildMistakeSyncManifest(
  mistakes: MistakeRecord[],
): MistakeSyncManifestItem[] {
  return mistakes.map((m) => ({
    id: m.id,
    primaryKpId: m.primaryKpId,
    stemFingerprint: normalizeStemFingerprint(m.stemLatex),
    createdAt: m.createdAt || 0,
    updatedAt: getMistakeContentUpdatedAt(m),
    fsrsLastReviewAt: m.fsrs?.lastReviewAt ?? 0,
    fsrsReps: m.fsrs?.reps ?? 0,
    hasDiagram: Boolean(m.diagram),
    diagramSig: computeDiagramSig(m.diagram),
    imageCount: getMistakeImages(m).length,
    contentSig: computeMistakeContentSig(m),
  }));
}

export function sanitizeDeletedMistakesMap(raw: unknown): Record<string, number> {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return {};
  const out: Record<string, number> = {};
  for (const [k, v] of Object.entries(raw as Record<string, unknown>)) {
    const ts = Number(v);
    if (k && Number.isFinite(ts) && ts > 0) {
      out[k] = Math.floor(ts);
    }
  }
  return out;
}

export function mergeDeletedMistakesMaps(
  a?: Record<string, number>,
  b?: Record<string, number>,
): Record<string, number> {
  const merged: Record<string, number> = { ...sanitizeDeletedMistakesMap(a) };
  for (const [id, ts] of Object.entries(sanitizeDeletedMistakesMap(b))) {
    merged[id] = Math.max(merged[id] ?? 0, ts);
  }
  return merged;
}

/**
 * 归一化题干指纹，用于在跨端各自录入相同题目时识别碰撞并互补合并。
 */
export function normalizeStemFingerprint(stemLatex: string): string {
  return (stemLatex || '')
    .toLowerCase()
    .replace(/\$/g, '')
    .replace(/\\left|\\right/g, '')
    .replace(/[\s，。、；：！？,.;:!?\n\r\t]+/g, '')
    .slice(0, 120);
}

/**
 * 将错题本中尚未出现在「拍照错题自动收录库」的错题无损补齐到题库中，不覆盖现有题库修改。
 */
export function syncMissingMistakesToBank(
  papers: PaperRecord[],
  questions: QuestionBankItem[],
  mistakes: MistakeRecord[],
): { papers: PaperRecord[]; questions: QuestionBankItem[]; addedCount: number } {
  if (mistakes.length === 0) {
    return { papers, questions, addedCount: 0 };
  }

  const autoQs = questions.filter((q) => q.paperId === AUTO_MISTAKE_PAPER_ID);
  const existingAutoIds = new Set(autoQs.map((q) => q.id));
  const existingAutoFingerprints = new Set(
    autoQs.map((q) => normalizeStemFingerprint(q.stemLatex)).filter(Boolean),
  );

  const toAdd: QuestionBankItem[] = [];
  let seq = autoQs.length + 1;
  for (const m of mistakes) {
    const expectedId = `q_from_${m.id}`;
    const fp = normalizeStemFingerprint(m.stemLatex);
    if (existingAutoIds.has(expectedId) || (fp && existingAutoFingerprints.has(fp))) {
      continue;
    }
    toAdd.push(mistakeToQuestionBankItem(m, seq++));
    existingAutoIds.add(expectedId);
    if (fp) existingAutoFingerprints.add(fp);
  }

  if (toAdd.length === 0) {
    return { papers, questions, addedCount: 0 };
  }

  const hasAutoPaper = papers.some((p) => p.id === AUTO_MISTAKE_PAPER_ID);
  const nextPapers = hasAutoPaper
    ? papers
    : [buildMistakeAutoPaper(Date.now()), ...papers];
  return {
    papers: nextPapers,
    questions: [...toAdd, ...questions],
    addedCount: toAdd.length,
  };
}

/**
 * 兼容解析外部 JSON 导入文件：支持全量 AppSnapshot、纯错题同步包（mistakes_pack）及缺省字段旧版快照。
 */
export function parseIncomingSyncPayload(raw: unknown): Partial<AppSnapshot> {
  if (!raw || typeof raw !== 'object') {
    throw new Error('导入文件不是有效的 JSON 对象');
  }
  const obj = raw as Record<string, unknown>;
  const hasPapers = Array.isArray(obj.papers);
  const hasQuestions = Array.isArray(obj.questions);
  const hasMistakes = Array.isArray(obj.mistakes);
  const hasPracticeSets = Array.isArray(obj.practiceSets);

  if (!hasPapers && !hasQuestions && !hasMistakes && !hasPracticeSets) {
    throw new Error('文件中未找到可识别的试卷、题库、错题本或练习卷数据');
  }

  return {
    settings:
      obj.settings && typeof obj.settings === 'object'
        ? (obj.settings as AppSettingsState)
        : undefined,
    papers: hasPapers ? (obj.papers as PaperRecord[]) : [],
    questions: hasQuestions ? (obj.questions as QuestionBankItem[]) : [],
    mistakes: hasMistakes ? (obj.mistakes as MistakeRecord[]) : [],
    deletedMistakes: sanitizeDeletedMistakesMap(obj.deletedMistakes),
    kpStates:
      obj.kpStates && typeof obj.kpStates === 'object'
        ? (obj.kpStates as Record<string, KpMasteryState>)
        : {},
    practiceSets: hasPracticeSets ? (obj.practiceSets as PracticeSetRecord[]) : [],
  };
}

function mergeUniqueStrings(a: string[] = [], b: string[] = []): string[] {
  return Array.from(new Set([...a, ...b].filter(Boolean)));
}

/**
 * 统一获取错题关联的所有原图 DataURL（向下兼容早期仅有 rawImageDataUrl 的记录）。
 */
export function getMistakeImages(
  m: Pick<MistakeRecord, 'rawImageDataUrl' | 'rawImageDataUrls'>,
): string[] {
  const list = Array.isArray(m.rawImageDataUrls) ? m.rawImageDataUrls.filter(Boolean) : [];
  if (list.length > 0) {
    return Array.from(new Set(list));
  }
  return m.rawImageDataUrl ? [m.rawImageDataUrl] : [];
}

function mergeTwoQuestions(local: QuestionBankItem, inc: QuestionBankItem): QuestionBankItem {
  return {
    ...local,
    stemLatex:
      (inc.stemLatex || '').length > (local.stemLatex || '').length
        ? inc.stemLatex
        : local.stemLatex,
    options: (local.options?.length ?? 0) >= (inc.options?.length ?? 0) ? local.options : inc.options,
    secondaryKpIds: mergeUniqueStrings(local.secondaryKpIds, inc.secondaryKpIds),
    thoughtTags: mergeUniqueStrings(local.thoughtTags, inc.thoughtTags),
    figures: (local.figures?.length ?? 0) >= (inc.figures?.length ?? 0) ? local.figures : inc.figures,
    diagram: local.diagram ?? inc.diagram ?? null,
    referenceAnswer:
      (inc.referenceAnswer || '').length > (local.referenceAnswer || '').length
        ? inc.referenceAnswer
        : local.referenceAnswer,
  };
}

export function mergeTwoMistakes(local: MistakeRecord, inc: MistakeRecord): MistakeRecord {
  const localReps = local.fsrs?.reps ?? 0;
  const incReps = inc.fsrs?.reps ?? 0;
  const localReviewAt = local.fsrs?.lastReviewAt ?? 0;
  const incReviewAt = inc.fsrs?.lastReviewAt ?? 0;
  const preferIncFsrs =
    incReviewAt > localReviewAt || (incReviewAt === localReviewAt && incReps > localReps);

  const localUpdated = getMistakeContentUpdatedAt(local);
  const incUpdated = getMistakeContentUpdatedAt(inc);
  const createdAt = Math.min(local.createdAt || Date.now(), inc.createdAt || Date.now());
  const nextFsrs = preferIncFsrs ? inc.fsrs : local.fsrs;
  const nextMastered = preferIncFsrs ? inc.mastered : local.mastered;

  // 若一方存在严格更新的内容修改时间戳（如编辑题干、修改/删除 SVG/3D 图解、增删图片），
  // 内容字段以较新修改一方为准，同时 FSRS 复习进度仍独立取较新状态，互不覆盖。
  if (incUpdated > localUpdated) {
    const incImages = getMistakeImages(inc);
    return {
      ...inc,
      id: local.id,
      rawImageDataUrl: incImages[0],
      rawImageDataUrls: incImages.length > 0 ? incImages : undefined,
      diagram: inc.diagram ?? null,
      fsrs: nextFsrs,
      mastered: nextMastered,
      createdAt,
      updatedAt: incUpdated,
    };
  }

  if (localUpdated > incUpdated) {
    const localImages = getMistakeImages(local);
    return {
      ...local,
      rawImageDataUrl: localImages[0],
      rawImageDataUrls: localImages.length > 0 ? localImages : undefined,
      diagram: local.diagram ?? null,
      fsrs: nextFsrs,
      mastered: nextMastered,
      createdAt,
      updatedAt: localUpdated,
    };
  }

  // 时间戳一致（例如升级前双端已存在的历史同题）：走无损互补合并
  const mergedImages = mergeUniqueStrings(getMistakeImages(local), getMistakeImages(inc));
  return {
    ...local,
    rawImageDataUrl: mergedImages[0],
    rawImageDataUrls: mergedImages.length > 0 ? mergedImages : undefined,
    stemLatex:
      (inc.stemLatex || '').length > (local.stemLatex || '').length
        ? inc.stemLatex
        : local.stemLatex,
    secondaryKpIds: mergeUniqueStrings(local.secondaryKpIds, inc.secondaryKpIds),
    thoughtTags: mergeUniqueStrings(local.thoughtTags, inc.thoughtTags),
    handwritingDiagnosis:
      (inc.handwritingDiagnosis || '').length > (local.handwritingDiagnosis || '').length
        ? inc.handwritingDiagnosis
        : local.handwritingDiagnosis,
    shanghaiSolutionMd:
      (inc.shanghaiSolutionMd || '').length > (local.shanghaiSolutionMd || '').length
        ? inc.shanghaiSolutionMd
        : local.shanghaiSolutionMd,
    finalAnswer:
      (inc.finalAnswer || '').length > (local.finalAnswer || '').length
        ? inc.finalAnswer
        : local.finalAnswer,
    verificationStatus:
      local.verificationStatus === 'verified' || inc.verificationStatus === 'verified'
        ? 'verified'
        : local.verificationStatus,
    verificationNote:
      (inc.verificationNote || '').length > (local.verificationNote || '').length
        ? inc.verificationNote
        : local.verificationNote,
    codeLogs:
      local.codeLogs && local.codeLogs.length > 0
        ? local.codeLogs
        : inc.codeLogs && inc.codeLogs.length > 0
          ? inc.codeLogs
          : undefined,
    diagram: local.diagram ?? inc.diagram ?? null,
    fsrs: nextFsrs,
    mastered: nextMastered,
    createdAt,
    updatedAt: localUpdated || createdAt,
  };
}

/**
 * 兼容合并两份数据快照（默认保留双方所有新增题/错题，冲突时互补字段并取更新的 FSRS 学习进度）。
 */
export function mergeSnapshots(
  local: AppSnapshot,
  incoming: Partial<AppSnapshot>,
  options: MergeSnapshotOptions = {},
): { merged: AppSnapshot; summary: MergeSummary } {
  const { importSettings = false, syncMistakesToBank = true } = options;

  // 1. 合并试卷（按 id）
  const paperMap = new Map<string, PaperRecord>();
  for (const p of local.papers) paperMap.set(p.id, p);
  let addedPapers = 0;
  let updatedPapers = 0;
  for (const incP of incoming.papers ?? []) {
    const existing = paperMap.get(incP.id);
    if (!existing) {
      paperMap.set(incP.id, incP);
      addedPapers += 1;
    } else if ((incP.summary || '').length > (existing.summary || '').length) {
      paperMap.set(incP.id, { ...existing, summary: incP.summary });
      updatedPapers += 1;
    }
  }

  // 2. 合并题库题目（先按 id，次按 paperId + 题干指纹）
  const qMap = new Map<string, QuestionBankItem>();
  const qFpIndex = new Map<string, string>();
  for (const q of local.questions) {
    qMap.set(q.id, q);
    const fp = normalizeStemFingerprint(q.stemLatex);
    if (fp) qFpIndex.set(`${q.paperId}|${fp}`, q.id);
  }
  let addedQuestions = 0;
  let updatedQuestions = 0;
  for (const incQ of incoming.questions ?? []) {
    const fp = normalizeStemFingerprint(incQ.stemLatex);
    const fpKey = fp ? `${incQ.paperId}|${fp}` : '';
    const matchId = qMap.has(incQ.id) ? incQ.id : fpKey ? qFpIndex.get(fpKey) : undefined;
    if (!matchId) {
      qMap.set(incQ.id, incQ);
      if (fpKey) qFpIndex.set(fpKey, incQ.id);
      addedQuestions += 1;
    } else {
      const existing = qMap.get(matchId)!;
      qMap.set(matchId, mergeTwoQuestions(existing, incQ));
      updatedQuestions += 1;
    }
  }

  // 3. 合并错题本（先按 id，次按 primaryKpId + 题干指纹）并应用跨端删除墓碑
  const mergedTombstones = mergeDeletedMistakesMaps(
    local.deletedMistakes,
    incoming.deletedMistakes,
  );
  const localOriginalIds = new Set(local.mistakes.map((m) => m.id));
  const mMap = new Map<string, MistakeRecord>();
  const mFpIndex = new Map<string, string>();
  for (const m of local.mistakes) {
    mMap.set(m.id, m);
    const fp = normalizeStemFingerprint(m.stemLatex);
    if (fp) mFpIndex.set(`${m.primaryKpId}|${fp}`, m.id);
  }
  let addedMistakes = 0;
  let updatedMistakes = 0;
  for (const incM of incoming.mistakes ?? []) {
    const incDelAt = mergedTombstones[incM.id] ?? 0;
    if (incDelAt >= getMistakeContentUpdatedAt(incM)) {
      continue;
    }
    const fp = normalizeStemFingerprint(incM.stemLatex);
    const fpKey = fp ? `${incM.primaryKpId}|${fp}` : '';
    const matchId = mMap.has(incM.id) ? incM.id : fpKey ? mFpIndex.get(fpKey) : undefined;
    if (!matchId) {
      mMap.set(incM.id, incM);
      if (fpKey) mFpIndex.set(fpKey, incM.id);
      addedMistakes += 1;
    } else {
      const existing = mMap.get(matchId)!;
      mMap.set(matchId, mergeTwoMistakes(existing, incM));
      updatedMistakes += 1;
    }
  }

  let deletedMistakesCount = 0;
  for (const [id, m] of Array.from(mMap.entries())) {
    const delAt = mergedTombstones[id] ?? 0;
    if (delAt > 0) {
      if (delAt >= getMistakeContentUpdatedAt(m)) {
        mMap.delete(id);
        qMap.delete(`q_from_${id}`);
        if (localOriginalIds.has(id)) {
          deletedMistakesCount += 1;
        }
      } else {
        // 删除之后又进行了更新编辑，清除过期墓碑
        delete mergedTombstones[id];
      }
    }
  }

  const mergedMistakes = Array.from(mMap.values()).sort((a, b) => b.createdAt - a.createdAt);

  // 4. 合并知识点掌握状态（按更新复习时间戳取优，并对齐错题计数）
  const kpCountById = new Map<string, number>();
  for (const m of mergedMistakes) {
    kpCountById.set(m.primaryKpId, (kpCountById.get(m.primaryKpId) ?? 0) + 1);
  }
  const allKpIds = new Set([
    ...Object.keys(local.kpStates || {}),
    ...Object.keys(incoming.kpStates || {}),
  ]);
  const mergedKpStates: Record<string, KpMasteryState> = {};
  for (const kpId of allKpIds) {
    const lState = local.kpStates?.[kpId];
    const rState = incoming.kpStates?.[kpId];
    const chosen =
      lState && rState
        ? rState.lastReviewedAt > lState.lastReviewedAt ||
          (rState.lastReviewedAt === lState.lastReviewedAt && rState.practiceTotal > lState.practiceTotal)
          ? rState
          : lState
        : (lState ?? rState);
    if (chosen) {
      mergedKpStates[kpId] = {
        ...chosen,
        mistakeCount: Math.max(chosen.mistakeCount, kpCountById.get(kpId) ?? 0),
      };
    }
  }

  // 5. 合并练习卷（按 id 去重）
  const psMap = new Map<string, PracticeSetRecord>();
  for (const ps of local.practiceSets) psMap.set(ps.id, ps);
  let addedPracticeSets = 0;
  for (const incPs of incoming.practiceSets ?? []) {
    if (!psMap.has(incPs.id)) {
      psMap.set(incPs.id, incPs);
      addedPracticeSets += 1;
    }
  }

  let nextPapers = Array.from(paperMap.values()).sort((a, b) => b.createdAt - a.createdAt);
  let nextQuestions = Array.from(qMap.values());
  let autoSyncedBankCount = 0;

  if (syncMistakesToBank) {
    const synced = syncMissingMistakesToBank(nextPapers, nextQuestions, mergedMistakes);
    nextPapers = synced.papers;
    nextQuestions = synced.questions;
    autoSyncedBankCount = synced.addedCount;
  }

  const nextSettings: AppSettingsState =
    importSettings && incoming.settings
      ? {
          ai: { ...local.settings.ai, ...(incoming.settings.ai ?? {}) },
          theme: { ...local.settings.theme, ...(incoming.settings.theme ?? {}) },
        }
      : local.settings;

  return {
    merged: {
      settings: nextSettings,
      papers: nextPapers,
      questions: nextQuestions,
      mistakes: mergedMistakes,
      deletedMistakes: mergedTombstones,
      kpStates: mergedKpStates,
      practiceSets: Array.from(psMap.values()).sort((a, b) => b.createdAt - a.createdAt),
    },
    summary: {
      addedPapers,
      updatedPapers,
      addedQuestions,
      updatedQuestions,
      addedMistakes,
      updatedMistakes,
      deletedMistakes: deletedMistakesCount,
      mergedKpCount: Object.keys(mergedKpStates).length,
      addedPracticeSets,
      autoSyncedBankCount,
    },
  };
}

export const AUTO_MISTAKE_PAPER_ID = 'paper_mistakes_auto';

export function buildMistakeAutoPaper(now = Date.now()): PaperRecord {
  return {
    id: AUTO_MISTAKE_PAPER_ID,
    title: '拍照错题自动收录库',
    sourceDistrict: '错题本同步',
    year: new Date(now).getFullYear(),
    pageCount: 1,
    summary: '在「错题本」拍照或上传解析的题目会自动同步收录于此，可直接用于检索与科学组卷。',
    createdAt: now,
  };
}

export function mistakeToQuestionBankItem(m: MistakeRecord, seqNum = 1): QuestionBankItem {
  const imgs = getMistakeImages(m);
  return {
    id: `q_from_${m.id}`,
    paperId: AUTO_MISTAKE_PAPER_ID,
    paperTitle: '拍照错题自动收录库',
    qNum: `错${seqNum}`,
    qType: m.qType,
    stemLatex: m.stemLatex,
    options: [],
    primaryKpId: m.primaryKpId,
    secondaryKpIds: m.secondaryKpIds,
    thoughtTags: m.thoughtTags,
    difficulty: m.difficulty,
    figures: imgs.map((dataUrl, idx) => ({
      page: idx + 1,
      dataUrl,
      caption: imgs.length > 1 ? `错题原图 ${idx + 1}` : '错题原图',
    })),
    diagram: m.diagram,
    referenceAnswer: m.finalAnswer || undefined,
  };
}

const STORAGE_FALLBACK_KEY = 'mathstudy_snapshot_v1';
const PENDING_QUEUE_FALLBACK_KEY = 'mathstudy_pending_queue_v1';

class MathRepository {
  private db: Database | null = null;
  private initPromise: Promise<void> | null = null;
  private pendingQueueWriteChain: Promise<void> = Promise.resolve();

  private async ensureDb(): Promise<Database | null> {
    if (!isTauriRuntime()) return null;
    if (this.db) return this.db;
    if (!this.initPromise) {
      this.initPromise = (async () => {
        const db = await Database.load('sqlite:mathstudy.db');
        await db.execute(`
          CREATE TABLE IF NOT EXISTS kv_store (
            key TEXT PRIMARY KEY,
            value TEXT NOT NULL
          );
          CREATE TABLE IF NOT EXISTS papers (
            id TEXT PRIMARY KEY,
            payload TEXT NOT NULL,
            created_at INTEGER NOT NULL
          );
          CREATE TABLE IF NOT EXISTS questions (
            id TEXT PRIMARY KEY,
            paper_id TEXT NOT NULL,
            primary_kp_id TEXT NOT NULL,
            payload TEXT NOT NULL,
            created_at INTEGER NOT NULL
          );
          CREATE TABLE IF NOT EXISTS mistakes (
            id TEXT PRIMARY KEY,
            primary_kp_id TEXT NOT NULL,
            payload TEXT NOT NULL,
            created_at INTEGER NOT NULL
          );
          CREATE TABLE IF NOT EXISTS kp_states (
            kp_id TEXT PRIMARY KEY,
            payload TEXT NOT NULL
          );
          CREATE TABLE IF NOT EXISTS practice_sets (
            id TEXT PRIMARY KEY,
            payload TEXT NOT NULL,
            created_at INTEGER NOT NULL
          );
          CREATE TABLE IF NOT EXISTS chat_sessions (
            id TEXT PRIMARY KEY,
            payload TEXT NOT NULL,
            updated_at INTEGER NOT NULL
          );
          CREATE TABLE IF NOT EXISTS deleted_mistakes (
            id TEXT PRIMARY KEY,
            deleted_at INTEGER NOT NULL
          );
          CREATE TABLE IF NOT EXISTS pending_queue_jobs (
            id TEXT PRIMARY KEY,
            sort_order INTEGER NOT NULL,
            payload TEXT NOT NULL,
            created_at INTEGER NOT NULL
          );
        `);
        this.db = db;
      })();
    }
    await this.initPromise;
    return this.db;
  }

  private normalizeLoadedSettings(raw?: Partial<AppSettingsState>): AppSettingsState {
    const mergedAi = { ...DEFAULT_APP_SETTINGS.ai, ...(raw?.ai ?? {}) };
    const dsEffort = resolveDeepSeekReasoningEffort(
      mergedAi.deepseekReasoningEffort,
      mergedAi.deepseekThinking,
    );
    const dsModel = normalizeDeepSeekModel(mergedAi.deepseekModel);
    const defaultSelProvider =
      mergedAi.mode === 'deepseek' || mergedAi.mode === 'antigravity' || mergedAi.mode === 'clipboard'
        ? mergedAi.mode
        : 'api';
    const fallbackMistakeSel = mergedAi.lastMistakeSelection ?? {
      provider: defaultSelProvider,
      model:
        defaultSelProvider === 'deepseek'
          ? dsModel
          : defaultSelProvider === 'clipboard'
            ? 'clipboard'
            : mergedAi.model || 'gemini-4-hydrogen',
      effort:
        defaultSelProvider === 'deepseek'
          ? dsEffort
          : defaultSelProvider === 'clipboard'
            ? 'default'
            : mergedAi.geminiThinkingLevel || 'high',
    };
    const fallbackChatSel = mergedAi.lastChatSelection ?? {
      provider: defaultSelProvider === 'clipboard' ? 'api' : defaultSelProvider,
      model:
        defaultSelProvider === 'deepseek' ? dsModel : mergedAi.model || 'gemini-4-hydrogen',
      effort:
        defaultSelProvider === 'deepseek' ? dsEffort : mergedAi.geminiThinkingLevel || 'high',
    };
    return {
      ai: {
        ...mergedAi,
        geminiThinkingLevel: mergedAi.geminiThinkingLevel === 'xhigh' ? 'xhigh' : 'high',
        confirmStemBeforeSolve: mergedAi.confirmStemBeforeSolve ?? false,
        deepseekModel: dsModel,
        deepseekThinking: dsEffort !== 'none',
        deepseekReasoningEffort: dsEffort,
        lastMistakeSelection: fallbackMistakeSel,
        lastChatSelection: fallbackChatSel,
        queueHoldMode: Boolean(mergedAi.queueHoldMode),
      },
      theme: { ...DEFAULT_APP_SETTINGS.theme, ...(raw?.theme ?? {}) },
    };
  }

  private loadFallback(): AppSnapshot {
    try {
      const raw = localStorage.getItem(STORAGE_FALLBACK_KEY);
      if (raw) {
        const parsed = JSON.parse(raw) as AppSnapshot;
        return {
          ...parsed,
          settings: this.normalizeLoadedSettings(parsed.settings),
        };
      }
    } catch {
      // ignore
    }
    return {
      settings: structuredClone(DEFAULT_APP_SETTINGS),
      papers: [],
      questions: [],
      mistakes: [],
      kpStates: {},
      practiceSets: [],
      chatSessions: [],
    };
  }

  private saveFallback(snapshot: AppSnapshot): void {
    try {
      localStorage.setItem(STORAGE_FALLBACK_KEY, JSON.stringify(snapshot));
    } catch {
      // ignore quota errors
    }
  }

  async loadAll(): Promise<AppSnapshot> {
    const db = await this.ensureDb();
    if (!db) {
      return this.loadFallback();
    }

    const kvRows = await db.select<Array<{ key: string; value: string }>>(
      'SELECT key, value FROM kv_store WHERE key = $1',
      ['app_settings'],
    );
    const settings: AppSettingsState = kvRows[0]
      ? this.normalizeLoadedSettings(JSON.parse(kvRows[0].value) as Partial<AppSettingsState>)
      : structuredClone(DEFAULT_APP_SETTINGS);

    const paperRows = await db.select<Array<{ payload: string }>>(
      'SELECT payload FROM papers ORDER BY created_at DESC',
    );
    const qRows = await db.select<Array<{ payload: string }>>(
      'SELECT payload FROM questions ORDER BY created_at DESC',
    );
    const mRows = await db.select<Array<{ payload: string }>>(
      'SELECT payload FROM mistakes ORDER BY created_at DESC',
    );
    const kpRows = await db.select<Array<{ kp_id: string; payload: string }>>(
      'SELECT kp_id, payload FROM kp_states',
    );
    const psRows = await db.select<Array<{ payload: string }>>(
      'SELECT payload FROM practice_sets ORDER BY created_at DESC',
    );
    let chatRows: Array<{ payload: string }> = [];
    try {
      chatRows = await db.select<Array<{ payload: string }>>(
        'SELECT payload FROM chat_sessions ORDER BY updated_at DESC',
      );
    } catch {
      chatRows = [];
    }
    const deletedMistakes: Record<string, number> = {};
    try {
      const delRows = await db.select<Array<{ id: string; deleted_at: number }>>(
        'SELECT id, deleted_at FROM deleted_mistakes',
      );
      for (const r of delRows) {
        if (r.id && Number.isFinite(Number(r.deleted_at))) {
          deletedMistakes[r.id] = Number(r.deleted_at);
        }
      }
    } catch {
      // ignore on older db before migration
    }

    const kpStates: Record<string, KpMasteryState> = {};
    for (const r of kpRows) {
      kpStates[r.kp_id] = JSON.parse(r.payload) as KpMasteryState;
    }

    return {
      settings,
      papers: paperRows.map((r) => JSON.parse(r.payload) as PaperRecord),
      questions: qRows.map((r) => JSON.parse(r.payload) as QuestionBankItem),
      mistakes: mRows.map((r) => JSON.parse(r.payload) as MistakeRecord),
      deletedMistakes,
      kpStates,
      practiceSets: psRows.map((r) => JSON.parse(r.payload) as PracticeSetRecord),
      chatSessions: chatRows.map((r) => JSON.parse(r.payload) as ChatSession),
    };
  }

  /**
   * 从 SQLite 轻量重载错题本、题库与掌握状态（用于桌面端实时感知电脑端服务入库的新错题）。
   */
  /**
   * 极轻量化 SQLite 变更指纹（<0.2ms，完全不读取/解析大 JSON payload），
   * 用于桌面端 window focus / 切页时零开销跳过未变更数据库的全量重载。
   */
  async getDbChangeFingerprint(): Promise<DbChangeFingerprint | null> {
    const db = await this.ensureDb();
    if (!db) return null;
    try {
      const verRows = await db.select<Array<{ data_version?: number }>>('PRAGMA data_version');
      const dataVersion = Number(verRows?.[0]?.data_version ?? 0);
      const statRows = await db.select<
        Array<{
          mc: number;
          mt: number;
          ml: number;
          dc: number;
          dt: number;
          pc: number;
          qc: number;
          ql: number;
          kc: number;
          kl: number;
        }>
      >(
        `SELECT
          (SELECT COUNT(*) FROM mistakes) AS mc,
          COALESCE((SELECT MAX(created_at) FROM mistakes), 0) AS mt,
          COALESCE((SELECT SUM(LENGTH(payload)) FROM mistakes), 0) AS ml,
          (SELECT COUNT(*) FROM deleted_mistakes) AS dc,
          COALESCE((SELECT MAX(deleted_at) FROM deleted_mistakes), 0) AS dt,
          (SELECT COUNT(*) FROM papers) AS pc,
          (SELECT COUNT(*) FROM questions) AS qc,
          COALESCE((SELECT SUM(LENGTH(payload)) FROM questions), 0) AS ql,
          (SELECT COUNT(*) FROM kp_states) AS kc,
          COALESCE((SELECT SUM(LENGTH(payload)) FROM kp_states), 0) AS kl`,
      );
      const s = statRows[0];
      if (!s) return null;
      const mistakeSig = `${s.mc}:${s.mt}:${s.ml}:${s.dc}:${s.dt}:${s.kc}:${s.kl}`;
      const paperSig = `${s.pc}:${s.qc}:${s.ql}`;
      return {
        dataVersion,
        mistakeSig,
        paperSig,
        combined: `${dataVersion}|${mistakeSig}|${paperSig}`,
      };
    } catch {
      return null;
    }
  }

  async reloadMistakesAndKpStates(opts?: { includePapers?: boolean }): Promise<{
    papers: PaperRecord[] | null;
    questions: QuestionBankItem[] | null;
    mistakes: MistakeRecord[];
    deletedMistakes: Record<string, number>;
    kpStates: Record<string, KpMasteryState>;
  } | null> {
    const db = await this.ensureDb();
    if (!db) return null;
    const includePapers = opts?.includePapers ?? true;
    const mRows = await db.select<Array<{ payload: string }>>(
      'SELECT payload FROM mistakes ORDER BY created_at DESC',
    );
    const kpRows = await db.select<Array<{ kp_id: string; payload: string }>>(
      'SELECT kp_id, payload FROM kp_states',
    );
    const kpStates: Record<string, KpMasteryState> = {};
    for (const r of kpRows) {
      kpStates[r.kp_id] = JSON.parse(r.payload) as KpMasteryState;
    }
    const deletedMistakes: Record<string, number> = {};
    try {
      const delRows = await db.select<Array<{ id: string; deleted_at: number }>>(
        'SELECT id, deleted_at FROM deleted_mistakes',
      );
      for (const r of delRows) {
        if (r.id && Number.isFinite(Number(r.deleted_at))) {
          deletedMistakes[r.id] = Number(r.deleted_at);
        }
      }
    } catch {
      // ignore
    }

    let papers: PaperRecord[] | null = null;
    let questions: QuestionBankItem[] | null = null;
    if (includePapers) {
      const paperRows = await db.select<Array<{ payload: string }>>(
        'SELECT payload FROM papers ORDER BY created_at DESC',
      );
      const qRows = await db.select<Array<{ payload: string }>>(
        'SELECT payload FROM questions ORDER BY created_at DESC',
      );
      papers = paperRows.map((r) => JSON.parse(r.payload) as PaperRecord);
      questions = qRows.map((r) => JSON.parse(r.payload) as QuestionBankItem);
    }

    return {
      papers,
      questions,
      mistakes: mRows.map((r) => JSON.parse(r.payload) as MistakeRecord),
      deletedMistakes,
      kpStates,
    };
  }

  async saveChatSession(session: ChatSession): Promise<void> {
    const db = await this.ensureDb();
    if (!db) {
      const snap = this.loadFallback();
      const prev = snap.chatSessions ?? [];
      snap.chatSessions = [session, ...prev.filter((s) => s.id !== session.id)];
      this.saveFallback(snap);
      return;
    }
    await db.execute(
      'INSERT INTO chat_sessions (id, payload, updated_at) VALUES ($1, $2, $3) ON CONFLICT(id) DO UPDATE SET payload = excluded.payload, updated_at = excluded.updated_at',
      [session.id, JSON.stringify(session), session.updatedAt],
    );
  }

  async deleteChatSession(sessionId: string): Promise<void> {
    const db = await this.ensureDb();
    if (!db) {
      const snap = this.loadFallback();
      snap.chatSessions = (snap.chatSessions ?? []).filter((s) => s.id !== sessionId);
      this.saveFallback(snap);
      return;
    }
    await db.execute('DELETE FROM chat_sessions WHERE id = $1', [sessionId]);
  }

  async saveSettings(settings: AppSettingsState): Promise<void> {
    const db = await this.ensureDb();
    if (!db) {
      const snap = this.loadFallback();
      snap.settings = settings;
      this.saveFallback(snap);
      return;
    }
    await db.execute(
      'INSERT INTO kv_store (key, value) VALUES ($1, $2) ON CONFLICT(key) DO UPDATE SET value = excluded.value',
      ['app_settings', JSON.stringify(settings)],
    );
  }

  async savePaperWithQuestions(paper: PaperRecord, questions: QuestionBankItem[]): Promise<void> {
    const db = await this.ensureDb();
    if (!db) {
      const snap = this.loadFallback();
      snap.papers = [paper, ...snap.papers.filter((p) => p.id !== paper.id)];
      snap.questions = [
        ...questions,
        ...snap.questions.filter((q) => q.paperId !== paper.id),
      ];
      this.saveFallback(snap);
      return;
    }
    await db.execute(
      'INSERT INTO papers (id, payload, created_at) VALUES ($1, $2, $3) ON CONFLICT(id) DO UPDATE SET payload = excluded.payload',
      [paper.id, JSON.stringify(paper), paper.createdAt],
    );
    await db.execute('DELETE FROM questions WHERE paper_id = $1', [paper.id]);
    for (let i = 0; i < questions.length; i++) {
      const q = questions[i];
      await db.execute(
        'INSERT INTO questions (id, paper_id, primary_kp_id, payload, created_at) VALUES ($1, $2, $3, $4, $5)',
        [q.id, q.paperId, q.primaryKpId, JSON.stringify(q), paper.createdAt + i],
      );
    }
  }

  async deletePaper(paperId: string): Promise<void> {
    const db = await this.ensureDb();
    if (!db) {
      const snap = this.loadFallback();
      snap.papers = snap.papers.filter((p) => p.id !== paperId);
      snap.questions = snap.questions.filter((q) => q.paperId !== paperId);
      this.saveFallback(snap);
      return;
    }
    await db.execute('DELETE FROM questions WHERE paper_id = $1', [paperId]);
    await db.execute('DELETE FROM papers WHERE id = $1', [paperId]);
  }

  async upsertQuestion(q: QuestionBankItem): Promise<void> {
    const db = await this.ensureDb();
    if (!db) {
      const snap = this.loadFallback();
      const exists = snap.questions.some((x) => x.id === q.id);
      snap.questions = exists
        ? snap.questions.map((x) => (x.id === q.id ? q : x))
        : [q, ...snap.questions];
      this.saveFallback(snap);
      return;
    }
    await db.execute(
      'INSERT INTO questions (id, paper_id, primary_kp_id, payload, created_at) VALUES ($1, $2, $3, $4, $5) ON CONFLICT(id) DO UPDATE SET primary_kp_id = excluded.primary_kp_id, payload = excluded.payload',
      [q.id, q.paperId, q.primaryKpId, JSON.stringify(q), Date.now()],
    );
  }

  async saveMistakeAndUpdateState(
    mistake: MistakeRecord,
    currentKpStates: Record<string, KpMasteryState>,
  ): Promise<Record<string, KpMasteryState>> {
    const now = mistake.createdAt;
    const updatedStates = { ...currentKpStates };

    const affected = [mistake.primaryKpId, ...mistake.secondaryKpIds].filter((id) => KP_MAP[id]);
    for (let idx = 0; idx < affected.length; idx++) {
      const kpId = affected[idx];
      const prev = updatedStates[kpId] ?? createInitialKpState(kpId, now);
      const nextPLearn =
        idx === 0
          ? updateMasteryBKT(prev.pLearn, false, mistake.errorCause)
          : updateMasteryBKT(prev.pLearn, false, 'method_stuck');
      updatedStates[kpId] = {
        ...prev,
        pLearn: nextPLearn,
        mistakeCount: prev.mistakeCount + (idx === 0 ? 1 : 0),
        practiceTotal: prev.practiceTotal + 1,
        stability: Math.max(1, prev.stability * 0.65),
        lastReviewedAt: now,
      };
    }

    const normalizedMistake: MistakeRecord = {
      ...mistake,
      updatedAt: getMistakeContentUpdatedAt(mistake) || now,
    };

    const db = await this.ensureDb();
    if (!db) {
      const snap = this.loadFallback();
      snap.mistakes = [normalizedMistake, ...snap.mistakes.filter((m) => m.id !== normalizedMistake.id)];
      if (snap.deletedMistakes) {
        delete snap.deletedMistakes[normalizedMistake.id];
      }
      snap.kpStates = updatedStates;
      this.saveFallback(snap);
      return updatedStates;
    }

    await db.execute(
      'INSERT INTO mistakes (id, primary_kp_id, payload, created_at) VALUES ($1, $2, $3, $4) ON CONFLICT(id) DO UPDATE SET primary_kp_id = excluded.primary_kp_id, payload = excluded.payload',
      [
        normalizedMistake.id,
        normalizedMistake.primaryKpId,
        JSON.stringify(normalizedMistake),
        normalizedMistake.createdAt,
      ],
    );
    await db.execute('DELETE FROM deleted_mistakes WHERE id = $1', [normalizedMistake.id]);
    for (const kpId of affected) {
      await db.execute(
        'INSERT INTO kp_states (kp_id, payload) VALUES ($1, $2) ON CONFLICT(kp_id) DO UPDATE SET payload = excluded.payload',
        [kpId, JSON.stringify(updatedStates[kpId])],
      );
    }
    return updatedStates;
  }

  async reviewMistakeFsrs(
    mistake: MistakeRecord,
    rating: FsrsRating,
    currentKpStates: Record<string, KpMasteryState>,
  ): Promise<{ mistake: MistakeRecord; kpStates: Record<string, KpMasteryState> }> {
    const now = Date.now();
    const nextFsrs = reviewFsrsCard(mistake.fsrs, rating, now);
    const updatedMistake: MistakeRecord = {
      ...mistake,
      fsrs: nextFsrs,
      mastered: rating >= 3 && nextFsrs.stability >= 8,
    };

    const updatedStates = { ...currentKpStates };
    const prevKp = updatedStates[mistake.primaryKpId] ?? createInitialKpState(mistake.primaryKpId, now);
    const isCorrect = rating >= 3;
    updatedStates[mistake.primaryKpId] = {
      ...prevKp,
      pLearn: updateMasteryBKT(prevKp.pLearn, isCorrect, isCorrect ? undefined : mistake.errorCause),
      practiceCorrect: prevKp.practiceCorrect + (isCorrect ? 1 : 0),
      practiceTotal: prevKp.practiceTotal + 1,
      stability: nextFsrs.stability,
      lastReviewedAt: now,
    };

    const db = await this.ensureDb();
    if (!db) {
      const snap = this.loadFallback();
      snap.mistakes = snap.mistakes.map((m) => (m.id === updatedMistake.id ? updatedMistake : m));
      snap.kpStates = updatedStates;
      this.saveFallback(snap);
      return { mistake: updatedMistake, kpStates: updatedStates };
    }

    await db.execute('UPDATE mistakes SET payload = $1 WHERE id = $2', [
      JSON.stringify(updatedMistake),
      updatedMistake.id,
    ]);
    await db.execute(
      'INSERT INTO kp_states (kp_id, payload) VALUES ($1, $2) ON CONFLICT(kp_id) DO UPDATE SET payload = excluded.payload',
      [mistake.primaryKpId, JSON.stringify(updatedStates[mistake.primaryKpId])],
    );
    return { mistake: updatedMistake, kpStates: updatedStates };
  }

  async deleteMistake(id: string): Promise<number> {
    const deletedAt = Date.now();
    const db = await this.ensureDb();
    if (!db) {
      const snap = this.loadFallback();
      snap.mistakes = snap.mistakes.filter((m) => m.id !== id);
      snap.questions = snap.questions.filter((q) => q.id !== `q_from_${id}`);
      snap.deletedMistakes = { ...(snap.deletedMistakes ?? {}), [id]: deletedAt };
      this.saveFallback(snap);
      return deletedAt;
    }
    await db.execute('DELETE FROM mistakes WHERE id = $1', [id]);
    await db.execute('DELETE FROM questions WHERE id = $1', [`q_from_${id}`]);
    await db.execute(
      'INSERT INTO deleted_mistakes (id, deleted_at) VALUES ($1, $2) ON CONFLICT(id) DO UPDATE SET deleted_at = MAX(deleted_mistakes.deleted_at, excluded.deleted_at)',
      [id, deletedAt],
    );
    return deletedAt;
  }

  async updateMistake(mistake: MistakeRecord): Promise<MistakeRecord> {
    const prevUpdated = getMistakeContentUpdatedAt(mistake);
    const nextMistake: MistakeRecord = {
      ...mistake,
      updatedAt: Math.max(Date.now(), prevUpdated + 1),
    };
    const db = await this.ensureDb();
    if (!db) {
      const snap = this.loadFallback();
      snap.mistakes = snap.mistakes.map((m) => (m.id === nextMistake.id ? nextMistake : m));
      if (snap.deletedMistakes) {
        delete snap.deletedMistakes[nextMistake.id];
      }
      this.saveFallback(snap);
      return nextMistake;
    }
    await db.execute('UPDATE mistakes SET primary_kp_id = $1, payload = $2 WHERE id = $3', [
      nextMistake.primaryKpId,
      JSON.stringify(nextMistake),
      nextMistake.id,
    ]);
    await db.execute('DELETE FROM deleted_mistakes WHERE id = $1', [nextMistake.id]);
    return nextMistake;
  }

  /**
   * 增量应用局域网双向同步结果，仅针对变动错题、删除墓碑与知识点状态落库，不干扰试卷库与对话历史。
   */
  async applyLanMistakeSyncDelta(params: {
    upsertMistakes: MistakeRecord[];
    deleteMistakeIds: string[];
    deletedMistakes: Record<string, number>;
    kpStates?: Record<string, KpMasteryState>;
  }): Promise<void> {
    const { upsertMistakes, deleteMistakeIds, deletedMistakes, kpStates } = params;
    const db = await this.ensureDb();
    if (!db) {
      const snap = this.loadFallback();
      const map = new Map<string, MistakeRecord>();
      for (const m of snap.mistakes) map.set(m.id, m);
      for (const m of upsertMistakes) map.set(m.id, m);
      for (const delId of deleteMistakeIds) map.delete(delId);
      const delSet = new Set(deleteMistakeIds);
      snap.mistakes = Array.from(map.values()).sort((a, b) => b.createdAt - a.createdAt);
      snap.questions = snap.questions.filter((q) => {
        if (!q.id.startsWith('q_from_')) return true;
        return !delSet.has(q.id.slice('q_from_'.length));
      });
      snap.deletedMistakes = sanitizeDeletedMistakesMap(deletedMistakes);
      if (kpStates) {
        snap.kpStates = { ...snap.kpStates, ...kpStates };
      }
      this.saveFallback(snap);
      return;
    }

    for (const m of upsertMistakes) {
      const normalized: MistakeRecord = {
        ...m,
        updatedAt: getMistakeContentUpdatedAt(m) || m.createdAt || Date.now(),
      };
      await db.execute(
        'INSERT INTO mistakes (id, primary_kp_id, payload, created_at) VALUES ($1, $2, $3, $4) ON CONFLICT(id) DO UPDATE SET primary_kp_id = excluded.primary_kp_id, payload = excluded.payload',
        [normalized.id, normalized.primaryKpId, JSON.stringify(normalized), normalized.createdAt],
      );
      await db.execute('DELETE FROM deleted_mistakes WHERE id = $1', [normalized.id]);
    }

    for (const delId of deleteMistakeIds) {
      await db.execute('DELETE FROM mistakes WHERE id = $1', [delId]);
      await db.execute('DELETE FROM questions WHERE id = $1', [`q_from_${delId}`]);
    }

    const sanitizedDel = sanitizeDeletedMistakesMap(deletedMistakes);
    for (const [delId, delAt] of Object.entries(sanitizedDel)) {
      await db.execute(
        'INSERT INTO deleted_mistakes (id, deleted_at) VALUES ($1, $2) ON CONFLICT(id) DO UPDATE SET deleted_at = MAX(deleted_mistakes.deleted_at, excluded.deleted_at)',
        [delId, delAt],
      );
    }

    if (kpStates) {
      for (const [kpId, st] of Object.entries(kpStates)) {
        await db.execute(
          'INSERT INTO kp_states (kp_id, payload) VALUES ($1, $2) ON CONFLICT(kp_id) DO UPDATE SET payload = excluded.payload',
          [kpId, JSON.stringify(st)],
        );
      }
    }
  }

  async savePracticeSet(ps: PracticeSetRecord): Promise<void> {
    const db = await this.ensureDb();
    if (!db) {
      const snap = this.loadFallback();
      snap.practiceSets = [ps, ...snap.practiceSets.filter((p) => p.id !== ps.id)];
      this.saveFallback(snap);
      return;
    }
    await db.execute(
      'INSERT INTO practice_sets (id, payload, created_at) VALUES ($1, $2, $3) ON CONFLICT(id) DO UPDATE SET payload = excluded.payload',
      [ps.id, JSON.stringify(ps), ps.createdAt],
    );
  }

  async deletePracticeSet(practiceSetId: string): Promise<void> {
    const db = await this.ensureDb();
    if (!db) {
      const snap = this.loadFallback();
      snap.practiceSets = snap.practiceSets.filter((p) => p.id !== practiceSetId);
      this.saveFallback(snap);
      return;
    }
    await db.execute('DELETE FROM practice_sets WHERE id = $1', [practiceSetId]);
  }

  async restoreSnapshot(snapshot: AppSnapshot): Promise<void> {
    const db = await this.ensureDb();
    if (!db) {
      this.saveFallback(snapshot);
      return;
    }
    await db.execute('DELETE FROM papers');
    await db.execute('DELETE FROM questions');
    await db.execute('DELETE FROM mistakes');
    await db.execute('DELETE FROM kp_states');
    await db.execute('DELETE FROM practice_sets');
    try {
      await db.execute('DELETE FROM chat_sessions');
    } catch {
      // ignore if table absent on older db
    }
    try {
      await db.execute('DELETE FROM deleted_mistakes');
    } catch {
      // ignore if table absent on older db
    }

    await this.saveSettings(snapshot.settings);
    for (const p of snapshot.papers) {
      const qs = snapshot.questions.filter((q) => q.paperId === p.id);
      await this.savePaperWithQuestions(p, qs);
    }
    // 补充可能不属于已列试卷的散题
    const linkedPaperIds = new Set(snapshot.papers.map((p) => p.id));
    for (const q of snapshot.questions.filter((x) => !linkedPaperIds.has(x.paperId))) {
      await this.upsertQuestion(q);
    }
    for (const m of snapshot.mistakes) {
      await db.execute(
        'INSERT INTO mistakes (id, primary_kp_id, payload, created_at) VALUES ($1, $2, $3, $4)',
        [m.id, m.primaryKpId, JSON.stringify(m), m.createdAt],
      );
    }
    for (const kp of KNOWLEDGE_POINTS) {
      if (snapshot.kpStates[kp.id]) {
        await db.execute(
          'INSERT INTO kp_states (kp_id, payload) VALUES ($1, $2)',
          [kp.id, JSON.stringify(snapshot.kpStates[kp.id])],
        );
      }
    }
    for (const ps of snapshot.practiceSets) {
      await this.savePracticeSet(ps);
    }
    for (const cs of snapshot.chatSessions ?? []) {
      await this.saveChatSession(cs);
    }
    for (const [delId, delAt] of Object.entries(sanitizeDeletedMistakesMap(snapshot.deletedMistakes))) {
      await db.execute(
        'INSERT INTO deleted_mistakes (id, deleted_at) VALUES ($1, $2) ON CONFLICT(id) DO UPDATE SET deleted_at = MAX(deleted_mistakes.deleted_at, excluded.deleted_at)',
        [delId, delAt],
      );
    }
  }

  async mergeSnapshot(
    local: AppSnapshot,
    incoming: Partial<AppSnapshot>,
    options: MergeSnapshotOptions = {},
  ): Promise<{ merged: AppSnapshot; summary: MergeSummary }> {
    const { merged, summary } = mergeSnapshots(local, incoming, options);
    await this.restoreSnapshot(merged);
    return { merged, summary };
  }

  private getLocalStorageSafe(): Storage | null {
    if (typeof window !== 'undefined' && window.localStorage) {
      return window.localStorage;
    }
    if (typeof localStorage !== 'undefined') {
      return localStorage;
    }
    return null;
  }

  private runPendingQueueOp<T>(op: () => Promise<T>): Promise<T> {
    const next = this.pendingQueueWriteChain.then(op, op);
    this.pendingQueueWriteChain = next.then(
      () => undefined,
      () => undefined,
    );
    return next;
  }

  private normalizePendingQueueJob(raw: unknown): AnalysisQueueJob | null {
    if (!raw || typeof raw !== 'object') return null;
    const obj = raw as Partial<AnalysisQueueJob>;
    if (typeof obj.id !== 'string' || !obj.id.trim()) return null;
    const hasError = typeof obj.errorMsg === 'string' && obj.errorMsg.trim().length > 0;
    return {
      ...(obj as AnalysisQueueJob),
      status: 'waiting',
      startedAt: undefined,
      finishedAt: undefined,
      progressText: hasError
        ? obj.progressText || '发送失败 · 已保留本地等待重发'
        : obj.status === 'waiting' && obj.progressText
          ? obj.progressText
          : '已暂存等待发送（可在队列页面调序后点击开始发送解析）',
    };
  }

  /**
   * 独立读取本地暂存待发送队列（不混入 AppSnapshot，避免大图片 base64 污染跨端同步包）。
   */
  async loadPendingQueueJobs(): Promise<AnalysisQueueJob[]> {
    await this.pendingQueueWriteChain.catch(() => undefined);
    const db = await this.ensureDb();
    if (!db) {
      const ls = this.getLocalStorageSafe();
      if (!ls) return [];
      try {
        const raw = ls.getItem(PENDING_QUEUE_FALLBACK_KEY);
        if (!raw) return [];
        const parsed = JSON.parse(raw);
        if (!Array.isArray(parsed)) return [];
        const result: AnalysisQueueJob[] = [];
        for (const item of parsed) {
          const norm = this.normalizePendingQueueJob(item);
          if (norm) result.push(norm);
        }
        return result;
      } catch {
        return [];
      }
    }

    const rows = await db.select<Array<{ payload: string }>>(
      'SELECT payload FROM pending_queue_jobs ORDER BY sort_order ASC, created_at ASC',
    );
    const result: AnalysisQueueJob[] = [];
    for (const r of rows) {
      try {
        const parsed = JSON.parse(r.payload);
        const norm = this.normalizePendingQueueJob(parsed);
        if (norm) result.push(norm);
      } catch {
        // 忽略单条损坏的暂存 JSON，防止启动崩溃
      }
    }
    return result;
  }

  /**
   * 串行覆盖持久化暂存待发送队列（含顺序索引 sort_order）。
   */
  async savePendingQueueJobs(jobs: AnalysisQueueJob[]): Promise<void> {
    const candidates = jobs.filter(
      (j) =>
        j.status === 'waiting' ||
        (Boolean(j.persistedPending) &&
          (j.status === 'queued' || j.status === 'running' || j.status === 'failed')),
    );
    const seen = new Set<string>();
    const toPersist: AnalysisQueueJob[] = [];
    for (const j of candidates) {
      if (!j?.id || seen.has(j.id)) continue;
      seen.add(j.id);
      toPersist.push(j);
    }

    await this.runPendingQueueOp(async () => {
      const db = await this.ensureDb();
      if (!db) {
        const ls = this.getLocalStorageSafe();
        if (!ls) return;
        try {
          if (toPersist.length === 0) {
            ls.removeItem(PENDING_QUEUE_FALLBACK_KEY);
          } else {
            ls.setItem(PENDING_QUEUE_FALLBACK_KEY, JSON.stringify(toPersist));
          }
        } catch {
          // ignore quota errors
        }
        return;
      }

      await db.execute('DELETE FROM pending_queue_jobs');
      for (let i = 0; i < toPersist.length; i += 1) {
        const job = toPersist[i];
        await db.execute(
          'INSERT INTO pending_queue_jobs (id, sort_order, payload, created_at) VALUES ($1, $2, $3, $4)',
          [job.id, i, JSON.stringify(job), job.createdAt || Date.now()],
        );
      }
    });
  }

  /**
   * 从本地暂存队列移除指定任务。
   */
  async deletePendingQueueJob(jobId: string): Promise<void> {
    if (!jobId) return;
    await this.runPendingQueueOp(async () => {
      const db = await this.ensureDb();
      if (!db) {
        const ls = this.getLocalStorageSafe();
        if (!ls) return;
        try {
          const raw = ls.getItem(PENDING_QUEUE_FALLBACK_KEY);
          if (!raw) return;
          const parsed = JSON.parse(raw);
          if (!Array.isArray(parsed)) {
            ls.removeItem(PENDING_QUEUE_FALLBACK_KEY);
            return;
          }
          const remaining = parsed.filter(
            (item) =>
              item && typeof item === 'object' && (item as { id?: unknown }).id !== jobId,
          );
          if (remaining.length === 0) {
            ls.removeItem(PENDING_QUEUE_FALLBACK_KEY);
          } else {
            ls.setItem(PENDING_QUEUE_FALLBACK_KEY, JSON.stringify(remaining));
          }
        } catch {
          // ignore
        }
        return;
      }
      await db.execute('DELETE FROM pending_queue_jobs WHERE id = $1', [jobId]);
    });
  }
}

export const repository = new MathRepository();

export function buildNewMistakeRecord(input: {
  title: string;
  rawImageDataUrl?: string;
  rawImageDataUrls?: string[];
  stemLatex: string;
  qType: 'fill_blank' | 'single_choice' | 'solution';
  primaryKpId: string;
  secondaryKpIds: string[];
  thoughtTags: string[];
  difficulty: number;
  errorCause: ErrorCauseType;
  handwritingDiagnosis: string;
  shanghaiSolutionMd: string;
  finalAnswer: string;
  verificationStatus: 'verified' | 'mismatch' | 'skipped';
  verificationNote: string;
  codeLogs?: Array<{ kind: string; content: string }>;
  diagram: MistakeDiagram;
}): MistakeRecord {
  const now = Date.now();
  const normalizedImages =
    input.rawImageDataUrls && input.rawImageDataUrls.length > 0
      ? Array.from(new Set(input.rawImageDataUrls.filter(Boolean)))
      : input.rawImageDataUrl
        ? [input.rawImageDataUrl]
        : [];
  return {
    ...input,
    rawImageDataUrl: input.rawImageDataUrl || normalizedImages[0],
    rawImageDataUrls: normalizedImages.length > 0 ? normalizedImages : undefined,
    id: `m_${now}_${Math.random().toString(36).slice(2, 7)}`,
    fsrs: initFsrsCard(Math.min(10, Math.max(1, input.difficulty * 2 - 1)), now),
    mastered: false,
    createdAt: now,
    updatedAt: now,
  };
}
