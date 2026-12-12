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
  mergedKpCount: number;
  addedPracticeSets: number;
  autoSyncedBankCount: number;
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

function mergeTwoMistakes(local: MistakeRecord, inc: MistakeRecord): MistakeRecord {
  const localReps = local.fsrs?.reps ?? 0;
  const incReps = inc.fsrs?.reps ?? 0;
  const localReviewAt = local.fsrs?.lastReviewAt ?? 0;
  const incReviewAt = inc.fsrs?.lastReviewAt ?? 0;
  const preferIncFsrs =
    incReviewAt > localReviewAt || (incReviewAt === localReviewAt && incReps > localReps);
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
    fsrs: preferIncFsrs ? inc.fsrs : local.fsrs,
    mastered: preferIncFsrs ? inc.mastered : local.mastered,
    createdAt: Math.min(local.createdAt || Date.now(), inc.createdAt || Date.now()),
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

  // 3. 合并错题本（先按 id，次按 primaryKpId + 题干指纹）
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

class MathRepository {
  private db: Database | null = null;
  private initPromise: Promise<void> | null = null;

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

    const kpStates: Record<string, KpMasteryState> = {};
    for (const r of kpRows) {
      kpStates[r.kp_id] = JSON.parse(r.payload) as KpMasteryState;
    }

    return {
      settings,
      papers: paperRows.map((r) => JSON.parse(r.payload) as PaperRecord),
      questions: qRows.map((r) => JSON.parse(r.payload) as QuestionBankItem),
      mistakes: mRows.map((r) => JSON.parse(r.payload) as MistakeRecord),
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
          (SELECT COUNT(*) FROM papers) AS pc,
          (SELECT COUNT(*) FROM questions) AS qc,
          COALESCE((SELECT SUM(LENGTH(payload)) FROM questions), 0) AS ql,
          (SELECT COUNT(*) FROM kp_states) AS kc,
          COALESCE((SELECT SUM(LENGTH(payload)) FROM kp_states), 0) AS kl`,
      );
      const s = statRows[0];
      if (!s) return null;
      const mistakeSig = `${s.mc}:${s.mt}:${s.ml}:${s.kc}:${s.kl}`;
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

    const db = await this.ensureDb();
    if (!db) {
      const snap = this.loadFallback();
      snap.mistakes = [mistake, ...snap.mistakes.filter((m) => m.id !== mistake.id)];
      snap.kpStates = updatedStates;
      this.saveFallback(snap);
      return updatedStates;
    }

    await db.execute(
      'INSERT INTO mistakes (id, primary_kp_id, payload, created_at) VALUES ($1, $2, $3, $4) ON CONFLICT(id) DO UPDATE SET payload = excluded.payload',
      [mistake.id, mistake.primaryKpId, JSON.stringify(mistake), mistake.createdAt],
    );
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

  async deleteMistake(id: string): Promise<void> {
    const db = await this.ensureDb();
    if (!db) {
      const snap = this.loadFallback();
      snap.mistakes = snap.mistakes.filter((m) => m.id !== id);
      this.saveFallback(snap);
      return;
    }
    await db.execute('DELETE FROM mistakes WHERE id = $1', [id]);
  }

  async updateMistake(mistake: MistakeRecord): Promise<void> {
    const db = await this.ensureDb();
    if (!db) {
      const snap = this.loadFallback();
      snap.mistakes = snap.mistakes.map((m) => (m.id === mistake.id ? mistake : m));
      this.saveFallback(snap);
      return;
    }
    await db.execute('UPDATE mistakes SET primary_kp_id = $1, payload = $2 WHERE id = $3', [
      mistake.primaryKpId,
      JSON.stringify(mistake),
      mistake.id,
    ]);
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
  };
}
