import { invoke } from '@tauri-apps/api/core';
import { listen } from '@tauri-apps/api/event';
import { isValidKpId, KNOWLEDGE_POINTS } from '../data/shanghaiTaxonomy';
import { isAndroidApp } from '../utils/platform';

export type AiMode = 'api' | 'deepseek' | 'antigravity' | 'clipboard';
export type AiProviderId = 'api' | 'deepseek' | 'antigravity';
export type MistakeProviderId = AiProviderId | 'clipboard';
export type GeminiThinkingLevel = 'low' | 'medium' | 'high' | 'xhigh';
export type DeepSeekReasoningEffort = 'none' | 'low' | 'high' | 'max';

export interface AgyModelInfo {
  modelId: string;
  name: string;
}

export interface UnifiedModelSelection {
  provider: AiProviderId;
  model: string;
  effort: string;
}

export interface MistakeAnalyzeSelection {
  provider: MistakeProviderId;
  model: string;
  effort: string;
}

export interface VariantAdaptConfig {
  provider: MistakeProviderId;
  model: string;
  effort: string;
  /** 生成变式后是否另起独立上下文重做并校验答案一致性 */
  enableIndependentVerify: boolean;
  /** Gemini API 通道是否启用云端 Python 沙盒代码验算 */
  enableCodeExecution: boolean;
}

export interface AiSettings {
  mode: AiMode;
  apiKey: string;
  model: string;
  proxyUrl: string;
  enableCodeExecution: boolean;
  geminiThinkingLevel?: 'high' | 'xhigh';
  confirmStemBeforeSolve?: boolean;
  deepseekApiKey?: string;
  deepseekModel?: string;
  deepseekBaseUrl?: string;
  deepseekThinking?: boolean;
  deepseekReasoningEffort?: DeepSeekReasoningEffort;
  antigravityHost?: string;
  antigravityToken?: string;
  antigravityModelsCache?: AgyModelInfo[];
  lastMistakeSelection?: MistakeAnalyzeSelection;
  lastChatSelection?: UnifiedModelSelection;
  /** 「组卷」板块 AI 同构变式改编专用模型与验算配置 */
  variantConfig?: VariantAdaptConfig;
  /** 仅手机端：开启后入队先暂存本地不自动发送解析，需在队列页手动点击开始发送 */
  queueHoldMode?: boolean;
}

export function modelSupportsXHigh(model: string): boolean {
  const m = (model || '').trim().toLowerCase();
  return m === 'gemini-4-hydrogen' || m === 'gemini-4-neon';
}

export function resolveEffectiveThinkingLevel(
  model: string,
  requested?: GeminiThinkingLevel,
): GeminiThinkingLevel {
  const level = requested ?? 'high';
  if (level === 'xhigh' && !modelSupportsXHigh(model)) {
    return 'high';
  }
  return level;
}

export function resolveDeepSeekReasoningEffort(
  effort?: string,
  legacyEnableThinking?: boolean,
): DeepSeekReasoningEffort {
  if (effort) {
    const norm = effort.trim().toLowerCase();
    if (norm === 'none' || norm === 'off' || norm === 'disabled') return 'none';
    if (norm === 'low' || norm === 'minimal') return 'low';
    if (norm === 'max' || norm === 'ultra') return 'max';
    return 'high';
  }
  return legacyEnableThinking === false ? 'none' : 'high';
}

export function hasDeepSeekKey(settings: Pick<AiSettings, 'deepseekApiKey'>): boolean {
  return Boolean((settings.deepseekApiKey ?? '').trim());
}

export function isDesktopLocalAgySupported(): boolean {
  return isTauriRuntime() && !isAndroidApp();
}

export function hasAntigravityConfig(
  settings: Pick<AiSettings, 'antigravityHost' | 'antigravityToken'>,
): boolean {
  if (isDesktopLocalAgySupported()) {
    return true;
  }
  return Boolean((settings.antigravityHost ?? '').trim() && (settings.antigravityToken ?? '').trim());
}

export const GEMINI_MODELS = [
  { id: 'gemini-4-hydrogen', label: 'Gemini 4 Hydrogen · 推荐 / 免费可用', freeTier: true },
  { id: 'gemini-3.8-flash', label: 'Gemini 3.8 Flash · 快速多模态', freeTier: true },
  { id: 'gemini-3.5-flash-lite', label: 'Gemini 3.5 Flash-Lite · 高并发极速', freeTier: true },
  { id: 'gemini-4-argon', label: 'Gemini 4 Argon · 高阶推理', freeTier: false },
  { id: 'gemini-4-neon', label: 'Gemini 4 Neon · 旗舰长推理', freeTier: false },
  { id: 'gemini-4-carbon', label: 'Gemini 4 Carbon · 深度数学证明', freeTier: false },
] as const;

export const DEEPSEEK_MODELS = [
  { id: 'deepseek-flash', label: 'DeepSeek-V4.1-Flash · 原生识图与思考' },
  { id: 'deepseek-v4-pro', label: 'DeepSeek-V4-Pro · 纯文本深度推理' },
] as const;

export const DEEPSEEK_EFFORTS: Array<{
  id: DeepSeekReasoningEffort;
  label: string;
  shortLabel: string;
  hint: string;
}> = [
  { id: 'none', label: '关闭思考 (none)', shortLabel: '无思考', hint: '关闭思维链直出，响应最快' },
  { id: 'low', label: '低思考 (low)', shortLabel: 'Low', hint: '轻量推理，兼顾速度与基础精度' },
  { id: 'high', label: '高思考 (high)', shortLabel: 'High', hint: '默认推荐，完整推导与边界检查' },
  { id: 'max', label: '极限思考 (max)', shortLabel: 'Max', hint: '超长深度思考，攻坚复杂压轴题' },
];

export const DEFAULT_AGY_MODELS_FALLBACK: AgyModelInfo[] = [
  { modelId: 'gemini-4-hydrogen-high', name: 'Gemini 4 Hydrogen (High)' },
  { modelId: 'gemini-4-hydrogen-xhigh', name: 'Gemini 4 Hydrogen (XHigh)' },
  { modelId: 'gemini-4-hydrogen-medium', name: 'Gemini 4 Hydrogen (Medium)' },
  { modelId: 'gemini-4-hydrogen-low', name: 'Gemini 4 Hydrogen (Low)' },
  { modelId: 'gemini-4-neon-high', name: 'Gemini 4 Neon (High)' },
  { modelId: 'gemini-4-neon-xhigh', name: 'Gemini 4 Neon (XHigh)' },
  { modelId: 'gemini-4-neon-medium', name: 'Gemini 4 Neon (Medium)' },
  { modelId: 'gemini-4-neon-low', name: 'Gemini 4 Neon (Low)' },
  { modelId: 'gemini-4-carbon-high', name: 'Gemini 4 Carbon (High)' },
  { modelId: 'gemini-4-carbon-medium', name: 'Gemini 4 Carbon (Medium)' },
  { modelId: 'gemini-4-carbon-low', name: 'Gemini 4 Carbon (Low)' },
  { modelId: 'claude-sonnet-5-5-high', name: 'Claude Sonnet 5.5 (High)' },
  { modelId: 'claude-sonnet-5-5-medium', name: 'Claude Sonnet 5.5 (Medium)' },
  { modelId: 'claude-sonnet-5-5-low', name: 'Claude Sonnet 5.5 (Low)' },
  { modelId: 'claude-opus-5-5-high', name: 'Claude Opus 5.5 (High)' },
  { modelId: 'claude-opus-5-5-medium', name: 'Claude Opus 5.5 (Medium)' },
  { modelId: 'claude-opus-5-5-low', name: 'Claude Opus 5.5 (Low)' },
];

export interface EffortOptionItem {
  id: string;
  label: string;
  shortLabel: string;
  hint?: string;
}

export interface ModelOptionItem {
  id: string;
  label: string;
  hint?: string;
  efforts: EffortOptionItem[];
}

export interface ProviderCatalogEntry {
  id: MistakeProviderId;
  label: string;
  subtitle: string;
  configured: boolean;
  models: ModelOptionItem[];
}

const EFFORT_LABELS: Record<string, { label: string; shortLabel: string }> = {
  low: { label: 'Low · 快速思考', shortLabel: 'Low' },
  medium: { label: 'Medium · 均衡思考', shortLabel: 'Medium' },
  high: { label: 'High · 深度思考', shortLabel: 'High' },
  xhigh: { label: 'XHigh · 极限深度', shortLabel: 'XHigh' },
  max: { label: 'Max · 极限思考', shortLabel: 'Max' },
  none: { label: '关闭思考', shortLabel: '无思考' },
  default: { label: '标准默认', shortLabel: '标准' },
};

const EFFORT_ORDER = ['none', 'low', 'medium', 'high', 'xhigh', 'max', 'default'];
const AGY_MODEL_PRIORITY = [
  'gemini-4-hydrogen',
  'gemini-4-neon',
  'gemini-4-carbon',
  'claude-sonnet-5-5',
  'claude-opus-5-5',
];

/**
 * 构建三级模型目录：提供商 -> 模型类型 -> 合法思考强度列表。
 */
export function getProviderCatalog(
  settings: Pick<
    AiSettings,
    'apiKey' | 'deepseekApiKey' | 'antigravityHost' | 'antigravityToken' | 'antigravityModelsCache'
  >,
  includeClipboard = false,
): ProviderCatalogEntry[] {
  const geminiModels: ModelOptionItem[] = GEMINI_MODELS.map((m) => {
    const efforts: EffortOptionItem[] = modelSupportsXHigh(m.id)
      ? [
          { id: 'low', ...EFFORT_LABELS.low },
          { id: 'medium', ...EFFORT_LABELS.medium },
          { id: 'high', ...EFFORT_LABELS.high },
          { id: 'xhigh', ...EFFORT_LABELS.xhigh },
        ]
      : [
          { id: 'low', ...EFFORT_LABELS.low },
          { id: 'medium', ...EFFORT_LABELS.medium },
          { id: 'high', ...EFFORT_LABELS.high },
        ];
    const [shortName, tag] = m.label.split(' · ');
    return {
      id: m.id,
      label: shortName,
      hint: tag || (m.freeTier ? '免费额度可用' : '需付费账号'),
      efforts,
    };
  });

  const deepseekModels: ModelOptionItem[] = DEEPSEEK_MODELS.map((m) => {
    const [shortName, tag] = m.label.split(' · ');
    return {
      id: m.id,
      label: shortName,
      hint: tag,
      efforts: DEEPSEEK_EFFORTS.map((e) => ({
        id: e.id,
        label: e.label,
        shortLabel: e.shortLabel,
        hint: e.hint,
      })),
    };
  });

  const rawAgyList =
    settings.antigravityModelsCache && settings.antigravityModelsCache.length > 0
      ? settings.antigravityModelsCache
      : DEFAULT_AGY_MODELS_FALLBACK;

  const groupedAgy = new Map<
    string,
    { id: string; label: string; effortsMap: Map<string, EffortOptionItem> }
  >();
  for (const item of rawAgyList) {
    const match = item.modelId.match(/^(.*)-(low|medium|high|xhigh)$/i);
    if (match) {
      const baseId = match[1];
      const eff = match[2].toLowerCase();
      const baseName = item.name.replace(/\s*\((Low|Medium|High|XHigh)\)\s*$/i, '').trim() || baseId;
      let grp = groupedAgy.get(baseId);
      if (!grp) {
        grp = { id: baseId, label: baseName, effortsMap: new Map() };
        groupedAgy.set(baseId, grp);
      }
      grp.effortsMap.set(eff, {
        id: eff,
        ...(EFFORT_LABELS[eff] || { label: eff, shortLabel: eff }),
      });
    } else {
      let grp = groupedAgy.get(item.modelId);
      if (!grp) {
        grp = { id: item.modelId, label: item.name || item.modelId, effortsMap: new Map() };
        groupedAgy.set(item.modelId, grp);
      }
      grp.effortsMap.set('default', { id: 'default', ...EFFORT_LABELS.default });
    }
  }

  const agyModels: ModelOptionItem[] = Array.from(groupedAgy.values())
    .sort((a, b) => {
      const ia = AGY_MODEL_PRIORITY.indexOf(a.id);
      const ib = AGY_MODEL_PRIORITY.indexOf(b.id);
      if (ia !== -1 && ib !== -1) return ia - ib;
      if (ia !== -1) return -1;
      if (ib !== -1) return 1;
      return a.label.localeCompare(b.label);
    })
    .map((g) => ({
      id: g.id,
      label: g.label,
      efforts: Array.from(g.effortsMap.values()).sort(
        (a, b) => EFFORT_ORDER.indexOf(a.id) - EFFORT_ORDER.indexOf(b.id),
      ),
    }));

  const entries: ProviderCatalogEntry[] = [
    {
      id: 'api',
      label: 'Gemini API',
      subtitle: '直连 Google Interactions API',
      configured: Boolean(settings.apiKey.trim()),
      models: geminiModels,
    },
    {
      id: 'deepseek',
      label: 'DeepSeek API',
      subtitle: 'V4 原生多图与四档思考强度',
      configured: hasDeepSeekKey(settings),
      models: deepseekModels,
    },
    {
      id: 'antigravity',
      label: isDesktopLocalAgySupported() ? 'Antigravity 本机服务' : 'Antigravity 电脑端',
      subtitle: isDesktopLocalAgySupported()
        ? '自动直连本机 ACP/MCP 沙盒服务 · 无需填写回环地址'
        : '家庭局域网免流量额度共享 · ACP 沙盒隔离',
      configured: hasAntigravityConfig(settings),
      models: agyModels,
    },
  ];

  if (includeClipboard) {
    entries.push({
      id: 'clipboard',
      label: '半自动剪贴板',
      subtitle: '零成本复制 Prompt 后回填 JSON',
      configured: true,
      models: [
        {
          id: 'clipboard',
          label: '剪贴板桥接',
          hint: '适用任意网页/手机端 AI',
          efforts: [{ id: 'default', label: '标准默认', shortLabel: '手动' }],
        },
      ],
    });
  }

  return entries;
}

/**
 * 将 Antigravity 基础模型 ID + 思考强度组合为真实的 `agy acp` modelId。
 */
export function buildAgyModelId(
  baseModel: string,
  effort: string,
  availableModels?: AgyModelInfo[],
): string {
  const list =
    availableModels && availableModels.length > 0 ? availableModels : DEFAULT_AGY_MODELS_FALLBACK;
  if (!effort || effort === 'default') {
    const exact = list.find((m) => m.modelId === baseModel);
    if (exact) return exact.modelId;
    const withHigh = list.find((m) => m.modelId === `${baseModel}-high`);
    if (withHigh) return withHigh.modelId;
    return baseModel;
  }
  const combined = `${baseModel}-${effort}`.toLowerCase();
  const matched = list.find((m) => m.modelId.toLowerCase() === combined);
  if (matched) return matched.modelId;
  const exact = list.find((m) => m.modelId === baseModel);
  if (exact) return exact.modelId;
  return `${baseModel}-${effort}`;
}

export function formatSelectionSummary(sel: MistakeAnalyzeSelection | UnifiedModelSelection): {
  providerLabel: string;
  modelLabel: string;
  effortLabel: string;
  fullText: string;
} {
  if (sel.provider === 'clipboard') {
    return {
      providerLabel: '剪贴板',
      modelLabel: '剪贴板模式',
      effortLabel: '手动',
      fullText: '剪贴板桥接',
    };
  }
  const providerLabel =
    sel.provider === 'antigravity'
      ? 'Antigravity'
      : sel.provider === 'deepseek'
        ? 'DeepSeek'
        : 'Gemini';

  let modelLabel = sel.model;
  const matchedG = GEMINI_MODELS.find((m) => m.id === sel.model);
  if (matchedG) modelLabel = matchedG.label.split(' · ')[0];
  const matchedD = DEEPSEEK_MODELS.find((m) => m.id === sel.model);
  if (matchedD) modelLabel = matchedD.label.split(' · ')[0];
  if (sel.provider === 'antigravity') {
    const found = DEFAULT_AGY_MODELS_FALLBACK.find(
      (m) => m.modelId.startsWith(`${sel.model}-`) || m.modelId === sel.model,
    );
    if (found) {
      modelLabel = found.name.replace(/\s*\((Low|Medium|High|XHigh)\)\s*$/i, '').trim();
    }
  }

  const effortLabel = EFFORT_LABELS[sel.effort]?.shortLabel || sel.effort || 'High';
  return {
    providerLabel,
    modelLabel,
    effortLabel,
    fullText: `${providerLabel} · ${modelLabel} · ${effortLabel}`,
  };
}

/**
 * 归一化选择项，确保 provider / model / effort 严格匹配目录中的有效组合。
 */
export function normalizeSelection(
  sel: Partial<MistakeAnalyzeSelection> | undefined,
  settings: AiSettings,
  includeClipboard: true,
): MistakeAnalyzeSelection;
export function normalizeSelection(
  sel: Partial<MistakeAnalyzeSelection> | undefined,
  settings: AiSettings,
  includeClipboard?: false,
): UnifiedModelSelection;
export function normalizeSelection(
  sel: Partial<MistakeAnalyzeSelection> | undefined,
  settings: AiSettings,
  includeClipboard?: boolean,
): MistakeAnalyzeSelection;
export function normalizeSelection(
  sel: Partial<MistakeAnalyzeSelection> | undefined,
  settings: AiSettings,
  includeClipboard = false,
): MistakeAnalyzeSelection {
  const catalog = getProviderCatalog(settings, includeClipboard);
  const prov = catalog.find((p) => p.id === sel?.provider) ?? catalog[0];
  const model = prov.models.find((m) => m.id === sel?.model) ?? prov.models[0];
  const effort =
    model.efforts.find((e) => e.id === sel?.effort) ??
    model.efforts.find((e) => e.id === 'high') ??
    model.efforts[0];
  return {
    provider: prov.id,
    model: model.id,
    effort: effort.id,
  };
}

/**
 * 解析「AI 同构变式改编」生效的模型与验算细节配置。
 * 若用户尚未单独配置，则回退到最近一次错题解析选型或全局默认模型，避免桌面端与旧配置脱节。
 */
export function resolveVariantAdaptConfig(settings: AiSettings): VariantAdaptConfig {
  const raw = settings.variantConfig;
  const fallbackSel: Partial<MistakeAnalyzeSelection> = raw
    ? { provider: raw.provider, model: raw.model, effort: raw.effort }
    : settings.lastMistakeSelection
      ? settings.lastMistakeSelection
      : {
          provider: settings.mode,
          model:
            settings.mode === 'deepseek'
              ? normalizeDeepSeekModel(settings.deepseekModel)
              : settings.model || 'gemini-4-hydrogen',
          effort:
            settings.mode === 'deepseek'
              ? resolveDeepSeekReasoningEffort(
                  settings.deepseekReasoningEffort,
                  settings.deepseekThinking,
                )
              : settings.geminiThinkingLevel || 'high',
        };
  const norm = normalizeSelection(fallbackSel, settings, true);
  return {
    provider: norm.provider,
    model: norm.model,
    effort: norm.effort,
    enableIndependentVerify: raw?.enableIndependentVerify ?? true,
    enableCodeExecution: raw?.enableCodeExecution ?? Boolean(settings.enableCodeExecution ?? true),
  };
}

/**
 * 将已退役的 V3 旧别名（deepseek-chat / deepseek-reasoner）无损迁移至现行 V4 模型标识。
 */
export function normalizeDeepSeekModel(model?: string): string {
  const trimmed = (model || '').trim();
  if (!trimmed || trimmed === 'deepseek-chat' || trimmed === 'deepseek-reasoner') {
    return 'deepseek-flash';
  }
  return trimmed;
}

export function getActiveModelLabel(settings: AiSettings): string {
  if (settings.mode === 'clipboard') return '剪贴板模式';
  if (settings.mode === 'deepseek') {
    const m = normalizeDeepSeekModel(settings.deepseekModel);
    return m === 'deepseek-v4-pro' ? 'DeepSeek V4 Pro' : 'DeepSeek Flash';
  }
  if (
    settings.lastMistakeSelection &&
    settings.lastMistakeSelection.provider === settings.mode
  ) {
    return formatSelectionSummary(settings.lastMistakeSelection).modelLabel;
  }
  if (settings.mode === 'antigravity') return 'Antigravity';
  return settings.model || 'gemini-4-hydrogen';
}

export interface ImageUploadLimits {
  maxCount: number;
  maxTotalBase64Bytes: number;
  label: string;
}

/**
 * 依据当前激活的模型通道返回单次请求允许上传的错题图片数量与内联体积上限。
 */
export function getImageUploadLimits(settings: Pick<AiSettings, 'mode' | 'lastMistakeSelection'>): ImageUploadLimits {
  const effectiveProvider = settings.lastMistakeSelection?.provider ?? settings.mode;
  if (effectiveProvider === 'deepseek') {
    return {
      maxCount: 600,
      maxTotalBase64Bytes: 44 * 1024 * 1024,
      label: 'DeepSeek 上限 600 张 / 48 MB',
    };
  }
  if (effectiveProvider === 'api') {
    return {
      maxCount: 3600,
      maxTotalBase64Bytes: 19 * 1024 * 1024,
      label: 'Gemini 内联上限 3600 张 / 20 MB',
    };
  }
  if (effectiveProvider === 'antigravity') {
    return {
      maxCount: 600,
      maxTotalBase64Bytes: 36 * 1024 * 1024,
      label: 'Antigravity 局域网传输上限 600 张',
    };
  }
  return {
    maxCount: 600,
    maxTotalBase64Bytes: 48 * 1024 * 1024,
    label: '多图归档上限 600 张',
  };
}

export interface ClipboardTaskPacket {
  title: string;
  promptText: string;
  attachmentHint: string;
}

export interface GeminiCallResult<T> {
  data: T;
  codeLogs: Array<{ kind: string; content: string }>;
  rawStatus: string;
  modelUsed?: string;
  retryCount?: number;
  codeExecutionUsed?: boolean;
}

export function isTauriRuntime(): boolean {
  return typeof window !== 'undefined' && '__TAURI_INTERNALS__' in window;
}

/**
 * 统一格式化异常信息：兼容 Tauri Rust invoke reject 返回的纯 string、Error 实例及普通对象。
 */
export function formatErrorMessage(err: unknown): string {
  if (typeof err === 'string') {
    return err.trim() || '未知错误';
  }
  if (err instanceof Error) {
    return err.message || err.name || '未知错误';
  }
  if (err && typeof err === 'object') {
    const rec = err as Record<string, unknown>;
    if (typeof rec.message === 'string' && rec.message.trim()) return rec.message;
    if (typeof rec.error === 'string' && rec.error.trim()) return rec.error;
    try {
      return JSON.stringify(err);
    } catch {
      return String(err);
    }
  }
  return String(err ?? '未知错误');
}

/**
 * 易与 JSON 合法转义（\b \f \n \r \t）混淆的数学 LaTeX 命令集合。
 */
const LATEX_AMBIGUOUS_CMDS: ReadonlySet<string> = new Set([
  // b
  'bar', 'begin', 'beta', 'bf', 'big', 'Big', 'bigg', 'Bigg',
  'bigcap', 'bigcup', 'bigl', 'Bigl', 'biggl', 'Biggl',
  'bigr', 'Bigr', 'biggr', 'Biggr', 'binom', 'bmod',
  'boldsymbol', 'bot', 'boxed', 'brace', 'brack', 'bullet',
  // f
  'flat', 'forall', 'frac', 'frown',
  // n
  'nabla', 'natural', 'ne', 'nearrow', 'neg', 'neq', 'ni',
  'nless', 'ngtr', 'nleq', 'ngeq', 'nmid', 'not', 'notin',
  'nparallel', 'nsubseteq', 'nu', 'nwarrow',
  // r
  'rangle', 'rbrace', 'rbrack', 'rceil', 'Re', 'rfloor', 'rho',
  'right', 'rightarrow', 'Rightarrow', 'rightharpoonup',
  'rightharpoondown', 'rightleftharpoons', 'rm',
  // t
  'tan', 'tanh', 'tau', 'text', 'textbf', 'textit', 'textrm',
  'textstyle', 'tfrac', 'therefore', 'theta', 'Theta', 'tilde',
  'times', 'to', 'top', 'triangle', 'triangledown', 'triangleleft',
  'triangleright', 'triangleq',
]);

/**
 * 基于 JSON 字符串字面量的逐字符状态机修复器：
 * 1) 修复字符串内部非合法 JSON 转义的单反斜杠（含 \( \) \[ \] \{ \} \| \, \; \% \_ 等符号及 \underline 等）；
 * 2) 区分 LaTeX 命令（\frac, \tan, \neq, \triangle, \beta, \right）与真实换行/制表符（\n, \t）；
 * 3) 转义字符串内部裸换行与控制字符，同时保持合法配对反斜杠及转义引号完整。
 */
export function repairJsonStringEscapes(input: string): string {
  const out: string[] = [];
  let inString = false;
  let i = 0;
  const len = input.length;

  while (i < len) {
    const ch = input[i];

    if (!inString) {
      if (ch === '"') {
        inString = true;
      }
      out.push(ch);
      i += 1;
      continue;
    }

    // 字符串内部
    if (ch === '"') {
      inString = false;
      out.push(ch);
      i += 1;
      continue;
    }

    if (ch === '\\') {
      let count = 0;
      while (i + count < len && input[i + count] === '\\') {
        count += 1;
      }
      const slashes = input.slice(i, i + count);
      const nextIdx = i + count;

      if (nextIdx >= len) {
        out.push(count % 2 === 1 ? `${slashes}\\` : slashes);
        i = nextIdx;
        break;
      }

      if (count % 2 === 0) {
        // 偶数个反斜杠两两配对合法，不消费下一个字符（若紧接着是 '"' 则在下轮闭合字符串）
        out.push(slashes);
        i = nextIdx;
        continue;
      }

      // 奇数个反斜杠，检查紧随字符是否构成合法 JSON 转义
      const nextChar = input[nextIdx];
      if (nextChar === '"' || nextChar === '/') {
        out.push(slashes, nextChar);
        i = nextIdx + 1;
        continue;
      }

      if (nextChar === 'u') {
        const hex = input.slice(nextIdx + 1, nextIdx + 5);
        if (/^[0-9a-fA-F]{4}$/.test(hex)) {
          out.push(slashes, 'u');
        } else {
          out.push(slashes, '\\u');
        }
        i = nextIdx + 1;
        continue;
      }

      if ('bfnrt'.includes(nextChar)) {
        const wordMatch = input.slice(nextIdx).match(/^[a-zA-Z]+/);
        const word = wordMatch ? wordMatch[0] : nextChar;
        if (LATEX_AMBIGUOUS_CMDS.has(word)) {
          out.push(slashes, '\\', nextChar);
        } else {
          out.push(slashes, nextChar);
        }
        i = nextIdx + 1;
        continue;
      }

      // 其他任何字符（如 (, ), [, ], {, }, ,, ;, |, %, _, 空格, 非 bfnrtu 字母等）均视为未转义 LaTeX/符号，补全双反斜杠
      out.push(slashes, '\\', nextChar);
      i = nextIdx + 1;
      continue;
    }

    // 控制字符处理（裸换行/制表符等）
    const code = ch.charCodeAt(0);
    if (ch === '\r') {
      if (i + 1 < len && input[i + 1] === '\n') {
        out.push('\\n');
        i += 2;
      } else {
        out.push('\\r');
        i += 1;
      }
      continue;
    }
    if (ch === '\n') {
      out.push('\\n');
      i += 1;
      continue;
    }
    if (ch === '\t') {
      out.push('\\t');
      i += 1;
      continue;
    }
    if (code < 0x20) {
      out.push(`\\u${code.toString(16).padStart(4, '0')}`);
      i += 1;
      continue;
    }

    out.push(ch);
    i += 1;
  }

  return out.join('');
}

/**
 * 容错抽取并修复 LLM 返回文本（或剪贴板回填）中的 JSON：
 * 1) 剥离 ```json ... ``` 围栏；
 * 2) 截取最外层 { ... }；
 * 3) 对 LaTeX 中未转义的反斜杠与控制字符执行状态机修复后解析。
 */
export function extractAndRepairJson<T = unknown>(
  rawText: string,
  sourceHint: 'api' | 'clipboard' = 'clipboard',
): T {
  let cleaned = rawText.trim();

  if (!cleaned.startsWith('{')) {
    const fenceMatch = cleaned.match(/```(?:json)?\s*([\s\S]*?)```/i);
    if (fenceMatch && fenceMatch[1] && fenceMatch[1].includes('{')) {
      cleaned = fenceMatch[1].trim();
    }
  }

  const firstBrace = cleaned.indexOf('{');
  const lastBrace = cleaned.lastIndexOf('}');
  if (firstBrace !== -1 && lastBrace > firstBrace) {
    cleaned = cleaned.slice(firstBrace, lastBrace + 1);
  }

  const repaired = repairJsonStringEscapes(cleaned);
  try {
    return JSON.parse(repaired) as T;
  } catch (err1) {
    try {
      return JSON.parse(cleaned) as T;
    } catch {
      const msg = (err1 as Error).message || 'JSON 格式错误';
      const posMatch = msg.match(/position\s+(\d+)/i);
      let snippet = '';
      if (posMatch) {
        const pos = Number(posMatch[1]);
        const start = Math.max(0, pos - 24);
        const end = Math.min(repaired.length, pos + 24);
        const rawSlice = repaired.slice(start, end).replace(/\r?\n/g, '↵');
        snippet = `（附近片段: ${rawSlice}）`;
      }
      if (sourceHint === 'api') {
        throw new Error(`模型返回 JSON 解析失败，请重试或切换模型/剪贴板模式: ${msg}${snippet}`);
      }
      throw new Error(`JSON 解析失败，请确认粘贴了完整的大括号 JSON 内容: ${msg}${snippet}`);
    }
  }
}

/**
 * 若 AI 偶尔返回稍有偏差的考点 ID，则校验并修正为合法的上海 60 考点之一。
 */
export function normalizeKpId(candidate?: string): string {
  if (candidate && isValidKpId(candidate.trim())) {
    return candidate.trim();
  }
  const prefix = candidate?.trim().slice(0, 3);
  const sameModule = KNOWLEDGE_POINTS.find((k) => k.moduleId === prefix);
  return sameModule ? sameModule.id : 'M03.02';
}

export async function runGeminiTask<T>(params: {
  settings: AiSettings;
  promptText: string;
  mediaBlocks?: Array<Record<string, unknown>>;
  responseSchema?: Record<string, unknown>;
  systemInstruction?: string;
  useCodeExecution?: boolean;
  thinkingLevel?: GeminiThinkingLevel;
  deepseekReasoningEffort?: DeepSeekReasoningEffort;
  overrideModel?: string;
  forceEngine?: 'api' | 'deepseek';
}): Promise<GeminiCallResult<T>> {
  if (!isTauriRuntime()) {
    throw new Error('当前运行在纯浏览器预览环境，请切换到「半自动剪贴板模式」或在 Tauri 原生桌面/Android 应用中调用直连 API。');
  }

  const useDeepSeek =
    params.forceEngine === 'deepseek' ||
    (!params.forceEngine && params.settings.mode === 'deepseek');
  if (useDeepSeek) {
    const deepseekModel =
      params.overrideModel
        ? normalizeDeepSeekModel(params.overrideModel)
        : params.forceEngine === 'deepseek'
          ? 'deepseek-flash'
          : normalizeDeepSeekModel(params.settings.deepseekModel);
    const effort =
      params.deepseekReasoningEffort
        ? resolveDeepSeekReasoningEffort(
            params.deepseekReasoningEffort,
            params.settings.deepseekThinking,
          )
        : params.forceEngine === 'deepseek'
          ? 'high'
          : resolveDeepSeekReasoningEffort(
              params.settings.deepseekReasoningEffort,
              params.settings.deepseekThinking,
            );
    const resp = await invoke<{
      text: string;
      codeLogs: Array<{ kind: string; content: string }>;
      rawStatus: string;
      modelUsed?: string;
      retryCount?: number;
      codeExecutionUsed?: boolean;
    }>('call_deepseek_chat', {
      req: {
        apiKey: params.settings.deepseekApiKey ?? '',
        model: deepseekModel,
        baseUrl: params.settings.deepseekBaseUrl || null,
        proxyUrl: params.settings.proxyUrl || null,
        systemInstruction: params.systemInstruction ?? null,
        promptText: params.promptText,
        mediaBlocks: params.mediaBlocks && params.mediaBlocks.length > 0 ? params.mediaBlocks : null,
        enableThinking: effort !== 'none',
        reasoningEffort: effort,
      },
    });
    const data = extractAndRepairJson<T>(resp.text, 'api');
    return {
      data,
      codeLogs: resp.codeLogs ?? [],
      rawStatus: resp.rawStatus,
      modelUsed: resp.modelUsed || deepseekModel,
      retryCount: resp.retryCount ?? 0,
      codeExecutionUsed: resp.codeExecutionUsed ?? false,
    };
  }

  const inputBlocks = [...(params.mediaBlocks ?? []), { type: 'text', text: params.promptText }];
  const targetModel = params.overrideModel || params.settings.model || 'gemini-4-hydrogen';
  const effectiveThinking = resolveEffectiveThinkingLevel(
    targetModel,
    params.thinkingLevel ?? params.settings.geminiThinkingLevel ?? 'high',
  );

  const resp = await invoke<{
    text: string;
    codeLogs: Array<{ kind: string; content: string }>;
    rawStatus: string;
    modelUsed?: string;
    retryCount?: number;
    codeExecutionUsed?: boolean;
  }>('call_gemini_interaction', {
    req: {
      apiKey: params.settings.apiKey,
      model: targetModel,
      proxyUrl: params.settings.proxyUrl || null,
      inputBlocks,
      responseSchema: params.responseSchema ?? null,
      enableCodeExecution: Boolean(params.useCodeExecution),
      systemInstruction: params.systemInstruction ?? null,
      thinkingLevel: effectiveThinking,
    },
  });

  const data = extractAndRepairJson<T>(resp.text, 'api');
  return {
    data,
    codeLogs: resp.codeLogs ?? [],
    rawStatus: resp.rawStatus,
    modelUsed: resp.modelUsed || targetModel,
    retryCount: resp.retryCount ?? 0,
    codeExecutionUsed: resp.codeExecutionUsed ?? false,
  };
}

export async function testGeminiApiConnection(
  settings: AiSettings,
  targetProvider?: 'api' | 'deepseek',
): Promise<string> {
  if (!isTauriRuntime()) {
    return '浏览器开发预览模式下无法调用 Rust 原生网络层，请在客户端测试。';
  }
  const provider = targetProvider ?? (settings.mode === 'deepseek' ? 'deepseek' : 'api');
  if (provider === 'deepseek') {
    return invoke<string>('test_deepseek_connection', {
      apiKey: settings.deepseekApiKey ?? '',
      model: normalizeDeepSeekModel(settings.deepseekModel),
      baseUrl: settings.deepseekBaseUrl || null,
      proxyUrl: settings.proxyUrl || null,
    });
  }
  return invoke<string>('test_gemini_connection', {
    apiKey: settings.apiKey,
    model: settings.model || 'gemini-4-hydrogen',
    proxyUrl: settings.proxyUrl || null,
  });
}

// =========================================================================
// Antigravity 电脑端（家庭局域网受控 ACP 桥接）前端调用封装
// =========================================================================

export interface LocalBridgeStatus {
  supported: boolean;
  serviceActive?: boolean;
  port?: number;
  token?: string;
  lanIps?: string[];
  lanUrls?: string[];
  agentMdPath?: string;
  dbPath?: string;
}

export interface BridgeMetaResponse {
  ok: boolean;
  availableModels: AgyModelInfo[];
  workspaceInfo?: { solverAgentMd: string; tutorAgentMd: string; workspaceDir: string };
  dbStats?: { mistakeCount: number; latestMistakeAt: number };
  lanIps?: string[];
}

export async function getLocalBridgeStatus(): Promise<LocalBridgeStatus> {
  if (!isTauriRuntime()) return { supported: false };
  return invoke<LocalBridgeStatus>('get_local_bridge_status');
}

export async function controlLocalBridge(
  action: 'start' | 'stop' | 'restart' | 'reset_token',
): Promise<LocalBridgeStatus> {
  return invoke<LocalBridgeStatus>('control_local_bridge', { action });
}

export async function bridgeHttpCall<T = unknown>(
  settings: Pick<AiSettings, 'antigravityHost' | 'antigravityToken'>,
  method: 'GET' | 'POST',
  path: string,
  body?: unknown,
  timeoutSecs = 45,
): Promise<T> {
  if (!isTauriRuntime()) {
    throw new Error('需要在客户端原生环境访问 Antigravity ACP/MCP 服务。');
  }
  const useAutoLocal = isDesktopLocalAgySupported();
  return invoke<T>('antigravity_bridge_request', {
    req: {
      baseUrl: useAutoLocal ? 'local' : settings.antigravityHost || '',
      token: useAutoLocal ? '' : settings.antigravityToken || '',
      method,
      path,
      body: body ?? null,
      timeoutSecs,
    },
  });
}

export function isLoopbackBridgeHost(rawHost?: string): boolean {
  const s = (rawHost || '').trim().toLowerCase();
  if (!s) return true;
  try {
    const u = new URL(s.includes('://') ? s : `http://${s}`);
    const h = u.hostname.replace(/^\[|\]$/g, '');
    return h === '127.0.0.1' || h === 'localhost' || h === '::1' || h === '0.0.0.0';
  } catch {
    return false;
  }
}

export interface BridgeSyncDiffResponse {
  ok: boolean;
  needFromClient: string[];
  pushToClient: Array<Record<string, unknown>>;
  deletedMistakes: Record<string, number>;
  kpStates: Record<string, Record<string, unknown>>;
  serverDeletedCount: number;
  serverMistakeCount: number;
}

export interface BridgeSyncPushResponse {
  ok: boolean;
  mergedRecords: Array<Record<string, unknown>>;
  replacedClientIds: string[];
  deletedMistakes: Record<string, number>;
  kpStates: Record<string, Record<string, unknown>>;
  serverAddedCount: number;
  serverUpdatedCount: number;
  serverMistakeCount: number;
}

export const antigravityBridgeApi = {
  health: (host: string) =>
    invoke<{ ok: boolean; service: string; port: number; acpAlive: boolean }>(
      'antigravity_bridge_request',
      {
        req: {
          baseUrl: host,
          token: '',
          method: 'GET',
          path: '/v1/mathstudy/health',
          timeoutSecs: 10,
        },
      },
    ),
  fetchMeta: (settings: Pick<AiSettings, 'antigravityHost' | 'antigravityToken'>) =>
    bridgeHttpCall<BridgeMetaResponse>(settings, 'GET', '/v1/mathstudy/meta', undefined, 35),
  enqueueJob: (
    settings: Pick<AiSettings, 'antigravityHost' | 'antigravityToken'>,
    payload: {
      jobId: string;
      modelId: string;
      modelLabel: string;
      effort: string;
      effortLabel: string;
      userNote: string;
      confirmedStemLatex?: string;
      images: Array<{ base64: string; mimeType: string; dataUrl?: string }>;
      syncToBank: boolean;
    },
  ) =>
    bridgeHttpCall<{ ok: boolean; job: Record<string, unknown> }>(
      settings,
      'POST',
      '/v1/mathstudy/queue/enqueue',
      payload,
      45,
    ),
  getQueue: (settings: Pick<AiSettings, 'antigravityHost' | 'antigravityToken'>) =>
    bridgeHttpCall<{ ok: boolean; jobs: Array<Record<string, unknown>> }>(
      settings,
      'GET',
      '/v1/mathstudy/queue',
      undefined,
      20,
    ),
  cancelJob: (settings: Pick<AiSettings, 'antigravityHost' | 'antigravityToken'>, jobId: string) =>
    bridgeHttpCall<{ ok: boolean }>(
      settings,
      'POST',
      '/v1/mathstudy/queue/cancel',
      { jobId },
      15,
    ),
  reorderJobs: (
    settings: Pick<AiSettings, 'antigravityHost' | 'antigravityToken'>,
    orderedQueuedIds: string[],
  ) =>
    bridgeHttpCall<{ ok: boolean }>(
      settings,
      'POST',
      '/v1/mathstudy/queue/reorder',
      { orderedQueuedIds },
      15,
    ),
  cancelChat: (settings: Pick<AiSettings, 'antigravityHost' | 'antigravityToken'>, sessionId: string) =>
    bridgeHttpCall<{ ok: boolean }>(
      settings,
      'POST',
      '/v1/mathstudy/chat/cancel',
      { sessionId },
      15,
    ),
  runPrompt: (
    settings: Pick<AiSettings, 'antigravityHost' | 'antigravityToken'>,
    payload: {
      modelId: string;
      promptText: string;
      systemInstruction?: string;
    },
  ) =>
    bridgeHttpCall<{ ok: boolean; text: string; modelId?: string; error?: string }>(
      settings,
      'POST',
      '/v1/mathstudy/prompt',
      payload,
      300,
    ),
  syncMistakesDiff: (
    settings: Pick<AiSettings, 'antigravityHost' | 'antigravityToken'>,
    payload: {
      clientMistakes: Array<Record<string, unknown>>;
      deletedMistakes: Record<string, number>;
      kpStates: Record<string, unknown>;
    },
  ) =>
    bridgeHttpCall<BridgeSyncDiffResponse>(
      settings,
      'POST',
      '/v1/mathstudy/mistakes/sync-diff',
      payload,
      25,
    ),
  syncMistakesPush: (
    settings: Pick<AiSettings, 'antigravityHost' | 'antigravityToken'>,
    payload: {
      records: Array<Record<string, unknown>>;
      deletedMistakes: Record<string, number>;
      kpStates: Record<string, unknown>;
    },
  ) =>
    bridgeHttpCall<BridgeSyncPushResponse>(
      settings,
      'POST',
      '/v1/mathstudy/mistakes/sync-push',
      payload,
      60,
    ),
};

export interface ChatRequestImage {
  data: string;
  mimeType: string;
}

export interface ChatTurnInput {
  role: 'user' | 'assistant';
  text: string;
  images?: ChatRequestImage[];
}

export interface ChatMistakePayload {
  mistakeId: string;
  title: string;
  primaryKpId: string;
  kpName: string;
  errorCause: string;
  stemLatex: string;
  images: string[];
  shanghaiSolutionMd: string;
  finalAnswer: string;
}

export async function runChatTurnStream(params: {
  settings: AiSettings;
  selection: UnifiedModelSelection;
  history: ChatTurnInput[];
  latestPrompt: string;
  latestImages?: ChatRequestImage[];
  mistakeContext?: ChatMistakePayload;
  agySessionId?: string;
  onChunk?: (delta: string, accumulated: string) => void;
  onToolStatus?: (statusText: string) => void;
}): Promise<{ text: string; agySessionId?: string }> {
  if (!isTauriRuntime()) {
    throw new Error('当前运行在纯浏览器预览环境，请在原生客户端使用直连或电脑端 Antigravity 对话。');
  }

  const { settings, selection, history, latestPrompt, latestImages, mistakeContext } = params;

  // 把错题上下文转换为文字前缀与附带图片，确保三大通道均能看到完整的题干+图片+解析+问题
  const formatMistakeText = (ctx: ChatMistakePayload): string =>
    [
      '【关联错题完整上下文】',
      `- 考点：${ctx.primaryKpId} ${ctx.kpName}`,
      `- 题干：\n${ctx.stemLatex}`,
      `- 已有解析：\n${ctx.shanghaiSolutionMd}`,
      ctx.finalAnswer ? `- 参考答案：${ctx.finalAnswer}` : '',
    ]
      .filter(Boolean)
      .join('\n');

  const extractDataUrlParts = (urls: string[]): ChatRequestImage[] => {
    const out: ChatRequestImage[] = [];
    for (const u of urls) {
      const idx = u.indexOf(';base64,');
      if (u.startsWith('data:') && idx !== -1) {
        out.push({
          mimeType: u.slice(5, idx) || 'image/jpeg',
          data: u.slice(idx + 8),
        });
      }
    }
    return out;
  };

  if (selection.provider === 'antigravity') {
    const streamId = `chat_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`;
    const modelId = buildAgyModelId(
      selection.model,
      selection.effort,
      settings.antigravityModelsCache,
    );
    let accumulated = '';
    const unlisten = await listen<{
      streamId: string;
      event: { type?: string; text?: string; sessionId?: string };
    }>('agy-chat-stream', (ev) => {
      if (ev.payload?.streamId !== streamId) return;
      const inner = ev.payload.event;
      if (inner?.type === 'chunk' && inner.text) {
        accumulated += inner.text;
        params.onChunk?.(inner.text, accumulated);
      } else if (inner?.type === 'tool' && inner.text) {
        params.onToolStatus?.(inner.text);
      }
    });

    try {
      const useAutoLocal = isDesktopLocalAgySupported();
      const resp = await invoke<{ text: string; sessionId?: string }>(
        'antigravity_bridge_chat_stream',
        {
          req: {
            streamId,
            baseUrl: useAutoLocal ? 'local' : settings.antigravityHost || '',
            token: useAutoLocal ? '' : settings.antigravityToken || '',
            body: {
              sessionId: params.agySessionId || null,
              modelId,
              promptText: latestPrompt,
              images: (latestImages ?? []).map((i) => ({ base64: i.data, mimeType: i.mimeType })),
              mistakeContext: mistakeContext ?? null,
            },
          },
        },
      );
      return {
        text: resp.text || accumulated,
        agySessionId: resp.sessionId || params.agySessionId,
      };
    } finally {
      unlisten();
    }
  }

  const composedLatestText = mistakeContext
    ? `${formatMistakeText(mistakeContext)}\n\n【我的问题】\n${latestPrompt}`
    : latestPrompt;
  const combinedLatestImgs: ChatRequestImage[] = [
    ...(mistakeContext ? extractDataUrlParts(mistakeContext.images) : []),
    ...(latestImages ?? []),
  ];

  const turnMessages = [
    ...history.map((h) => ({
      role: h.role,
      text: h.text,
      images: (h.images ?? []).map((im) => ({ data: im.data, mimeType: im.mimeType })),
    })),
    {
      role: 'user',
      text: composedLatestText,
      images: combinedLatestImgs.map((im) => ({ data: im.data, mimeType: im.mimeType })),
    },
  ];

  const sysPrompt =
    '你是一位精通上海高考数学（沪教版新教材）与阅卷规范的名师助教。请使用简洁清晰的简体中文和标准 LaTeX（行内 $...$，独立公式 $$...$$）解答学生提问；若用户附带了错题图片、题干与已有解析，请直接针对性剖析疑点。';

  if (selection.provider === 'deepseek') {
    const effort = resolveDeepSeekReasoningEffort(selection.effort, true);
    const resp = await invoke<{ text: string }>('call_deepseek_chat_turn', {
      req: {
        apiKey: settings.deepseekApiKey ?? '',
        model: normalizeDeepSeekModel(selection.model),
        baseUrl: settings.deepseekBaseUrl || null,
        proxyUrl: settings.proxyUrl || null,
        systemInstruction: sysPrompt,
        enableThinking: effort !== 'none',
        reasoningEffort: effort,
        messages: turnMessages,
      },
    });
    return { text: resp.text };
  }

  const resp = await invoke<{ text: string }>('call_gemini_chat_turn', {
    req: {
      apiKey: settings.apiKey,
      model: selection.model || 'gemini-4-hydrogen',
      proxyUrl: settings.proxyUrl || null,
      systemInstruction: sysPrompt,
      thinkingLevel: resolveEffectiveThinkingLevel(
        selection.model || 'gemini-4-hydrogen',
        selection.effort as GeminiThinkingLevel,
      ),
      enableCodeExecution: Boolean(settings.enableCodeExecution),
      messages: turnMessages,
    },
  });
  return { text: resp.text };
}

/**
 * 按「AI 同构变式改编」专用配置调度对应提供商（Gemini / DeepSeek / Antigravity 本机服务）执行单轮结构化推理。
 */
export async function runVariantAdaptTask<T>(params: {
  settings: AiSettings;
  config: VariantAdaptConfig;
  promptText: string;
  systemInstruction?: string;
}): Promise<GeminiCallResult<T>> {
  const { settings, config, promptText, systemInstruction } = params;
  if (config.provider === 'antigravity') {
    const modelId = buildAgyModelId(
      config.model,
      config.effort,
      settings.antigravityModelsCache,
    );
    const resp = await antigravityBridgeApi.runPrompt(settings, {
      modelId,
      promptText,
      systemInstruction,
    });
    if (!resp.ok) {
      throw new Error(resp.error || '本机 Antigravity ACP/MCP 服务推理失败');
    }
    const data = extractAndRepairJson<T>(resp.text, 'api');
    return {
      data,
      codeLogs: [],
      rawStatus: 'completed',
      modelUsed: resp.modelId || modelId,
      retryCount: 0,
      codeExecutionUsed: false,
    };
  }

  if (config.provider === 'deepseek') {
    return runGeminiTask<T>({
      settings,
      promptText,
      systemInstruction,
      overrideModel: config.model,
      deepseekReasoningEffort: resolveDeepSeekReasoningEffort(config.effort, true),
      forceEngine: 'deepseek',
      useCodeExecution: false,
    });
  }

  return runGeminiTask<T>({
    settings,
    promptText,
    systemInstruction,
    overrideModel: config.model,
    thinkingLevel: resolveEffectiveThinkingLevel(
      config.model,
      config.effort as GeminiThinkingLevel,
    ),
    useCodeExecution: Boolean(config.enableCodeExecution),
    forceEngine: 'api',
  });
}
