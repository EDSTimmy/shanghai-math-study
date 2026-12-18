import React, { useEffect, useRef, useState } from 'react';
import {
  Palette,
  Database,
  Download,
  Upload,
  CheckCircle2,
  AlertCircle,
  Loader2,
  Wifi,
  RefreshCw,
  Layers,
  Sparkles,
  Copy,
  Server,
  Play,
  Square,
  KeyRound,
  Cpu,
  Wand2,
  PauseCircle,
} from 'lucide-react';
import {
  AppSettingsState,
  AppSnapshot,
  MergeSnapshotOptions,
  MergeSummary,
  parseIncomingSyncPayload,
} from '../db/repository';
import {
  antigravityBridgeApi,
  controlLocalBridge,
  formatErrorMessage,
  formatSelectionSummary,
  getLocalBridgeStatus,
  getProviderCatalog,
  hasAntigravityConfig,
  hasDeepSeekKey,
  LocalBridgeStatus,
  normalizeSelection,
  resolveVariantAdaptConfig,
  testGeminiApiConnection,
  VariantAdaptConfig,
} from '../services/llmService';
import {
  TabAnimationMode,
  THEME_SEEDS,
  ThemeMode,
  ThemeSeedId,
} from '../theme/materialYou';
import {
  PrismGroupedSection,
  PrismListRow,
  PrismSegmentedControl,
} from '../components/PrismUI';
import { registerBackHandler } from '../utils/backNavigation';
import type { LanMistakeSyncReport } from '../App';

interface SettingsPageProps {
  settings: AppSettingsState;
  snapshot: AppSnapshot;
  isMobileApp?: boolean;
  isTabActive?: boolean;
  onUpdateSettings: (next: AppSettingsState) => Promise<void>;
  onImportDemo: (mode?: 'merge' | 'overwrite') => Promise<MergeSummary | null>;
  onRestoreSnapshot: (snap: AppSnapshot) => Promise<void>;
  onMergeSnapshot: (
    incoming: Partial<AppSnapshot>,
    options?: MergeSnapshotOptions,
  ) => Promise<MergeSummary>;
  onSyncMistakesToBank: () => Promise<number>;
  onSyncWithBridge?: () => Promise<LanMistakeSyncReport | null>;
}

interface PendingImportBundle {
  fileName: string;
  payload: Partial<AppSnapshot>;
  hasSettings: boolean;
  paperCount: number;
  questionCount: number;
  mistakeCount: number;
  practiceCount: number;
}

const SettingsPageInner: React.FC<SettingsPageProps> = ({
  settings,
  snapshot,
  isMobileApp = false,
  isTabActive = false,
  onUpdateSettings,
  onImportDemo,
  onRestoreSnapshot,
  onMergeSnapshot,
  onSyncMistakesToBank,
  onSyncWithBridge,
}) => {
  const [testingProvider, setTestingProvider] = useState<'api' | 'deepseek' | 'antigravity' | null>(null);
  const [geminiTestRes, setGeminiTestRes] = useState<{ ok: boolean; msg: string } | null>(null);
  const [deepseekTestRes, setDeepseekTestRes] = useState<{ ok: boolean; msg: string } | null>(null);
  const [agyTestRes, setAgyTestRes] = useState<{ ok: boolean; msg: string } | null>(null);
  const [localBridge, setLocalBridge] = useState<LocalBridgeStatus | null>(null);
  const [bridgeActionBusy, setBridgeActionBusy] = useState(false);
  const [showBridgeToken, setShowBridgeToken] = useState(false);
  const [copyToast, setCopyToast] = useState('');

  const [backupMsg, setBackupMsg] = useState('');
  const [backupErr, setBackupErr] = useState('');

  const [pendingImport, setPendingImport] = useState<PendingImportBundle | null>(null);
  const [importStrategy, setImportStrategy] = useState<'merge' | 'overwrite'>('merge');
  const [includeSettingsInMerge, setIncludeSettingsInMerge] = useState(false);
  const [confirmResetDemo, setConfirmResetDemo] = useState(false);

  const pendingImportRef = useRef(false);
  pendingImportRef.current = Boolean(pendingImport);

  useEffect(() => {
    if (!isTabActive) return;
    return registerBackHandler(95, () => {
      if (pendingImportRef.current) {
        setPendingImport(null);
        return true;
      }
      return false;
    });
  }, [isTabActive]);

  const refreshLocalBridge = async () => {
    if (isMobileApp) return;
    try {
      const info = await getLocalBridgeStatus();
      setLocalBridge(info);
    } catch {
      // ignore
    }
  };

  useEffect(() => {
    void refreshLocalBridge();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [isMobileApp, isTabActive]);

  const updateAi = (patch: Partial<AppSettingsState['ai']>) =>
    onUpdateSettings({ ...settings, ai: { ...settings.ai, ...patch } });

  const updateTheme = (patch: Partial<AppSettingsState['theme']>) =>
    onUpdateSettings({ ...settings, theme: { ...settings.theme, ...patch } });

  const copyTextWithToast = async (val: string, label: string) => {
    try {
      await navigator.clipboard.writeText(val);
      setCopyToast(`已复制${label}`);
      setTimeout(() => setCopyToast(''), 2000);
    } catch {
      setCopyToast('复制失败，请长按手动选择');
      setTimeout(() => setCopyToast(''), 2500);
    }
  };

  const handleTestProvider = async (provider: 'api' | 'deepseek' | 'antigravity') => {
    if (provider === 'api') {
      if (!settings.ai.apiKey.trim()) {
        setGeminiTestRes({ ok: false, msg: '请先填写 Gemini API Key，再点击测试连通性。' });
        return;
      }
      setTestingProvider('api');
      setGeminiTestRes(null);
      try {
        const msg = await testGeminiApiConnection(settings.ai, 'api');
        setGeminiTestRes({ ok: true, msg });
      } catch (e) {
        setGeminiTestRes({ ok: false, msg: formatErrorMessage(e) });
      } finally {
        setTestingProvider(null);
      }
      return;
    }

    if (provider === 'deepseek') {
      if (!hasDeepSeekKey(settings.ai)) {
        setDeepseekTestRes({ ok: false, msg: '请先填写 DeepSeek API Key，再点击测试连通性。' });
        return;
      }
      setTestingProvider('deepseek');
      setDeepseekTestRes(null);
      try {
        const msg = await testGeminiApiConnection(settings.ai, 'deepseek');
        setDeepseekTestRes({ ok: true, msg });
      } catch (e) {
        setDeepseekTestRes({ ok: false, msg: formatErrorMessage(e) });
      } finally {
        setTestingProvider(null);
      }
      return;
    }

    if (isMobileApp && !hasAntigravityConfig(settings.ai)) {
      setAgyTestRes({
        ok: false,
        msg: '请先填写电脑端局域网地址与配对 Token。',
      });
      return;
    }
    setTestingProvider('antigravity');
    setAgyTestRes(null);
    try {
      const meta = await antigravityBridgeApi.fetchMeta(settings.ai);
      if (!isMobileApp) {
        void refreshLocalBridge();
      }
      const models = Array.isArray(meta.availableModels) ? meta.availableModels : [];
      if (models.length > 0) {
        await updateAi({ antigravityModelsCache: models });
      }
      const mistakeCnt = meta.dbStats?.mistakeCount ?? 0;
      let syncNote = '';
      if (isMobileApp && onSyncWithBridge) {
        const rep = await onSyncWithBridge();
        if (rep) {
          const syncParts: string[] = [];
          if (rep.pulledCount > 0) syncParts.push(`拉取 ${rep.pulledCount} 题`);
          if (rep.pushedCount > 0) syncParts.push(`上传 ${rep.pushedCount} 题`);
          if (rep.deletedLocalCount > 0) syncParts.push(`本机同步删除 ${rep.deletedLocalCount} 题`);
          if (rep.deletedRemoteCount > 0) syncParts.push(`电脑同步删除 ${rep.deletedRemoteCount} 题`);
          syncNote =
            syncParts.length > 0
              ? `；双端错题已自动合并（${syncParts.join('、')}）`
              : '；双端错题本已完全一致';
        }
      }
      setAgyTestRes({
        ok: true,
        msg: isMobileApp
          ? `连接成功！已同步电脑端 ${models.length} 个模型挡位，电脑错题库当前共 ${mistakeCnt} 题${syncNote}。`
          : `本机 ACP/MCP 服务已自动直连！已同步 ${models.length} 个可用模型挡位，当前本机错题库共 ${mistakeCnt} 题。`,
      });
    } catch (e) {
      setAgyTestRes({ ok: false, msg: formatErrorMessage(e) });
    } finally {
      setTestingProvider(null);
    }
  };

  const handleLocalBridgeControl = async (action: 'start' | 'stop' | 'restart' | 'reset_token') => {
    setBridgeActionBusy(true);
    try {
      const info = await controlLocalBridge(action);
      setLocalBridge(info);
      if (action === 'reset_token' && info.token) {
        setCopyToast('已生成全新配对密钥并重启服务（本机已自动同步，手机端请更新 Token）');
        setTimeout(() => setCopyToast(''), 2800);
      }
    } catch (e) {
      setAgyTestRes({ ok: false, msg: formatErrorMessage(e) });
    } finally {
      setBridgeActionBusy(false);
    }
  };

  const downloadJson = (data: unknown, fileName: string) => {
    const jsonStr = JSON.stringify(data, null, 2);
    const blob = new Blob([jsonStr], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = fileName;
    a.click();
    URL.revokeObjectURL(url);
  };

  const handleExportFullBackup = () => {
    downloadJson(snapshot, `mathstudy-full-${new Date().toISOString().slice(0, 10)}.json`);
    setBackupErr('');
    setBackupMsg('全量备份 JSON 已导出。');
  };

  const handleExportMistakesPack = () => {
    const pack = {
      kind: 'mistakes_pack',
      exportedAt: Date.now(),
      mistakes: snapshot.mistakes,
      deletedMistakes: snapshot.deletedMistakes ?? {},
      kpStates: snapshot.kpStates,
    };
    downloadJson(pack, `mathstudy-mistakes-${new Date().toISOString().slice(0, 10)}.json`);
    setBackupErr('');
    setBackupMsg(`已导出 ${snapshot.mistakes.length} 道错题与学情同步包。`);
  };

  const handleSelectImportFile = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    setBackupErr('');
    setBackupMsg('');
    try {
      const text = await file.text();
      const rawJson = JSON.parse(text) as unknown;
      const parsed = parseIncomingSyncPayload(rawJson);
      setPendingImport({
        fileName: file.name,
        payload: parsed,
        hasSettings: Boolean(parsed.settings),
        paperCount: parsed.papers?.length ?? 0,
        questionCount: parsed.questions?.length ?? 0,
        mistakeCount: parsed.mistakes?.length ?? 0,
        practiceCount: parsed.practiceSets?.length ?? 0,
      });
      setImportStrategy('merge');
      setIncludeSettingsInMerge(false);
    } catch (err) {
      setBackupErr(`读取导入文件失败: ${formatErrorMessage(err)}`);
    }
  };

  const formatMergeSummary = (s: MergeSummary): string => {
    const parts = [
      `新增错题 ${s.addedMistakes} 道`,
      s.updatedMistakes > 0 ? `互补更新错题 ${s.updatedMistakes} 道` : '',
      s.deletedMistakes > 0 ? `同步删除错题 ${s.deletedMistakes} 道` : '',
      !isMobileApp && (s.addedPapers > 0 || s.addedQuestions > 0)
        ? `新增试卷 ${s.addedPapers} 份 · ${s.addedQuestions} 题`
        : '',
      !isMobileApp && s.addedPracticeSets > 0 ? `新增练习卷 ${s.addedPracticeSets} 份` : '',
      !isMobileApp && s.autoSyncedBankCount > 0 ? `自动补入题库 ${s.autoSyncedBankCount} 题` : '',
    ].filter(Boolean);
    return `兼容合并完成：${parts.join('，')}。`;
  };

  const handleConfirmImport = async () => {
    if (!pendingImport) return;
    setBackupErr('');
    try {
      if (importStrategy === 'merge') {
        const summary = await onMergeSnapshot(pendingImport.payload, {
          importSettings: includeSettingsInMerge,
          syncMistakesToBank: true,
        });
        setBackupMsg(formatMergeSummary(summary));
      } else {
        const nextSnap: AppSnapshot = {
          settings: pendingImport.payload.settings
            ? {
                ai: { ...settings.ai, ...(pendingImport.payload.settings.ai ?? {}) },
                theme: { ...settings.theme, ...(pendingImport.payload.settings.theme ?? {}) },
              }
            : settings,
          papers: pendingImport.payload.papers ?? [],
          questions: pendingImport.payload.questions ?? [],
          mistakes: pendingImport.payload.mistakes ?? [],
          kpStates: pendingImport.payload.kpStates ?? {},
          practiceSets: pendingImport.payload.practiceSets ?? [],
        };
        await onRestoreSnapshot(nextSnap);
        setBackupMsg(
          isMobileApp
            ? `完全覆盖恢复成功，当前共 ${nextSnap.mistakes.length} 道错题。`
            : `完全覆盖恢复成功，共 ${nextSnap.papers.length} 份试卷 · ${nextSnap.questions.length} 题 · ${nextSnap.mistakes.length} 道错题。`,
        );
      }
      setPendingImport(null);
    } catch (err) {
      setBackupErr(`执行同步失败: ${formatErrorMessage(err)}`);
    }
  };

  const handleMergeDemo = async () => {
    setBackupErr('');
    const summary = await onImportDemo('merge');
    setBackupMsg(
      summary
        ? `样例兼容合并完成：新增 ${summary.addedMistakes} 道样例错题，本机原有记录完整保留。`
        : '样例库导入完成。',
    );
  };

  const handleManualSyncBank = async () => {
    setBackupErr('');
    const cnt = await onSyncMistakesToBank();
    setBackupMsg(
      cnt > 0
        ? `已将错题本中遗漏的 ${cnt} 道错题补录至试卷题库。`
        : '当前所有错题均已在试卷题库中，无需重复补录。',
    );
  };

  const floatingNav = settings.theme.floatingNav ?? true;
  const tabAnimation: TabAnimationMode = settings.theme.tabAnimation ?? 'slide';

  return (
    <div className="space-y-5 max-w-4xl mx-auto">
      {/* 1. 外观与动效设置 */}
      <PrismGroupedSection title="外观与动效">
        <div className="p-4 space-y-4">
          <div className="flex items-center gap-2 text-xs font-semibold text-onSurfaceVariant">
            <Palette className="w-4 h-4 text-primary" />
            <span>明暗模式</span>
          </div>
          <PrismSegmentedControl<ThemeMode>
            value={settings.theme.mode}
            onChange={(mode) => updateTheme({ mode })}
            segments={[
              { value: 'system', label: '跟随系统' },
              { value: 'light', label: '浅色' },
              { value: 'dark', label: '深色' },
              { value: 'amoled', label: '纯黑 OLED' },
            ]}
          />

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 pt-1">
            <div className="space-y-1.5">
              <div className="text-xs text-onSurfaceVariant">底部导航样式</div>
              <PrismSegmentedControl<'floating' | 'bar'>
                compact
                value={floatingNav ? 'floating' : 'bar'}
                onChange={(v) => updateTheme({ floatingNav: v === 'floating' })}
                segments={[
                  { value: 'floating', label: '悬浮胶囊' },
                  { value: 'bar', label: '经典底栏' },
                ]}
              />
            </div>

            <div className="space-y-1.5">
              <div className="text-xs text-onSurfaceVariant">页面切换动画</div>
              <PrismSegmentedControl<TabAnimationMode>
                compact
                value={tabAnimation}
                onChange={(v) => updateTheme({ tabAnimation: v })}
                segments={[
                  { value: 'slide', label: '滑动切换' },
                  { value: 'fade', label: '淡入淡出' },
                ]}
              />
            </div>
          </div>

          <div className="space-y-2 pt-1">
            <div className="text-xs text-onSurfaceVariant">主题配色</div>
            <div className="flex flex-wrap gap-2">
              {THEME_SEEDS.map((seed) => {
                const active = settings.theme.seedId === seed.id;
                return (
                  <button
                    key={seed.id}
                    type="button"
                    onClick={() => updateTheme({ seedId: seed.id as ThemeSeedId })}
                    className={`flex items-center gap-2 px-3 py-1.5 rounded-full text-xs font-medium transition-colors fl-pressable ${
                      active
                        ? 'bg-primaryContainer text-onPrimaryContainer ring-2 ring-primary'
                        : 'bg-[rgb(var(--fl-block-bg))] text-onSurface'
                    }`}
                  >
                    <span
                      className="w-3.5 h-3.5 rounded-full shrink-0"
                      style={{ backgroundColor: seed.previewHex }}
                    />
                    {seed.name}
                  </button>
                );
              })}
            </div>
          </div>
        </div>
      </PrismGroupedSection>

      {/* 2. 模型与连接配置（仅维护凭证与局域网配对；具体模型和思考强度请在录题高级选项与对话中选用） */}
      <PrismGroupedSection
        title="模型与连接配置"
        caption="仅配置各提供商连接凭据与代理；录题与对话中可按需随时切换"
      >
        <div className="p-4 space-y-4">
          {copyToast && (
            <div className="rounded-xl bg-primaryContainer text-onPrimaryContainer px-3 py-1.5 text-xs font-medium animate-fade-in">
              {copyToast}
            </div>
          )}

          {/* 公共网络代理 */}
          <div>
            <label className="text-xs font-medium text-onSurfaceVariant">
              公共 HTTP / SOCKS5 代理地址（用于直连 Gemini / DeepSeek，Antigravity 局域网会自动跳过代理）
            </label>
            <input
              value={settings.ai.proxyUrl}
              onChange={(e) => updateAi({ proxyUrl: e.target.value })}
              placeholder="可选，如 http://127.0.0.1:7890"
              className="mt-1 w-full rounded-2xl bg-surfaceContainerLowest px-3.5 py-2.5 text-sm font-mono border border-outlineVariant/40 focus:outline-none focus:border-primary"
            />
          </div>

          {/* Gemini API 连接配置 */}
          <div className="fl-block p-3.5 space-y-2.5">
            <div className="flex items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <Sparkles className="w-4 h-4 text-primary" />
                <span className="text-xs font-bold">Gemini API</span>
              </div>
              <span
                className={`px-2 py-0.5 rounded-full text-[10.5px] font-semibold ${
                  settings.ai.apiKey.trim()
                    ? 'bg-emerald-500/15 text-emerald-400'
                    : 'bg-[rgb(var(--fl-card-bg))] text-onSurfaceVariant'
                }`}
              >
                {settings.ai.apiKey.trim() ? '已配置密钥' : '未配置'}
              </span>
            </div>
            <input
              type="password"
              value={settings.ai.apiKey}
              onChange={(e) => updateAi({ apiKey: e.target.value })}
              placeholder="Google AI Studio Key（AIzaSy... · 仅存本机）"
              className="w-full rounded-2xl bg-surfaceContainerLowest px-3.5 py-2 text-xs font-mono border border-outlineVariant/40 focus:outline-none focus:border-primary"
            />
            <div className="flex flex-wrap items-center gap-2">
              <button
                type="button"
                disabled={testingProvider !== null}
                onClick={() => handleTestProvider('api')}
                className="px-3.5 py-1.5 rounded-full bg-primary text-onPrimary text-xs font-semibold inline-flex items-center gap-1.5 fl-pressable disabled:opacity-50"
              >
                {testingProvider === 'api' ? (
                  <Loader2 className="w-3.5 h-3.5 animate-spin" />
                ) : (
                  <Wifi className="w-3.5 h-3.5" />
                )}
                测试 Gemini 连通性
              </button>
            </div>
            {geminiTestRes && (
              <div
                className={`rounded-xl p-2.5 text-xs flex items-start gap-2 border ${
                  geminiTestRes.ok
                    ? 'bg-emerald-500/15 text-emerald-400 border-emerald-500/40'
                    : 'bg-errorContainer text-onErrorContainer border-error/50'
                }`}
              >
                {geminiTestRes.ok ? (
                  <CheckCircle2 className="w-4 h-4 shrink-0 mt-0.5" />
                ) : (
                  <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" />
                )}
                <span className="leading-relaxed break-words">{geminiTestRes.msg}</span>
              </div>
            )}
          </div>

          {/* DeepSeek API 连接配置 */}
          <div className="fl-block p-3.5 space-y-2.5">
            <div className="flex items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <Cpu className="w-4 h-4 text-primary" />
                <span className="text-xs font-bold">DeepSeek API</span>
              </div>
              <span
                className={`px-2 py-0.5 rounded-full text-[10.5px] font-semibold ${
                  hasDeepSeekKey(settings.ai)
                    ? 'bg-emerald-500/15 text-emerald-400'
                    : 'bg-[rgb(var(--fl-card-bg))] text-onSurfaceVariant'
                }`}
              >
                {hasDeepSeekKey(settings.ai) ? '已配置密钥' : '未配置'}
              </span>
            </div>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
              <input
                type="password"
                value={settings.ai.deepseekApiKey ?? ''}
                onChange={(e) => updateAi({ deepseekApiKey: e.target.value })}
                placeholder="DeepSeek API Key（sk-... · 仅存本机）"
                className="w-full rounded-2xl bg-surfaceContainerLowest px-3.5 py-2 text-xs font-mono border border-outlineVariant/40 focus:outline-none focus:border-primary"
              />
              <input
                value={settings.ai.deepseekBaseUrl ?? 'https://api.deepseek.com'}
                onChange={(e) => updateAi({ deepseekBaseUrl: e.target.value })}
                placeholder="接口地址，默认 https://api.deepseek.com"
                className="w-full rounded-2xl bg-surfaceContainerLowest px-3.5 py-2 text-xs font-mono border border-outlineVariant/40 focus:outline-none focus:border-primary"
              />
            </div>
            <div className="flex flex-wrap items-center gap-2">
              <button
                type="button"
                disabled={testingProvider !== null}
                onClick={() => handleTestProvider('deepseek')}
                className="px-3.5 py-1.5 rounded-full bg-primary text-onPrimary text-xs font-semibold inline-flex items-center gap-1.5 fl-pressable disabled:opacity-50"
              >
                {testingProvider === 'deepseek' ? (
                  <Loader2 className="w-3.5 h-3.5 animate-spin" />
                ) : (
                  <Wifi className="w-3.5 h-3.5" />
                )}
                测试 DeepSeek 连通性
              </button>
              <span className="text-[11px] text-onSurfaceVariant">
                支持关闭思考 / Low / High / Max 四档调节
              </span>
            </div>
            {deepseekTestRes && (
              <div
                className={`rounded-xl p-2.5 text-xs flex items-start gap-2 border ${
                  deepseekTestRes.ok
                    ? 'bg-emerald-500/15 text-emerald-400 border-emerald-500/40'
                    : 'bg-errorContainer text-onErrorContainer border-error/50'
                }`}
              >
                {deepseekTestRes.ok ? (
                  <CheckCircle2 className="w-4 h-4 shrink-0 mt-0.5" />
                ) : (
                  <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" />
                )}
                <span className="leading-relaxed break-words">{deepseekTestRes.msg}</span>
              </div>
            )}
          </div>

          {/* Antigravity 本机 ACP/MCP 服务（桌面端自动直连；手机端局域网配对） */}
          <div className="fl-block p-3.5 space-y-3">
            <div className="flex items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <Server className="w-4 h-4 text-primary" />
                <span className="text-xs font-bold">
                  {isMobileApp
                    ? 'Antigravity 电脑端 · 家庭局域网直连'
                    : 'Antigravity 本机 ACP/MCP 服务 · 自动直连'}
                </span>
              </div>
              {isMobileApp ? (
                <span
                  className={`px-2 py-0.5 rounded-full text-[10.5px] font-semibold ${
                    hasAntigravityConfig(settings.ai)
                      ? 'bg-emerald-500/15 text-emerald-400'
                      : 'bg-[rgb(var(--fl-card-bg))] text-onSurfaceVariant'
                  }`}
                >
                  {hasAntigravityConfig(settings.ai) ? '已配对' : '未配对'}
                </span>
              ) : (
                <span
                  className={`px-2 py-0.5 rounded-full text-[10.5px] font-semibold ${
                    localBridge?.serviceActive !== false
                      ? 'bg-emerald-500/15 text-emerald-400'
                      : 'bg-amber-500/15 text-amber-400'
                  }`}
                >
                  {localBridge?.serviceActive === false ? '待唤醒 · 自动拉起' : '本机自动直连'}
                </span>
              )}
            </div>

            {!isMobileApp && localBridge?.supported && (
              <div className="rounded-2xl bg-[rgb(var(--fl-card-bg))] border border-outlineVariant/40 p-3 space-y-2.5 text-xs">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex items-center gap-2">
                    <span
                      className={`w-2 h-2 rounded-full ${
                        localBridge.serviceActive ? 'bg-emerald-400' : 'bg-amber-400'
                      }`}
                    />
                    <span className="font-semibold">
                      本机后台常驻服务：{localBridge.serviceActive ? '运行中' : '未启动'}
                    </span>
                  </div>
                  <div className="flex flex-wrap items-center gap-1.5">
                    {!localBridge.serviceActive ? (
                      <button
                        type="button"
                        disabled={bridgeActionBusy}
                        onClick={() => handleLocalBridgeControl('start')}
                        className="px-2.5 py-1 rounded-full bg-primary text-onPrimary text-[11px] font-semibold inline-flex items-center gap-1 fl-pressable"
                      >
                        <Play className="w-3 h-3" /> 启动
                      </button>
                    ) : (
                      <>
                        <button
                          type="button"
                          disabled={bridgeActionBusy}
                          onClick={() => handleLocalBridgeControl('restart')}
                          className="px-2.5 py-1 rounded-full bg-secondaryContainer text-onSecondaryContainer text-[11px] font-semibold inline-flex items-center gap-1 fl-pressable"
                        >
                          <RefreshCw className="w-3 h-3" /> 重启
                        </button>
                        <button
                          type="button"
                          disabled={bridgeActionBusy}
                          onClick={() => handleLocalBridgeControl('stop')}
                          className="px-2.5 py-1 rounded-full bg-errorContainer text-onErrorContainer text-[11px] font-semibold inline-flex items-center gap-1 fl-pressable"
                        >
                          <Square className="w-3 h-3" /> 停止
                        </button>
                      </>
                    )}
                    <button
                      type="button"
                      disabled={bridgeActionBusy}
                      onClick={() => handleLocalBridgeControl('reset_token')}
                      className="px-2.5 py-1 rounded-full bg-[rgb(var(--fl-block-bg))] text-[11px] font-semibold inline-flex items-center gap-1 fl-pressable"
                    >
                      <KeyRound className="w-3 h-3" /> 重置密钥
                    </button>
                  </div>
                </div>

                <div className="text-[11px] text-onSurfaceVariant leading-relaxed">
                  电脑端对话、错题队列与同构变式改编均自动调用本机 ACP/MCP 沙盒服务，无需填写回环地址或密钥。下方地址与配对 Token 仅供手机端局域网配对使用：
                </div>

                {localBridge.lanUrls && localBridge.lanUrls.length > 0 && (
                  <div className="space-y-1">
                    <div className="text-[11px] text-onSurfaceVariant">手机端请填写下列局域网地址之一：</div>
                    <div className="flex flex-wrap gap-1.5">
                      {localBridge.lanUrls.map((u) => (
                        <button
                          key={u}
                          type="button"
                          onClick={() => copyTextWithToast(u, '局域网地址')}
                          className="px-2.5 py-1 rounded-lg bg-[rgb(var(--fl-block-bg))] font-mono text-[11px] inline-flex items-center gap-1 hover:bg-primaryContainer fl-pressable"
                        >
                          <span>{u}</span>
                          <Copy className="w-3 h-3 text-primary" />
                        </button>
                      ))}
                    </div>
                  </div>
                )}

                {localBridge.token && (
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="font-mono text-[11px] truncate max-w-[260px] text-onSurfaceVariant">
                      手机端配对 Token：{showBridgeToken ? localBridge.token : '••••••••••••••••'}
                    </div>
                    <div className="flex items-center gap-1.5">
                      <button
                        type="button"
                        onClick={() => setShowBridgeToken((v) => !v)}
                        className="px-2 py-0.5 rounded-lg bg-[rgb(var(--fl-block-bg))] text-[11px] fl-pressable"
                      >
                        {showBridgeToken ? '隐藏' : '显示'}
                      </button>
                      <button
                        type="button"
                        onClick={() => copyTextWithToast(localBridge.token || '', '配对 Token')}
                        className="px-2.5 py-0.5 rounded-lg bg-primaryContainer text-onPrimaryContainer text-[11px] font-semibold inline-flex items-center gap-1 fl-pressable"
                      >
                        <Copy className="w-3 h-3" /> 复制 Token
                      </button>
                    </div>
                  </div>
                )}

                {localBridge.agentMdPath && (
                  <div className="text-[10.5px] text-onSurfaceVariant break-all leading-relaxed">
                    自定义 agent.md：{localBridge.agentMdPath}
                  </div>
                )}
              </div>
            )}

            {isMobileApp && (
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                <input
                  value={settings.ai.antigravityHost ?? ''}
                  onChange={(e) => updateAi({ antigravityHost: e.target.value })}
                  placeholder="电脑局域网地址，如 http://192.168.1.12:18765"
                  className="w-full rounded-2xl bg-surfaceContainerLowest px-3.5 py-2 text-xs font-mono border border-outlineVariant/40 focus:outline-none focus:border-primary"
                />
                <input
                  type="password"
                  value={settings.ai.antigravityToken ?? ''}
                  onChange={(e) => updateAi({ antigravityToken: e.target.value })}
                  placeholder="电脑端配对 Token"
                  className="w-full rounded-2xl bg-surfaceContainerLowest px-3.5 py-2 text-xs font-mono border border-outlineVariant/40 focus:outline-none focus:border-primary"
                />
              </div>
            )}

            <div className="flex flex-wrap items-center gap-2">
              <button
                type="button"
                disabled={testingProvider !== null}
                onClick={() => handleTestProvider('antigravity')}
                className="px-3.5 py-1.5 rounded-full bg-primary text-onPrimary text-xs font-semibold inline-flex items-center gap-1.5 fl-pressable disabled:opacity-50"
              >
                {testingProvider === 'antigravity' ? (
                  <Loader2 className="w-3.5 h-3.5 animate-spin" />
                ) : (
                  <Wifi className="w-3.5 h-3.5" />
                )}
                {isMobileApp ? '测试连接并双向同步' : '检测本机服务并刷新模型列表'}
              </button>
              <span className="text-[11px] text-onSurfaceVariant">
                {isMobileApp
                  ? '每次连接自动合并双端错题（含 SVG 修改与删题同步）'
                  : '自动发现本机凭证并同步最新可用模型挡位'}
              </span>
            </div>

            {agyTestRes && (
              <div
                className={`rounded-xl p-2.5 text-xs flex items-start gap-2 border animate-fade-in ${
                  agyTestRes.ok
                    ? 'bg-emerald-500/15 text-emerald-400 border-emerald-500/40'
                    : 'bg-errorContainer text-onErrorContainer border-error/50'
                }`}
              >
                {agyTestRes.ok ? (
                  <CheckCircle2 className="w-4 h-4 shrink-0 mt-0.5" />
                ) : (
                  <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" />
                )}
                <span className="leading-relaxed break-words">{agyTestRes.msg}</span>
              </div>
            )}
          </div>

          {/* 错题队列等待模式（仅手机端） */}
          {isMobileApp && (
            <button
              type="button"
              role="switch"
              aria-checked={Boolean(settings.ai.queueHoldMode)}
              onClick={() => void updateAi({ queueHoldMode: !settings.ai.queueHoldMode })}
              className="w-full text-left fl-block p-3.5 flex items-start justify-between gap-3 fl-pressable border border-outlineVariant/30 hover:border-primary/45 transition-colors"
            >
              <div className="flex items-start gap-2.5 min-w-0 flex-1">
                <PauseCircle className="w-4 h-4 text-primary shrink-0 mt-0.5" />
                <div className="min-w-0 space-y-1">
                  <div className="flex items-center gap-2 flex-wrap">
                    <span className="text-xs font-bold text-onSurface">
                      队列等待模式（暂存待发）
                    </span>
                    <span
                      className={`px-2 py-0.5 rounded-full text-[10px] font-semibold ${
                        settings.ai.queueHoldMode
                          ? 'bg-primaryContainer text-onPrimaryContainer'
                          : 'bg-[rgb(var(--fl-card-bg))] text-onSurfaceVariant'
                      }`}
                    >
                      {settings.ai.queueHoldMode ? '已开启' : '未开启'}
                    </span>
                  </div>
                  <p className="text-[11px] text-onSurfaceVariant leading-relaxed">
                    开启后，录入错题加入队列时先持久化暂存在本地，不会立即联网解析；适合外出连拍攒题后统一调序，在顶部队列页面点击「开始发送解析」再批量发出（关闭开关不会自动发出已暂存错题）。
                  </p>
                </div>
              </div>
              <span
                aria-hidden="true"
                className={`mt-0.5 w-11 h-6 rounded-full p-0.5 transition-colors shrink-0 flex items-center ${
                  settings.ai.queueHoldMode
                    ? 'bg-primary justify-end'
                    : 'bg-outlineVariant/60 justify-start'
                }`}
              >
                <span className="w-5 h-5 rounded-full bg-white shadow-sm" />
              </span>
            </button>
          )}
        </div>
      </PrismGroupedSection>

      {/* 2.5 AI 同构变式改编专用设置板块（仅桌面端组卷使用） */}
      {!isMobileApp &&
        (() => {
          const variantCfg = resolveVariantAdaptConfig(settings.ai);
          const catalog = getProviderCatalog(settings.ai, true);
          const activeProv = catalog.find((p) => p.id === variantCfg.provider) ?? catalog[0];
          const activeMod =
            activeProv?.models.find((m) => m.id === variantCfg.model) ?? activeProv?.models[0];
          const variantSummary = formatSelectionSummary(variantCfg);
          const updateVariantCfg = (patch: Partial<VariantAdaptConfig>) => {
            const merged = { ...variantCfg, ...patch };
            const norm = normalizeSelection(merged, settings.ai, true);
            void updateAi({
              variantConfig: {
                provider: norm.provider,
                model: norm.model,
                effort: norm.effort,
                enableIndependentVerify: merged.enableIndependentVerify,
                enableCodeExecution: merged.enableCodeExecution,
              },
            });
          };
          return (
            <PrismGroupedSection
              title="AI 同构变式改编 · 模型与验算设置"
              caption="专为「组卷」页同构变式生成与独立验算定制通道、模型、思考强度与核验策略"
              trailing={
                <span className="px-2.5 py-0.5 rounded-full bg-primaryContainer text-onPrimaryContainer text-[11px] font-semibold">
                  {variantSummary.fullText}
                </span>
              }
            >
              <div className="p-4 space-y-4">
                <div className="space-y-1.5">
                  <div className="flex items-center gap-1.5 text-xs font-semibold text-onSurfaceVariant">
                    <Wand2 className="w-3.5 h-3.5 text-primary" />
                    <span>调用通道</span>
                  </div>
                  <div className="flex flex-wrap gap-1.5">
                    {catalog.map((p) => {
                      const active = p.id === variantCfg.provider;
                      return (
                        <button
                          key={p.id}
                          type="button"
                          onClick={() => {
                            const nextMod = p.models[0];
                            const nextEffort =
                              nextMod?.efforts.find((e) => e.id === 'high')?.id ??
                              nextMod?.efforts[0]?.id ??
                              'default';
                            updateVariantCfg({
                              provider: p.id,
                              model: nextMod?.id || '',
                              effort: nextEffort,
                            });
                          }}
                          className={`px-3 py-1.5 rounded-xl text-xs font-semibold transition-colors border fl-pressable ${
                            active
                              ? 'bg-primary text-onPrimary border-primary'
                              : 'bg-surfaceContainerLowest text-onSurface border-outlineVariant/50 hover:border-primary/50'
                          }`}
                        >
                          {p.label}
                          {!p.configured && (
                            <span className="ml-1 opacity-65 text-[10px]">(未配)</span>
                          )}
                        </button>
                      );
                    })}
                  </div>
                </div>

                {activeProv && activeProv.id !== 'clipboard' && (
                  <div className="space-y-1.5">
                    <div className="text-xs font-semibold text-onSurfaceVariant">
                      变式生成与验算模型（{activeProv.label}）
                    </div>
                    <div className="flex flex-wrap gap-1.5">
                      {activeProv.models.map((m) => {
                        const active = m.id === variantCfg.model;
                        return (
                          <button
                            key={m.id}
                            type="button"
                            onClick={() => {
                              const keepEff = m.efforts.find(
                                (e) => e.id === variantCfg.effort,
                              )?.id;
                              const fallbackEff =
                                m.efforts.find((e) => e.id === 'high')?.id ??
                                m.efforts[0]?.id ??
                                'default';
                              updateVariantCfg({
                                model: m.id,
                                effort: keepEff || fallbackEff,
                              });
                            }}
                            className={`px-3 py-1.5 rounded-xl text-xs transition-colors border text-left fl-pressable ${
                              active
                                ? 'bg-primaryContainer text-onPrimaryContainer border-primary font-bold'
                                : 'bg-surfaceContainerLowest text-onSurface border-outlineVariant/50 hover:border-primary/40 font-medium'
                            }`}
                          >
                            <div>{m.label}</div>
                            {m.hint && <div className="text-[10px] opacity-75">{m.hint}</div>}
                          </button>
                        );
                      })}
                    </div>
                  </div>
                )}

                {activeMod && activeMod.efforts.length > 1 && (
                  <div className="space-y-1.5">
                    <div className="text-xs font-semibold text-onSurfaceVariant">思考强度</div>
                    <div className="flex flex-wrap gap-1.5">
                      {activeMod.efforts.map((ef) => {
                        const active = ef.id === variantCfg.effort;
                        return (
                          <button
                            key={ef.id}
                            type="button"
                            onClick={() => updateVariantCfg({ effort: ef.id })}
                            className={`px-3 py-1.5 rounded-xl text-xs font-semibold transition-colors border fl-pressable ${
                              active
                                ? 'bg-primary text-onPrimary border-primary'
                                : 'bg-surfaceContainerLowest text-onSurface border-outlineVariant/50 hover:border-primary/40'
                            }`}
                          >
                            {ef.shortLabel}
                          </button>
                        );
                      })}
                    </div>
                    {activeMod.efforts.find((e) => e.id === variantCfg.effort)?.hint && (
                      <div className="text-[11px] text-onSurfaceVariant">
                        {activeMod.efforts.find((e) => e.id === variantCfg.effort)?.hint}
                      </div>
                    )}
                  </div>
                )}

                {variantCfg.provider !== 'clipboard' && (
                  <div className="fl-block p-3 space-y-2.5">
                    <label className="flex items-center justify-between gap-3 text-xs cursor-pointer">
                      <div>
                        <div className="font-semibold text-onSurface">开启独立上下文双重验算</div>
                        <div className="text-[11px] text-onSurfaceVariant">
                          生成变式后自动另起独立会话盲做重算，比对最终答案与题干严密性
                        </div>
                      </div>
                      <input
                        type="checkbox"
                        checked={variantCfg.enableIndependentVerify}
                        onChange={(e) =>
                          updateVariantCfg({ enableIndependentVerify: e.target.checked })
                        }
                        className="accent-primary w-4 h-4 rounded shrink-0"
                      />
                    </label>

                    {variantCfg.provider === 'api' && (
                      <label className="flex items-center justify-between gap-3 text-xs cursor-pointer pt-2 border-t border-outlineVariant/30">
                        <div>
                          <div className="font-semibold text-onSurface">开启云端 Python 沙盒验算</div>
                          <div className="text-[11px] text-onSurfaceVariant">
                            在 Gemini API 调用中允许模型运行 Python 代码核验数值与方程
                          </div>
                        </div>
                        <input
                          type="checkbox"
                          checked={variantCfg.enableCodeExecution}
                          onChange={(e) =>
                            updateVariantCfg({ enableCodeExecution: e.target.checked })
                          }
                          className="accent-primary w-4 h-4 rounded shrink-0"
                        />
                      </label>
                    )}
                  </div>
                )}
              </div>
            </PrismGroupedSection>
          );
        })()}

      {/* 3. 数据备份与跨设备同步 */}
      <PrismGroupedSection
        title="数据备份与同步"
        caption="支持无损兼容合并与完全覆盖恢复"
      >
        <div className="p-4 space-y-3">
          <div className="flex flex-wrap gap-2">
            <button
              type="button"
              onClick={handleExportMistakesPack}
              className="px-4 py-2 rounded-full bg-primary text-onPrimary text-xs font-semibold inline-flex items-center gap-1.5 fl-pressable"
            >
              <Download className="w-3.5 h-3.5" /> 导出错题同步包
            </button>
            <button
              type="button"
              onClick={handleExportFullBackup}
              className="px-4 py-2 rounded-full bg-[rgb(var(--fl-block-bg))] text-onSurface text-xs font-semibold inline-flex items-center gap-1.5 fl-pressable"
            >
              <Database className="w-3.5 h-3.5" /> 导出全量备份
            </button>
            <label className="px-4 py-2 rounded-full bg-primaryContainer text-onPrimaryContainer text-xs font-semibold inline-flex items-center gap-1.5 cursor-pointer fl-pressable">
              <Upload className="w-3.5 h-3.5" /> 导入合并或恢复
              <input type="file" accept="application/json" className="hidden" onChange={handleSelectImportFile} />
            </label>
          </div>

          {pendingImport && (
            <div className="fl-block p-4 space-y-3 border border-primary/50 animate-fade-in">
              <div className="flex items-start justify-between gap-2">
                <div>
                  <div className="text-xs font-bold text-primary">
                    准备导入：{pendingImport.fileName}
                  </div>
                  <div className="text-[11px] text-onSurfaceVariant mt-0.5 tabular-nums">
                    {isMobileApp
                      ? `包含 ${pendingImport.mistakeCount} 道错题`
                      : `包含 ${pendingImport.mistakeCount} 道错题 · ${pendingImport.paperCount} 份试卷 · ${pendingImport.questionCount} 题 · ${pendingImport.practiceCount} 份练习卷`}
                  </div>
                </div>
                <button
                  type="button"
                  onClick={() => setPendingImport(null)}
                  className="text-xs text-onSurfaceVariant hover:text-onSurface"
                >
                  取消
                </button>
              </div>

              <PrismSegmentedControl<'merge' | 'overwrite'>
                value={importStrategy}
                onChange={setImportStrategy}
                segments={[
                  { value: 'merge', label: '兼容合并 · 保留本机数据' },
                  { value: 'overwrite', label: '完全覆盖 · 清空替换' },
                ]}
              />

              {importStrategy === 'merge' ? (
                <div className="space-y-2 text-[11px] text-onSurfaceVariant leading-relaxed">
                  <p>
                    按题干指纹与标识自动去重合并，保留双方新增错题并取较完整的解析、图解与最新复习进度。
                  </p>
                  {pendingImport.hasSettings && (
                    <label className="inline-flex items-center gap-1.5 cursor-pointer text-onSurface">
                      <input
                        type="checkbox"
                        checked={includeSettingsInMerge}
                        onChange={(e) => setIncludeSettingsInMerge(e.target.checked)}
                        className="accent-primary w-3.5 h-3.5 rounded"
                      />
                      同时用文件中的 AI 与外观配置覆盖本机设置
                    </label>
                  )}
                </div>
              ) : (
                <p className="text-[11px] text-error leading-relaxed">
                  完全覆盖会清空本机现有记录并替换为导入文件中的全部内容。
                </p>
              )}

              <div className="flex justify-end gap-2">
                <button
                  type="button"
                  onClick={handleConfirmImport}
                  className={`px-4 py-2 rounded-full text-xs font-semibold fl-pressable ${
                    importStrategy === 'merge'
                      ? 'bg-primary text-onPrimary'
                      : 'bg-error text-white'
                  }`}
                >
                  {importStrategy === 'merge' ? '确认兼容合并' : '确认覆盖替换'}
                </button>
              </div>
            </div>
          )}

          {backupMsg && (
            <div className="rounded-2xl bg-emerald-500/15 text-emerald-400 border border-emerald-500/35 px-3 py-2 text-xs">
              {backupMsg}
            </div>
          )}
          {backupErr && (
            <div className="rounded-2xl bg-errorContainer text-onErrorContainer border border-error/45 px-3 py-2 text-xs">
              {backupErr}
            </div>
          )}
        </div>

        <PrismListRow
          leading={<Layers className="w-4 h-4 text-primary" />}
          title="兼容合并上海高考数学样例"
          subtitle="将示范错题与矢量图解合入本机，保留现有记录"
          chevron
          onClick={handleMergeDemo}
        />
        {!isMobileApp && (
          <PrismListRow
            leading={<RefreshCw className="w-4 h-4 text-primary" />}
            title="错题本增量同步至试卷库"
            subtitle="把尚未收录的错题补齐到组卷池"
            chevron
            onClick={handleManualSyncBank}
          />
        )}
        <PrismListRow
          leading={<Sparkles className="w-4 h-4 text-amber-400" />}
          title="重置为纯样例数据"
          subtitle={confirmResetDemo ? '再次点击确认覆盖本机全部记录' : '清空当前记录并还原初始演示数据'}
          trailing={
            confirmResetDemo ? (
              <span className="px-2.5 py-1 rounded-full bg-error text-white text-[11px] font-semibold">
                确认重置？
              </span>
            ) : undefined
          }
          onClick={async () => {
            if (!confirmResetDemo) {
              setConfirmResetDemo(true);
              window.setTimeout(() => setConfirmResetDemo(false), 3500);
              return;
            }
            setConfirmResetDemo(false);
            await onImportDemo('overwrite');
            setBackupErr('');
            setBackupMsg('已重置为纯上海高考数学样例数据。');
          }}
        />
      </PrismGroupedSection>
    </div>
  );
};

export const SettingsPage = React.memo(SettingsPageInner);
