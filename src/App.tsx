import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  LayoutDashboard,
  BookOpen,
  FileWarning,
  MessageSquare,
  Wand2,
  Settings,
  Camera,
  Menu,
  SquarePen,
} from 'lucide-react';
import appIconUrl from './assets/app-icon.png';
import { buildDemoSeedData } from './data/demoData';
import {
  buildMistakeAnalyzePrompt,
  buildVariantGeneratePrompt,
  buildVariantVerifyPrompt,
  SHANGHAI_EXAM_NORMS,
} from './data/shanghaiRules';
import { ERROR_CAUSES, KP_MAP } from './data/shanghaiTaxonomy';
import {
  AppSettingsState,
  AppSnapshot,
  AUTO_MISTAKE_PAPER_ID,
  buildMistakeAutoPaper,
  buildMistakeSyncManifest,
  ChatSession,
  DbChangeFingerprint,
  DEFAULT_APP_SETTINGS,
  getMistakeContentUpdatedAt,
  getMistakeImages,
  mergeDeletedMistakesMaps,
  MergeSnapshotOptions,
  MergeSummary,
  MistakeRecord,
  mistakeToQuestionBankItem,
  PaperRecord,
  PracticeSetRecord,
  repository,
  syncMissingMistakesToBank,
} from './db/repository';
import { buildScientificProfile, KpMasteryState } from './engine/bktDag';
import { FsrsRating } from './engine/fsrs';
import { QuestionBankItem } from './engine/irtPaperBuilder';
import { applyMaterialYouTheme } from './theme/materialYou';
import { M3RippleLayer, useM3Ripple } from './components/M3Ripple';
import {
  M3ExtendedFab,
  M3NavigationBar,
  M3TopAppBar,
  PrismNavItem,
  PrismNavigationBar,
  PrismNavigationDock,
  PrismSidebar,
  PrismTabViewport,
} from './components/PrismUI';
import { AnalysisQueueBar } from './components/AnalysisQueueBar';
import { ClipboardBridgeSheet } from './components/ClipboardBridgeSheet';
import { DashboardPage } from './pages/DashboardPage';
import { PapersPage } from './pages/PapersPage';
import { MistakesPage, MistakeNavIntent } from './pages/MistakesPage';
import { ChatPage } from './pages/ChatPage';
import { PracticePage } from './pages/PracticePage';
import { SettingsPage } from './pages/SettingsPage';
import { extractStemPreview, isMistakeDue } from './utils/mistakeGrouping';
import { isAndroidApp } from './utils/platform';
import { registerBackHandler } from './utils/backNavigation';
import {
  AiSettings,
  antigravityBridgeApi,
  buildAgyModelId,
  ChatMistakePayload,
  ClipboardTaskPacket,
  DeepSeekReasoningEffort,
  extractAndRepairJson,
  formatErrorMessage,
  formatSelectionSummary,
  GeminiThinkingLevel,
  isLoopbackBridgeHost,
  isTauriRuntime,
  MistakeAnalyzeSelection,
  normalizeSelection,
  resolveVariantAdaptConfig,
  runGeminiTask,
  runVariantAdaptTask,
  VariantAdaptConfig,
} from './services/llmService';
import {
  AnalysisQueueJob,
  AnalyzedMistakePayload,
  applyVariantPayloadToPracticeSet,
  buildMistakeRecordFromPayload,
  moveQueuedJobByStep,
  moveWaitingJobByStep,
  QueuedImageInput,
  reorderQueuedJobs,
  reorderWaitingJobs,
  VariantGenPayload,
  VariantQueueMeta,
  VariantVerifyPayload,
} from './services/analysisQueue';
import { verifyEquationHint } from './services/mathVerifier';

export type TabId = 'dashboard' | 'papers' | 'mistakes' | 'chat' | 'practice' | 'settings';

export interface GlobalTaskState {
  status: 'idle' | 'running' | 'success' | 'error';
  title: string;
  detail: string;
  startedAt?: number;
  rateLimited?: boolean;
  serviceUnavailable?: boolean;
  actionTab?: TabId;
  onFallbackDeepSeek?: () => void;
  onFallbackClipboard?: () => void;
}

export interface LanMistakeSyncReport {
  pulledCount: number;
  pushedCount: number;
  deletedLocalCount: number;
  deletedRemoteCount: number;
  totalMistakes: number;
}

const TAB_TITLES: Record<TabId, string> = {
  dashboard: '概览',
  papers: '试卷库',
  mistakes: '错题本',
  chat: '对话',
  practice: '组卷',
  settings: '设置',
};

const M3ModelChipButton: React.FC<{
  label: string;
  onClick: () => void;
}> = ({ label, onClick }) => {
  const { ripples, onPointerDown } = useM3Ripple();
  return (
    <button
      type="button"
      onPointerDown={onPointerDown}
      onClick={onClick}
      className="min-h-[40px] px-3.5 rounded-full bg-surfaceContainerHigh text-[12px] font-semibold text-onSurfaceVariant shrink-0 max-w-[160px] inline-flex items-center m3-state"
    >
      <M3RippleLayer ripples={ripples} />
      <span className="relative z-10 truncate">{label}</span>
    </button>
  );
};

const M3TopBarIconButton: React.FC<
  React.ButtonHTMLAttributes<HTMLButtonElement> & { className?: string }
> = ({ className = '', children, onPointerDown, ...rest }) => {
  const { ripples, onPointerDown: triggerRipple } = useM3Ripple();
  return (
    <button
      type="button"
      {...rest}
      onPointerDown={(e) => {
        triggerRipple(e);
        onPointerDown?.(e);
      }}
      className={`m3-icon-btn text-onSurface shrink-0 ${className}`}
    >
      <M3RippleLayer ripples={ripples} />
      <span className="relative z-10 inline-flex items-center justify-center">{children}</span>
    </button>
  );
};

export function App() {
  const [tab, setTab] = useState<TabId>('dashboard');
  const [railExpanded, setRailExpanded] = useState(true);
  const [loading, setLoading] = useState(true);
  const [mistakeSubpageHidden, setMistakeSubpageHidden] = useState(false);
  const [chatMobileNavVisible, setChatMobileNavVisible] = useState(true);
  const [chatHeaderTitle, setChatHeaderTitle] = useState<string | null>(null);
  const openChatComposerOnEnterRef = useRef(false);
  const chatActionRef = useRef<{ openDrawer: () => void; newChat: () => void } | null>(null);
  const [headerScrolled, setHeaderScrolled] = useState(false);
  const [fabExtended, setFabExtended] = useState(true);
  const [mistakeNavIntent, setMistakeNavIntent] = useState<MistakeNavIntent | null>(null);
  const [practiceNavTarget, setPracticeNavTarget] = useState<{ setId: string; nonce: number } | null>(
    null,
  );
  const [pendingMistakeForChat, setPendingMistakeForChat] = useState<ChatMistakePayload | null>(null);
  const [queueJobs, setQueueJobs] = useState<AnalysisQueueJob[]>([]);
  const queueJobsRef = useRef<AnalysisQueueJob[]>([]);
  queueJobsRef.current = queueJobs;
  const cancelledJobIdsRef = useRef<Set<string>>(new Set());
  const localVariantFifoRunningRef = useRef<boolean>(false);
  const practiceWriteChainRef = useRef<Promise<void>>(Promise.resolve());
  const syncedRemoteMistakeIdsRef = useRef<Set<string>>(new Set());
  const lastDbFingerprintRef = useRef<DbChangeFingerprint | null>(null);
  const lastDbCheckAtRef = useRef<number>(0);
  const lanSyncInFlightRef = useRef<boolean>(false);
  const lastLanSyncAtRef = useRef<number>(0);
  const pendingLanSyncTimerRef = useRef<number | null>(null);
  const [clipboardFallbackJob, setClipboardFallbackJob] = useState<AnalysisQueueJob | null>(null);

  const [globalTask, setGlobalTask] = useState<GlobalTaskState>({
    status: 'idle',
    title: '',
    detail: '',
  });

  const [snapshot, setSnapshot] = useState<AppSnapshot>({
    settings: DEFAULT_APP_SETTINGS,
    papers: [],
    questions: [],
    mistakes: [],
    kpStates: {},
    practiceSets: [],
    chatSessions: [],
  });

  // 响应式判断：适配 Linux 桌面 / 红米 Note 13 竖屏 / 红米 Note 13 横屏
  const [viewport, setViewport] = useState({
    width: typeof window !== 'undefined' ? window.innerWidth : 1024,
    height: typeof window !== 'undefined' ? window.innerHeight : 768,
  });

  useEffect(() => {
    const onResize = () =>
      setViewport({ width: window.innerWidth, height: window.innerHeight });
    window.addEventListener('resize', onResize);
    window.addEventListener('orientationchange', onResize);
    return () => {
      window.removeEventListener('resize', onResize);
      window.removeEventListener('orientationchange', onResize);
    };
  }, []);

  const isAndroid = useMemo(() => isAndroidApp(), []);
  // >=600px 或横屏时启用左侧 Sidebar + 双栏分屏
  const isLandscapeOrTablet = viewport.width >= 600 || (viewport.width > viewport.height && viewport.width >= 540);
  const isDesktop = viewport.width >= 960;

  const tabRef = useRef<TabId>(tab);
  tabRef.current = tab;

  useEffect(() => {
    if (isAndroid && (tab === 'papers' || tab === 'practice')) {
      setTab('dashboard');
    }
    if (tab !== 'mistakes') {
      setMistakeSubpageHidden(false);
    }
    if (tab === 'chat') {
      if (openChatComposerOnEnterRef.current) {
        openChatComposerOnEnterRef.current = false;
      } else {
        setChatMobileNavVisible(true);
      }
    }
    setHeaderScrolled(false);
    setFabExtended(true);
  }, [isAndroid, tab]);

  const handleActiveScroll = useCallback((scrollTop: number, deltaY: number) => {
    setHeaderScrolled(scrollTop > 8);
    if (tabRef.current === 'dashboard' || tabRef.current === 'mistakes') {
      if (deltaY > 6 && scrollTop > 40) {
        setFabExtended(false);
      } else if (deltaY < -4 || scrollTop <= 24) {
        setFabExtended(true);
      }
    }
  }, []);

  useEffect(() => {
    return registerBackHandler(20, () => {
      if (tabRef.current !== 'dashboard') {
        setTab('dashboard');
        return true;
      }
      return false;
    });
  }, []);

  useEffect(() => {
    (async () => {
      try {
        const loaded = await repository.loadAll();
        setSnapshot(loaded);
        applyMaterialYouTheme(loaded.settings.theme, { useM3Mobile: isAndroid });
        try {
          const pendingJobs = await repository.loadPendingQueueJobs();
          if (pendingJobs.length > 0) {
            const restored = pendingJobs.map((j) => ({
              ...j,
              status: 'waiting' as const,
              persistedPending: true,
            }));
            commitQueueJobs((prev) => {
              const existingIds = new Set(prev.map((x) => x.id));
              return [...prev, ...restored.filter((x) => !existingIds.has(x.id))];
            });
          }
        } catch {
          // 忽略暂存队列读取失败，避免阻塞主应用启动
        }
        if (!isAndroid) {
          const fp = await repository.getDbChangeFingerprint();
          if (fp) {
            lastDbFingerprintRef.current = fp;
            lastDbCheckAtRef.current = Date.now();
          }
        }
      } finally {
        setLoading(false);
      }
    })();
  }, []);

  useEffect(() => {
    applyMaterialYouTheme(snapshot.settings.theme, { useM3Mobile: isAndroid });
  }, [snapshot.settings.theme, isAndroid]);

  useEffect(() => {
    if (isAndroid || !isTauriRuntime() || loading) return;
    let cancelled = false;
    const timer = window.setTimeout(async () => {
      try {
        const meta = await antigravityBridgeApi.fetchMeta(snapshotRef.current.settings.ai);
        if (cancelled) return;
        const models = Array.isArray(meta.availableModels) ? meta.availableModels : [];
        if (models.length > 0) {
          const prevLen = snapshotRef.current.settings.ai.antigravityModelsCache?.length ?? 0;
          if (prevLen !== models.length) {
            void handleUpdateAiSettings({ antigravityModelsCache: models });
          }
        }
      } catch {
        // 本机服务未启动或暂不可达时静默忽略，实际调用时由后端自动唤醒
      }
    }, 600);
    return () => {
      cancelled = true;
      window.clearTimeout(timer);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [isAndroid, loading]);

  const profile = useMemo(
    () => buildScientificProfile(snapshot.kpStates, snapshot.mistakes),
    [snapshot.kpStates, snapshot.mistakes],
  );

  const dueMistakeCount = useMemo(
    () => snapshot.mistakes.filter((m) => isMistakeDue(m)).length,
    [snapshot.mistakes],
  );

  const navItems: PrismNavItem<TabId>[] = useMemo(() => {
    const all: PrismNavItem<TabId>[] = [
      { id: 'dashboard', label: '概览', icon: LayoutDashboard },
      { id: 'papers', label: '试卷库', icon: BookOpen },
      { id: 'mistakes', label: '错题本', icon: FileWarning, badgeCount: dueMistakeCount || undefined },
      { id: 'chat', label: '对话', icon: MessageSquare },
      { id: 'practice', label: '组卷', icon: Wand2 },
      { id: 'settings', label: '设置', icon: Settings },
    ];
    return isAndroid
      ? all.filter(
          (it) =>
            it.id === 'dashboard' ||
            it.id === 'mistakes' ||
            it.id === 'chat' ||
            it.id === 'settings',
        )
      : all;
  }, [dueMistakeCount, isAndroid]);

  const refreshFromDesktopDb = useCallback(async (force = false) => {
    if (isAndroid) return;
    const now = Date.now();
    if (!force && now - lastDbCheckAtRef.current < 1500) {
      return;
    }
    lastDbCheckAtRef.current = now;
    try {
      const fp = await repository.getDbChangeFingerprint();
      const prevFp = lastDbFingerprintRef.current;
      if (!force && fp && prevFp && fp.combined === prevFp.combined) {
        return;
      }
      const needPapers = force || !fp || !prevFp || fp.paperSig !== prevFp.paperSig;
      const reloaded = await repository.reloadMistakesAndKpStates({
        includePapers: needPapers,
      });
      if (!reloaded) return;
      if (fp) {
        lastDbFingerprintRef.current = fp;
      }
      setSnapshot((prev) => ({
        ...prev,
        papers: reloaded.papers ?? prev.papers,
        questions: reloaded.questions ?? prev.questions,
        mistakes: reloaded.mistakes,
        deletedMistakes: reloaded.deletedMistakes,
        kpStates: reloaded.kpStates,
      }));
    } catch {
      // ignore reload failures
    }
  }, [isAndroid]);

  useEffect(() => {
    if (isAndroid) return;
    const onFocus = () => void refreshFromDesktopDb();
    const onVis = () => {
      if (document.visibilityState === 'visible') {
        void refreshFromDesktopDb();
      }
    };
    window.addEventListener('focus', onFocus);
    document.addEventListener('visibilitychange', onVis);
    return () => {
      window.removeEventListener('focus', onFocus);
      document.removeEventListener('visibilitychange', onVis);
    };
  }, [isAndroid, refreshFromDesktopDb]);

  useEffect(() => {
    if (!isAndroid && (tab === 'mistakes' || tab === 'dashboard')) {
      void refreshFromDesktopDb();
    }
  }, [isAndroid, tab, refreshFromDesktopDb]);

  const snapshotRef = useRef(snapshot);
  snapshotRef.current = snapshot;

  const syncWithAntigravityBridge = useCallback(
    async (opts?: { force?: boolean; silent?: boolean }): Promise<LanMistakeSyncReport | null> => {
      if (!isTauriRuntime()) return null;
      const ai = snapshotRef.current.settings.ai;
      const host = (ai.antigravityHost || '').trim();
      const token = (ai.antigravityToken || '').trim();
      if (!host || !token || isLoopbackBridgeHost(host)) {
        return null;
      }
      if (lanSyncInFlightRef.current) return null;
      const now = Date.now();
      if (!opts?.force && now - lastLanSyncAtRef.current < 12000) {
        return null;
      }

      lanSyncInFlightRef.current = true;
      try {
        const cur = snapshotRef.current;
        const manifest = buildMistakeSyncManifest(cur.mistakes);
        const diffRes = await antigravityBridgeApi.syncMistakesDiff(ai, {
          clientMistakes: manifest as unknown as Array<Record<string, unknown>>,
          deletedMistakes: cur.deletedMistakes ?? {},
          kpStates: cur.kpStates,
        });
        if (!diffRes.ok) {
          throw new Error('电脑端同步接口返回异常状态');
        }

        const upsertMap = new Map<string, MistakeRecord>();
        for (const raw of diffRes.pushToClient ?? []) {
          const rec = raw as unknown as MistakeRecord;
          if (rec?.id) {
            upsertMap.set(rec.id, rec);
          }
        }

        let finalDeleted = mergeDeletedMistakesMaps(cur.deletedMistakes, diffRes.deletedMistakes);
        let finalKpStates: Record<string, KpMasteryState> = {
          ...cur.kpStates,
          ...((diffRes.kpStates ?? {}) as unknown as Record<string, KpMasteryState>),
        };
        const replacedClientIds = new Set<string>();
        let pushedCount = 0;

        const needIds = Array.isArray(diffRes.needFromClient) ? diffRes.needFromClient : [];
        if (needIds.length > 0) {
          const needSet = new Set(needIds);
          const recordsToPush = snapshotRef.current.mistakes.filter((m) => needSet.has(m.id));
          if (recordsToPush.length > 0) {
            const pushRes = await antigravityBridgeApi.syncMistakesPush(ai, {
              records: recordsToPush as unknown as Array<Record<string, unknown>>,
              deletedMistakes: finalDeleted,
              kpStates: finalKpStates,
            });
            if (!pushRes.ok) {
              throw new Error('上传变更错题到电脑端失败');
            }
            pushedCount = recordsToPush.length;
            for (const raw of pushRes.mergedRecords ?? []) {
              const rec = raw as unknown as MistakeRecord;
              if (rec?.id) {
                upsertMap.set(rec.id, rec);
              }
            }
            for (const oldId of pushRes.replacedClientIds ?? []) {
              if (oldId) replacedClientIds.add(oldId);
            }
            finalDeleted = mergeDeletedMistakesMaps(finalDeleted, pushRes.deletedMistakes);
            if (pushRes.kpStates) {
              finalKpStates = {
                ...finalKpStates,
                ...(pushRes.kpStates as unknown as Record<string, KpMasteryState>),
              };
            }
          }
        }

        const latest = snapshotRef.current;
        const latestById = new Map<string, MistakeRecord>();
        for (const m of latest.mistakes) {
          latestById.set(m.id, m);
        }

        const upsertList: MistakeRecord[] = [];
        for (const inc of upsertMap.values()) {
          const localCur = latestById.get(inc.id);
          if (
            localCur &&
            getMistakeContentUpdatedAt(localCur) > getMistakeContentUpdatedAt(inc)
          ) {
            continue;
          }
          upsertList.push(inc);
        }

        const deleteIdSet = new Set<string>(replacedClientIds);
        for (const m of latest.mistakes) {
          const delAt = finalDeleted[m.id] ?? 0;
          if (delAt > 0 && delAt >= getMistakeContentUpdatedAt(m)) {
            deleteIdSet.add(m.id);
          }
        }
        const deleteIds = Array.from(deleteIdSet);

        const prevDeleted = latest.deletedMistakes ?? {};
        const deletedMapChanged =
          Object.keys(finalDeleted).length !== Object.keys(prevDeleted).length ||
          Object.entries(finalDeleted).some(([k, v]) => prevDeleted[k] !== v);

        if (upsertList.length > 0 || deleteIds.length > 0 || deletedMapChanged) {
          await repository.applyLanMistakeSyncDelta({
            upsertMistakes: upsertList,
            deleteMistakeIds: deleteIds,
            deletedMistakes: finalDeleted,
            kpStates: finalKpStates,
          });

          setSnapshot((prev) => {
            const mMap = new Map<string, MistakeRecord>();
            for (const m of prev.mistakes) mMap.set(m.id, m);
            for (const u of upsertList) mMap.set(u.id, u);
            for (const did of deleteIds) mMap.delete(did);
            const nextMistakes = Array.from(mMap.values()).sort(
              (a, b) => b.createdAt - a.createdAt,
            );
            const nextQuestions =
              deleteIds.length > 0
                ? prev.questions.filter((q) => {
                    if (!q.id.startsWith('q_from_')) return true;
                    return !deleteIdSet.has(q.id.slice('q_from_'.length));
                  })
                : prev.questions;
            return {
              ...prev,
              mistakes: nextMistakes,
              questions: nextQuestions,
              deletedMistakes: finalDeleted,
              kpStates: { ...prev.kpStates, ...finalKpStates },
            };
          });
        }

        lastLanSyncAtRef.current = Date.now();
        return {
          pulledCount: diffRes.pushToClient?.length ?? 0,
          pushedCount,
          deletedLocalCount: deleteIds.length,
          deletedRemoteCount: diffRes.serverDeletedCount ?? 0,
          totalMistakes: diffRes.serverMistakeCount ?? snapshotRef.current.mistakes.length,
        };
      } catch (err) {
        if (!opts?.silent) {
          throw err;
        }
        return null;
      } finally {
        lanSyncInFlightRef.current = false;
      }
    },
    [],
  );

  const scheduleBackgroundLanSync = useCallback(() => {
    if (!isTauriRuntime()) return;
    const ai = snapshotRef.current.settings.ai;
    if (!ai.antigravityHost?.trim() || !ai.antigravityToken?.trim() || isLoopbackBridgeHost(ai.antigravityHost)) {
      return;
    }
    if (pendingLanSyncTimerRef.current !== null) {
      window.clearTimeout(pendingLanSyncTimerRef.current);
    }
    pendingLanSyncTimerRef.current = window.setTimeout(() => {
      pendingLanSyncTimerRef.current = null;
      void syncWithAntigravityBridge({ force: true, silent: true });
    }, 1000);
  }, [syncWithAntigravityBridge]);

  const bridgeHostCfg = snapshot.settings.ai.antigravityHost ?? '';
  const bridgeTokenCfg = snapshot.settings.ai.antigravityToken ?? '';

  useEffect(() => {
    if (loading) return;
    if (!bridgeHostCfg.trim() || !bridgeTokenCfg.trim() || isLoopbackBridgeHost(bridgeHostCfg)) {
      return;
    }
    void syncWithAntigravityBridge({ force: true, silent: true });

    const onFocus = () => void syncWithAntigravityBridge({ force: false, silent: true });
    const onVis = () => {
      if (document.visibilityState === 'visible') {
        void syncWithAntigravityBridge({ force: false, silent: true });
      }
    };
    window.addEventListener('focus', onFocus);
    document.addEventListener('visibilitychange', onVis);
    return () => {
      window.removeEventListener('focus', onFocus);
      document.removeEventListener('visibilitychange', onVis);
    };
  }, [loading, bridgeHostCfg, bridgeTokenCfg, syncWithAntigravityBridge]);

  useEffect(() => {
    if (!loading && (tab === 'mistakes' || tab === 'dashboard')) {
      void syncWithAntigravityBridge({ force: false, silent: true });
    }
  }, [loading, tab, syncWithAntigravityBridge]);

  useEffect(() => {
    return () => {
      if (pendingLanSyncTimerRef.current !== null) {
        window.clearTimeout(pendingLanSyncTimerRef.current);
      }
    };
  }, []);

  const handleUpdateSettings = useCallback(async (next: AppSettingsState) => {
    await repository.saveSettings(next);
    setSnapshot((prev) => ({ ...prev, settings: next }));
  }, []);

  const handleUpdateAiSettings = useCallback(async (patch: Partial<AiSettings>) => {
    const cur = snapshotRef.current;
    const next: AppSettingsState = {
      ...cur.settings,
      ai: { ...cur.settings.ai, ...patch },
    };
    await repository.saveSettings(next);
    setSnapshot((prev) => ({ ...prev, settings: next }));
  }, []);

  const handleImportDemo = useCallback(
    async (mode: 'merge' | 'overwrite' = 'merge'): Promise<MergeSummary | null> => {
      const demo = buildDemoSeedData();
      const cur = snapshotRef.current;
      if (mode === 'overwrite') {
        const nextSnap: AppSnapshot = {
          ...cur,
          papers: demo.papers,
          questions: demo.questions,
          mistakes: demo.mistakes,
          kpStates: demo.kpStates,
        };
        await repository.restoreSnapshot(nextSnap);
        setSnapshot(nextSnap);
        return null;
      }
      const { merged, summary } = await repository.mergeSnapshot(
        cur,
        {
          papers: demo.papers,
          questions: demo.questions,
          mistakes: demo.mistakes,
          kpStates: demo.kpStates,
        },
        { importSettings: false, syncMistakesToBank: true },
      );
      setSnapshot(merged);
      return summary;
    },
    [],
  );

  const handleImportDemoMerge = useCallback(() => {
    void handleImportDemo('merge');
  }, [handleImportDemo]);

  const handleMergeSnapshot = useCallback(
    async (
      incoming: Partial<AppSnapshot>,
      options: MergeSnapshotOptions = {},
    ): Promise<MergeSummary> => {
      const { merged, summary } = await repository.mergeSnapshot(
        snapshotRef.current,
        incoming,
        options,
      );
      setSnapshot(merged);
      return summary;
    },
    [],
  );

  const handleSyncMistakesToBank = useCallback(async (): Promise<number> => {
    const cur = snapshotRef.current;
    const { papers, questions, addedCount } = syncMissingMistakesToBank(
      cur.papers,
      cur.questions,
      cur.mistakes,
    );
    if (addedCount > 0) {
      const nextSnap: AppSnapshot = { ...cur, papers, questions };
      await repository.restoreSnapshot(nextSnap);
      setSnapshot(nextSnap);
    }
    return addedCount;
  }, []);

  const handleSavePaper = useCallback(async (paper: PaperRecord, qs: QuestionBankItem[]) => {
    await repository.savePaperWithQuestions(paper, qs);
    setSnapshot((prev) => ({
      ...prev,
      papers: [paper, ...prev.papers.filter((p) => p.id !== paper.id)],
      questions: [...qs, ...prev.questions.filter((q) => q.paperId !== paper.id)],
    }));
  }, []);

  const handleDeletePaper = useCallback(async (paperId: string) => {
    await repository.deletePaper(paperId);
    setSnapshot((prev) => ({
      ...prev,
      papers: prev.papers.filter((p) => p.id !== paperId),
      questions: prev.questions.filter((q) => q.paperId !== paperId),
    }));
  }, []);

  const handleUpdateQuestion = useCallback(async (q: QuestionBankItem) => {
    await repository.upsertQuestion(q);
    setSnapshot((prev) => ({
      ...prev,
      questions: prev.questions.map((x) => (x.id === q.id ? q : x)),
    }));
  }, []);

  const handleAddMistake = useCallback(async (m: MistakeRecord, syncToBank = true) => {
    const cur = snapshotRef.current;
    const nextKpStates = await repository.saveMistakeAndUpdateState(m, cur.kpStates);
    let nextPapers = cur.papers;
    let nextQuestions = cur.questions;

    if (syncToBank) {
      const existingAutoPaper = cur.papers.find((p) => p.id === AUTO_MISTAKE_PAPER_ID);
      const autoPaper = existingAutoPaper ?? buildMistakeAutoPaper(m.createdAt);
      const existingAutoCount = cur.questions.filter(
        (q) => q.paperId === AUTO_MISTAKE_PAPER_ID,
      ).length;
      const bankItem = mistakeToQuestionBankItem(m, existingAutoCount + 1);
      const updatedAutoQs = [bankItem, ...cur.questions.filter((q) => q.paperId === AUTO_MISTAKE_PAPER_ID)];
      await repository.savePaperWithQuestions(autoPaper, updatedAutoQs);
      nextPapers = [autoPaper, ...cur.papers.filter((p) => p.id !== AUTO_MISTAKE_PAPER_ID)];
      nextQuestions = [bankItem, ...cur.questions.filter((q) => q.id !== bankItem.id)];
    }

    setSnapshot((prev) => {
      const nextDel = { ...(prev.deletedMistakes ?? {}) };
      delete nextDel[m.id];
      return {
        ...prev,
        papers: nextPapers,
        questions: nextQuestions,
        mistakes: [m, ...prev.mistakes.filter((x) => x.id !== m.id)],
        deletedMistakes: nextDel,
        kpStates: nextKpStates,
      };
    });
    scheduleBackgroundLanSync();
  }, [scheduleBackgroundLanSync]);

  const handleReviewFsrs = useCallback(
    async (m: MistakeRecord, rating: FsrsRating) => {
      const { mistake, kpStates } = await repository.reviewMistakeFsrs(
        m,
        rating,
        snapshotRef.current.kpStates,
      );
      setSnapshot((prev) => ({
        ...prev,
        mistakes: prev.mistakes.map((x) => (x.id === mistake.id ? mistake : x)),
        kpStates,
      }));
      scheduleBackgroundLanSync();
    },
    [scheduleBackgroundLanSync],
  );

  const handleDeleteMistake = useCallback(
    async (id: string) => {
      const deletedAt = await repository.deleteMistake(id);
      setSnapshot((prev) => ({
        ...prev,
        mistakes: prev.mistakes.filter((m) => m.id !== id),
        questions: prev.questions.filter((q) => q.id !== `q_from_${id}`),
        deletedMistakes: { ...(prev.deletedMistakes ?? {}), [id]: deletedAt },
      }));
      scheduleBackgroundLanSync();
    },
    [scheduleBackgroundLanSync],
  );

  const handleUpdateMistake = useCallback(
    async (m: MistakeRecord) => {
      const saved = await repository.updateMistake(m);
      setSnapshot((prev) => {
        const nextDel = { ...(prev.deletedMistakes ?? {}) };
        delete nextDel[saved.id];
        return {
          ...prev,
          mistakes: prev.mistakes.map((x) => (x.id === saved.id ? saved : x)),
          deletedMistakes: nextDel,
        };
      });
      scheduleBackgroundLanSync();
    },
    [scheduleBackgroundLanSync],
  );

  const handleSavePracticeSet = useCallback(async (ps: PracticeSetRecord) => {
    await repository.savePracticeSet(ps);
    setSnapshot((prev) => ({
      ...prev,
      practiceSets: [ps, ...prev.practiceSets.filter((x) => x.id !== ps.id)],
    }));
  }, []);

  const handleDeletePracticeSet = useCallback(async (practiceSetId: string) => {
    // 先取消并清理属于该试卷的所有变式改编队列任务，避免残留任务继续写回或产生失效跳转
    const relatedJobs = queueJobsRef.current.filter(
      (j) => j.taskKind === 'variant' && j.variantMeta?.practiceSetId === practiceSetId,
    );
    if (relatedJobs.length > 0) {
      for (const j of relatedJobs) {
        cancelledJobIdsRef.current.add(j.id);
      }
      const nextJobs = queueJobsRef.current.filter(
        (j) => !(j.taskKind === 'variant' && j.variantMeta?.practiceSetId === practiceSetId),
      );
      queueJobsRef.current = nextJobs;
      setQueueJobs(nextJobs);
    }

    // 串行入队执行数据库删除与内存状态更新，防止与并发变式写入竞态
    const runDelete = async () => {
      await repository.deletePracticeSet(practiceSetId);
      const nextSets = snapshotRef.current.practiceSets.filter((s) => s.id !== practiceSetId);
      snapshotRef.current = { ...snapshotRef.current, practiceSets: nextSets };
      setSnapshot((prev) => ({
        ...prev,
        practiceSets: prev.practiceSets.filter((s) => s.id !== practiceSetId),
      }));
    };
    const nextChain = practiceWriteChainRef.current.then(runDelete, runDelete);
    practiceWriteChainRef.current = nextChain;
    await nextChain;
  }, []);

  /**
   * 串行化写入同构变式改编结果到指定练习卷，彻底防止并发 API 任务几乎同时完成时互相覆盖题项。
   */
  const applyVariantResultToPracticeSet = useCallback(
    async (
      practiceSetId: string,
      targetOrder: number,
      variant: VariantGenPayload,
      verifiedStatus: 'verified' | 'pending' | 'unverified',
      verifyIssues?: string,
    ): Promise<boolean> => {
      let applied = false;
      const runWrite = async () => {
        const curSet = snapshotRef.current.practiceSets.find((s) => s.id === practiceSetId);
        if (!curSet) return;
        const updatedSet = applyVariantPayloadToPracticeSet(
          curSet,
          targetOrder,
          variant,
          verifiedStatus,
          verifyIssues,
        );
        await repository.savePracticeSet(updatedSet);
        const nextSets = snapshotRef.current.practiceSets.map((s) =>
          s.id === practiceSetId ? updatedSet : s,
        );
        snapshotRef.current = { ...snapshotRef.current, practiceSets: nextSets };
        setSnapshot((prev) => ({
          ...prev,
          practiceSets: prev.practiceSets.map((s) => (s.id === practiceSetId ? updatedSet : s)),
        }));
        applied = true;
      };
      const nextChain = practiceWriteChainRef.current.then(runWrite, runWrite);
      practiceWriteChainRef.current = nextChain;
      await nextChain;
      return applied;
    },
    [],
  );

  const handleOpenPracticeSet = useCallback((practiceSetId: string) => {
    setPracticeNavTarget({ setId: practiceSetId, nonce: Date.now() + Math.random() });
    setTab('practice');
  }, []);

  const handleRestoreSnapshot = useCallback(async (snap: AppSnapshot) => {
    await repository.restoreSnapshot(snap);
    setSnapshot(snap);
  }, []);

  const switchToClipboardMode = useCallback(() => {
    const cur = snapshotRef.current;
    void handleUpdateSettings({
      ...cur.settings,
      ai: { ...cur.settings.ai, mode: 'clipboard' },
    });
  }, [handleUpdateSettings]);

  const handleNavigateMistakes = useCallback((intent: Omit<MistakeNavIntent, 'nonce'>) => {
    setMistakeNavIntent({
      ...intent,
      nonce: Date.now() + Math.random(),
    });
    setTab('mistakes');
  }, []);

  const handleOpenMistakeComposer = useCallback(
    () => handleNavigateMistakes({ openComposer: true }),
    [handleNavigateMistakes],
  );

  const handleSaveChatSession = useCallback(async (session: ChatSession) => {
    await repository.saveChatSession(session);
    setSnapshot((prev) => {
      const prevList = prev.chatSessions ?? [];
      const nextList = [session, ...prevList.filter((s) => s.id !== session.id)].sort(
        (a, b) => b.updatedAt - a.updatedAt,
      );
      return { ...prev, chatSessions: nextList };
    });
  }, []);

  const handleDeleteChatSession = useCallback(async (sessionId: string) => {
    await repository.deleteChatSession(sessionId);
    setSnapshot((prev) => ({
      ...prev,
      chatSessions: (prev.chatSessions ?? []).filter((s) => s.id !== sessionId),
    }));
  }, []);

  const handleAddMistakeToChat = useCallback((m: MistakeRecord) => {
    const kpName = KP_MAP[m.primaryKpId]?.name ?? m.primaryKpId;
    const causeLabel = ERROR_CAUSES[m.errorCause]?.label ?? m.errorCause;
    setPendingMistakeForChat({
      mistakeId: m.id,
      title: m.title,
      primaryKpId: m.primaryKpId,
      kpName,
      errorCause: causeLabel,
      stemLatex: m.stemLatex,
      images: getMistakeImages(m),
      shanghaiSolutionMd: m.shanghaiSolutionMd,
      finalAnswer: m.finalAnswer || '',
    });
    openChatComposerOnEnterRef.current = true;
    setChatMobileNavVisible(false);
    setTab('chat');
  }, []);

  const commitQueueJobs = useCallback(
    (updater: (prev: AnalysisQueueJob[]) => AnalysisQueueJob[]): AnalysisQueueJob[] => {
      const next = updater(queueJobsRef.current);
      queueJobsRef.current = next;
      setQueueJobs(next);
      return next;
    },
    [],
  );

  const persistWaitingJobs = useCallback((jobs: AnalysisQueueJob[]) => {
    void repository.savePendingQueueJobs(jobs);
  }, []);

  const runLocalApiQueueJob = useCallback(
    async (job: AnalysisQueueJob) => {
      const aiSettings = snapshotRef.current.settings.ai;
      try {
        const promptText = buildMistakeAnalyzePrompt(
          job.userNote || undefined,
          job.images.length || 1,
          {
            enableCodeExecution: job.provider === 'api' && job.enableCodeExecution,
            confirmedStemLatex: job.confirmedStemLatex,
          },
        );
        const mediaBlocks = job.images.map((img) => ({
          type: 'image',
          data: img.base64,
          mime_type: img.mimeType,
        }));

        const { data, codeLogs, modelUsed, retryCount, codeExecutionUsed } =
          await runGeminiTask<AnalyzedMistakePayload>({
            settings: aiSettings,
            promptText,
            systemInstruction: SHANGHAI_EXAM_NORMS,
            mediaBlocks,
            thinkingLevel:
              job.provider === 'api' ? (job.effort as GeminiThinkingLevel) : undefined,
            deepseekReasoningEffort:
              job.provider === 'deepseek' ? (job.effort as DeepSeekReasoningEffort) : undefined,
            overrideModel: job.modelId,
            useCodeExecution: job.provider === 'api' && job.enableCodeExecution,
            forceEngine: job.provider === 'deepseek' ? 'deepseek' : 'api',
          });

        if (cancelledJobIdsRef.current.has(job.id)) return;
        if (job.confirmedStemLatex) {
          data.stem_latex = job.confirmedStemLatex;
        }
        const { record } = buildMistakeRecordFromPayload({
          payload: data,
          codeLogs,
          rawImageDataUrls: job.images.map((u) => u.dataUrl),
          meta: {
            modelUsed: modelUsed || job.modelLabel,
            retryCount,
            codeExecutionUsed,
            usedDeepSeekFallback: false,
          },
        });
        if (cancelledJobIdsRef.current.has(job.id)) return;

        await handleAddMistake(record, job.syncToBank);
        commitQueueJobs((prev) =>
          prev.map((x) =>
            x.id === job.id
              ? {
                  ...x,
                  status: 'completed',
                  finishedAt: Date.now(),
                  persistedPending: false,
                  stemPreview: extractStemPreview(record.stemLatex, 64),
                  progressText: '解析完成并已写入错题本',
                  resultMistakeId: record.id,
                  resultRecord: record,
                }
              : x,
          ),
        );
        if (job.persistedPending) {
          void repository.deletePendingQueueJob(job.id);
        }
      } catch (err) {
        if (cancelledJobIdsRef.current.has(job.id)) return;
        const msg = formatErrorMessage(err);
        commitQueueJobs((prev) =>
          prev.map((x) =>
            x.id === job.id
              ? {
                  ...x,
                  status: 'failed',
                  finishedAt: Date.now(),
                  errorMsg: msg,
                  rateLimited: msg.startsWith('RATE_LIMITED:'),
                  serviceUnavailable: msg.startsWith('SERVICE_UNAVAILABLE:'),
                  progressText: '解析失败',
                }
              : x,
          ),
        );
      }
    },
    [commitQueueJobs, handleAddMistake],
  );

  const runVariantQueueJob = useCallback(
    async (job: AnalysisQueueJob) => {
      const meta = job.variantMeta;
      if (!meta) return;
      const aiSettings = snapshotRef.current.settings.ai;
      const cfg: VariantAdaptConfig = {
        provider: job.provider,
        model: job.modelId,
        effort: job.effort,
        enableIndependentVerify: meta.enableIndependentVerify,
        enableCodeExecution: job.enableCodeExecution,
      };
      const totalSteps = meta.enableIndependentVerify ? 2 : 1;

      try {
        setQueueJobs((prev) =>
          prev.map((x) =>
            x.id === job.id
              ? {
                  ...x,
                  status: 'running',
                  startedAt: x.startedAt ?? Date.now(),
                  progressText: `第 ${meta.itemOrder} 题 [1/${totalSteps}] 正在调用 ${job.modelLabel} 生成同构变式...`,
                }
              : x,
          ),
        );

        const genPrompt = buildVariantGeneratePrompt(
          meta.originalStemLatex,
          meta.kpName,
          meta.difficulty,
          meta.errorFocus,
        );
        const { data: genData } = await runVariantAdaptTask<VariantGenPayload>({
          settings: aiSettings,
          config: cfg,
          promptText: genPrompt,
          systemInstruction: SHANGHAI_EXAM_NORMS,
        });

        if (cancelledJobIdsRef.current.has(job.id)) return;

        const localCheck = verifyEquationHint(genData.math_check_expr);
        let verifiedStatus: 'verified' | 'pending' | 'unverified' = 'pending';
        let verifyNote = '';

        if (meta.enableIndependentVerify) {
          setQueueJobs((prev) =>
            prev.map((x) =>
              x.id === job.id
                ? {
                    ...x,
                    progressText: `第 ${meta.itemOrder} 题 [2/2] 独立上下文重做与端侧双重验算中...`,
                  }
                : x,
            ),
          );
          const verifyPrompt = buildVariantVerifyPrompt(
            genData.variant_stem_latex,
            genData.final_answer,
          );
          const { data: verifyData } = await runVariantAdaptTask<VariantVerifyPayload>({
            settings: aiSettings,
            config: cfg,
            promptText: verifyPrompt,
          });
          if (cancelledJobIdsRef.current.has(job.id)) return;

          const passed =
            verifyData.is_well_posed &&
            verifyData.matches_claimed &&
            localCheck.status !== 'mismatch';
          verifiedStatus = passed ? 'verified' : 'unverified';
          verifyNote = passed
            ? `独立重做答案一致 (${verifyData.independent_answer})；${localCheck.detail}`
            : `核验发现疑问：${verifyData.issues || localCheck.detail}`;
        } else {
          verifiedStatus = localCheck.status === 'verified' ? 'verified' : 'pending';
          verifyNote = `已按设置跳过独立重做（${job.modelLabel}）；${localCheck.detail}`;
        }

        if (cancelledJobIdsRef.current.has(job.id)) return;

        await applyVariantResultToPracticeSet(
          meta.practiceSetId,
          meta.itemOrder,
          genData,
          verifiedStatus,
          verifyNote,
        );

        if (cancelledJobIdsRef.current.has(job.id)) return;

        setQueueJobs((prev) =>
          prev.map((x) =>
            x.id === job.id
              ? {
                  ...x,
                  status: 'completed',
                  finishedAt: Date.now(),
                  stemPreview: extractStemPreview(genData.variant_stem_latex, 64) || x.stemPreview,
                  progressText:
                    verifiedStatus === 'verified'
                      ? `第 ${meta.itemOrder} 题变式改编完成 · 已双重验算`
                      : `第 ${meta.itemOrder} 题变式改编完成 · 建议人工复核`,
                }
              : x,
          ),
        );
      } catch (err) {
        if (cancelledJobIdsRef.current.has(job.id)) return;
        const msg = formatErrorMessage(err);
        setQueueJobs((prev) =>
          prev.map((x) =>
            x.id === job.id
              ? {
                  ...x,
                  status: 'failed',
                  finishedAt: Date.now(),
                  errorMsg: msg,
                  rateLimited: msg.startsWith('RATE_LIMITED:'),
                  serviceUnavailable: msg.startsWith('SERVICE_UNAVAILABLE:'),
                  progressText: `第 ${meta.itemOrder} 题改编失败`,
                }
              : x,
          ),
        );
      }
    },
    [applyVariantResultToPracticeSet],
  );

  /**
   * Antigravity 本机服务的组卷变式 FIFO 消费者：每次取队首 queued 变式任务执行，实时响应用户拖拽与上下调序。
   */
  const drainLocalVariantFifoQueue = useCallback(async () => {
    if (localVariantFifoRunningRef.current) return;
    localVariantFifoRunningRef.current = true;
    try {
      while (true) {
        const nextJob = queueJobsRef.current.find(
          (j) =>
            j.taskKind === 'variant' &&
            j.provider === 'antigravity' &&
            j.status === 'queued' &&
            !cancelledJobIdsRef.current.has(j.id),
        );
        if (!nextJob) break;
        await runVariantQueueJob(nextJob);
      }
    } finally {
      localVariantFifoRunningRef.current = false;
      const stillQueued = queueJobsRef.current.some(
        (j) =>
          j.taskKind === 'variant' &&
          j.provider === 'antigravity' &&
          j.status === 'queued' &&
          !cancelledJobIdsRef.current.has(j.id),
      );
      if (stillQueued) {
        window.setTimeout(() => void drainLocalVariantFifoQueue(), 50);
      }
    }
  }, [runVariantQueueJob]);

  const enqueueNewJobObject = useCallback(
    async (job: AnalysisQueueJob) => {
      cancelledJobIdsRef.current.delete(job.id);
      const nextJobs = [...queueJobsRef.current, job];
      queueJobsRef.current = nextJobs;
      setQueueJobs(nextJobs);

      if (job.taskKind === 'variant') {
        if (job.provider === 'api' || job.provider === 'deepseek') {
          void runVariantQueueJob(job);
        } else if (job.provider === 'antigravity') {
          void drainLocalVariantFifoQueue();
        }
        return;
      }

      if (job.provider === 'api' || job.provider === 'deepseek') {
        void runLocalApiQueueJob(job);
        return;
      }

      if (job.provider === 'antigravity') {
        try {
          await antigravityBridgeApi.enqueueJob(snapshotRef.current.settings.ai, {
            jobId: job.id,
            modelId: job.modelId,
            modelLabel: job.modelLabel,
            effort: job.effort,
            effortLabel: job.effortLabel,
            userNote: job.userNote,
            confirmedStemLatex: job.confirmedStemLatex,
            images: job.images,
            syncToBank: job.syncToBank,
          });
          if (cancelledJobIdsRef.current.has(job.id)) {
            void antigravityBridgeApi.cancelJob(snapshotRef.current.settings.ai, job.id);
            return;
          }
          setQueueJobs((prev) =>
            prev.map((x) =>
              x.id === job.id ? { ...x, remoteJobId: job.id } : x,
            ),
          );
        } catch (err) {
          const msg = formatErrorMessage(err);
          setQueueJobs((prev) =>
            prev.map((x) =>
              x.id === job.id
                ? {
                    ...x,
                    status: 'failed',
                    finishedAt: Date.now(),
                    errorMsg: `连接电脑端 Antigravity 队列失败：${msg}`,
                    progressText: '入队失败',
                  }
                : x,
            ),
          );
        }
      }
    },
    [runLocalApiQueueJob, runVariantQueueJob, drainLocalVariantFifoQueue],
  );

  const handleEnqueueVariantJobs = useCallback(
    (inputs: VariantQueueMeta[]) => {
      if (inputs.length === 0) return;
      const aiSettings = snapshotRef.current.settings.ai;
      const cfg = resolveVariantAdaptConfig(aiSettings);
      if (cfg.provider === 'clipboard') return;
      const summary = formatSelectionSummary(cfg);
      const isAgy = cfg.provider === 'antigravity';

      for (let i = 0; i < inputs.length; i++) {
        const meta = inputs[i];
        // 防重复：同一份练习卷同一题号若已在队列中或正在改编，跳过
        const dup = queueJobsRef.current.some(
          (j) =>
            j.taskKind === 'variant' &&
            (j.status === 'queued' || j.status === 'running') &&
            j.variantMeta?.practiceSetId === meta.practiceSetId &&
            j.variantMeta?.itemOrder === meta.itemOrder,
        );
        if (dup) continue;

        const now = Date.now() + i;
        const job: AnalysisQueueJob = {
          id: `vjob_${now}_${Math.random().toString(36).slice(2, 6)}`,
          taskKind: 'variant',
          provider: cfg.provider,
          modelId: cfg.model,
          modelLabel: summary.modelLabel,
          effort: cfg.effort,
          effortLabel: summary.effortLabel,
          status: isAgy ? 'queued' : 'running',
          createdAt: now,
          startedAt: isAgy ? undefined : now,
          stemPreview: `第 ${meta.itemOrder} 题 · ${extractStemPreview(meta.originalStemLatex, 56)}`,
          progressText: isAgy
            ? `排队等待本机 Antigravity FIFO 改编（第 ${meta.itemOrder} 题）...`
            : `第 ${meta.itemOrder} 题 [1/${meta.enableIndependentVerify ? 2 : 1}] 正在并发调用 ${summary.modelLabel} 生成变式...`,
          userNote: '',
          enableCodeExecution: cfg.enableCodeExecution,
          syncToBank: false,
          images: [],
          variantMeta: meta,
        };
        void enqueueNewJobObject(job);
      }
    },
    [enqueueNewJobObject],
  );

  const handleEnqueueMistakeJob = useCallback(
    (input: {
      selection: MistakeAnalyzeSelection;
      userNote: string;
      confirmedStemLatex?: string;
      images: QueuedImageInput[];
      enableCodeExecution: boolean;
      syncToBank: boolean;
    }) => {
      const aiSettings = snapshotRef.current.settings.ai;
      const summary = formatSelectionSummary(input.selection);
      const isAgy = input.selection.provider === 'antigravity';
      const modelId = isAgy
        ? buildAgyModelId(
            input.selection.model,
            input.selection.effort,
            aiSettings.antigravityModelsCache,
          )
        : input.selection.model;
      const stemPreview = input.confirmedStemLatex?.trim()
        ? extractStemPreview(input.confirmedStemLatex, 64)
        : input.userNote.trim()
          ? input.userNote.replace(/\s+/g, ' ').trim().slice(0, 64)
          : `待识图（${input.images.length} 张图片）`;

      const shouldHold = isAndroid && Boolean(aiSettings.queueHoldMode);
      if (shouldHold) {
        const job: AnalysisQueueJob = {
          id: `job_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
          provider: input.selection.provider,
          modelId,
          modelLabel: summary.modelLabel,
          effort: input.selection.effort,
          effortLabel: summary.effortLabel,
          status: 'waiting',
          createdAt: Date.now(),
          startedAt: undefined,
          stemPreview,
          progressText: '已暂存等待发送（可在队列页面调序后点击开始发送解析）',
          userNote: input.userNote,
          confirmedStemLatex: input.confirmedStemLatex,
          enableCodeExecution: input.enableCodeExecution,
          syncToBank: input.syncToBank,
          images: input.images,
          persistedPending: true,
        };
        cancelledJobIdsRef.current.delete(job.id);
        const nextJobs = commitQueueJobs((prev) => [...prev, job]);
        persistWaitingJobs(nextJobs);
        return;
      }

      const job: AnalysisQueueJob = {
        id: `job_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
        provider: input.selection.provider,
        modelId,
        modelLabel: summary.modelLabel,
        effort: input.selection.effort,
        effortLabel: summary.effortLabel,
        status: isAgy ? 'queued' : 'running',
        createdAt: Date.now(),
        startedAt: isAgy ? undefined : Date.now(),
        stemPreview,
        progressText: isAgy
          ? '正在发送到电脑端 Antigravity FIFO 队列...'
          : `正在并发调用 ${summary.modelLabel} 进行解析与验算...`,
        userNote: input.userNote,
        confirmedStemLatex: input.confirmedStemLatex,
        enableCodeExecution: input.enableCodeExecution,
        syncToBank: input.syncToBank,
        images: input.images,
      };
      void enqueueNewJobObject(job);
    },
    [commitQueueJobs, enqueueNewJobObject, isAndroid, persistWaitingJobs],
  );

  const handleStartWaitingJobs = useCallback(
    async (jobIds?: string[]) => {
      const idSet = jobIds && jobIds.length > 0 ? new Set(jobIds) : null;
      const targets = queueJobsRef.current.filter(
        (j) => j.status === 'waiting' && (!idSet || idSet.has(j.id)),
      );
      if (targets.length === 0) return;

      const targetIdSet = new Set(targets.map((t) => t.id));
      const nowBase = Date.now();
      const launchedMap = new Map<string, AnalysisQueueJob>();

      const nextJobs = commitQueueJobs((prev) =>
        prev.map((j) => {
          if (!targetIdSet.has(j.id)) return j;
          cancelledJobIdsRef.current.delete(j.id);
          if (j.provider === 'antigravity') {
            const updated: AnalysisQueueJob = {
              ...j,
              status: 'queued',
              startedAt: undefined,
              finishedAt: undefined,
              errorMsg: undefined,
              persistedPending: true,
              progressText: '正在发送到电脑端 Antigravity 队列...',
            };
            launchedMap.set(j.id, updated);
            return updated;
          }
          const updated: AnalysisQueueJob = {
            ...j,
            status: 'running',
            startedAt: nowBase,
            finishedAt: undefined,
            errorMsg: undefined,
            rateLimited: undefined,
            serviceUnavailable: undefined,
            persistedPending: true,
            progressText: `正在并发调用 ${j.modelLabel} 进行解析与验算...`,
          };
          launchedMap.set(j.id, updated);
          return updated;
        }),
      );
      persistWaitingJobs(nextJobs);

      for (const t of targets) {
        if (t.provider === 'api' || t.provider === 'deepseek') {
          const launched = launchedMap.get(t.id);
          if (launched) {
            void runLocalApiQueueJob(launched);
          }
        }
      }

      // Antigravity 通道严格按用户当前排队顺序逐条串行发送，保证电脑端 FIFO 顺序一致且断网可逐条保留回退
      const pendingAgyIds = new Set(
        targets.filter((t) => t.provider === 'antigravity').map((t) => t.id),
      );
      while (pendingAgyIds.size > 0) {
        const job = queueJobsRef.current.find(
          (j) =>
            pendingAgyIds.has(j.id) &&
            j.provider === 'antigravity' &&
            j.status === 'queued',
        );
        if (!job) break;
        pendingAgyIds.delete(job.id);

        if (cancelledJobIdsRef.current.has(job.id)) {
          void repository.deletePendingQueueJob(job.id);
          continue;
        }
        try {
          await antigravityBridgeApi.enqueueJob(snapshotRef.current.settings.ai, {
            jobId: job.id,
            modelId: job.modelId,
            modelLabel: job.modelLabel,
            effort: job.effort,
            effortLabel: job.effortLabel,
            userNote: job.userNote,
            confirmedStemLatex: job.confirmedStemLatex,
            images: job.images,
            syncToBank: job.syncToBank,
          });
          if (cancelledJobIdsRef.current.has(job.id)) {
            void antigravityBridgeApi.cancelJob(snapshotRef.current.settings.ai, job.id);
            void repository.deletePendingQueueJob(job.id);
            continue;
          }
          commitQueueJobs((prev) =>
            prev.map((x) =>
              x.id === job.id
                ? {
                    ...x,
                    remoteJobId: job.id,
                    persistedPending: false,
                    progressText: '已送达电脑端 Antigravity 队列等待解析...',
                  }
                : x,
            ),
          );
          void repository.deletePendingQueueJob(job.id);
        } catch (err) {
          if (cancelledJobIdsRef.current.has(job.id)) {
            void repository.deletePendingQueueJob(job.id);
            continue;
          }
          const msg = formatErrorMessage(err);
          const afterFail = commitQueueJobs((prev) =>
            prev.map((x) =>
              x.id === job.id
                ? {
                    ...x,
                    status: 'waiting',
                    startedAt: undefined,
                    finishedAt: undefined,
                    persistedPending: true,
                    errorMsg: `发送失败（已保留在待发送队列）：${msg}`,
                    progressText: '发送失败 · 已保留本地等待重发',
                  }
                : x,
            ),
          );
          persistWaitingJobs(afterFail);
        }
      }
    },
    [commitQueueJobs, persistWaitingJobs, runLocalApiQueueJob],
  );

  const hasActiveAgyJobs = useMemo(
    () =>
      queueJobs.some(
        (j) =>
          (j.taskKind ?? 'mistake') === 'mistake' &&
          j.provider === 'antigravity' &&
          (j.status === 'queued' || j.status === 'running'),
      ),
    [queueJobs],
  );

  useEffect(() => {
    if (!hasActiveAgyJobs) return;
    let disposed = false;

    const pollQueue = async () => {
      try {
        const res = await antigravityBridgeApi.getQueue(snapshotRef.current.settings.ai);
        if (disposed || !res.ok || !Array.isArray(res.jobs)) return;
        const remoteMap = new Map<string, Record<string, unknown>>();
        for (const r of res.jobs) {
          if (typeof r.id === 'string') {
            remoteMap.set(r.id, r);
          }
        }

        const recordsToPersist: MistakeRecord[] = [];
        let needDesktopReload = false;

        for (const j of queueJobsRef.current) {
          if ((j.taskKind ?? 'mistake') !== 'mistake' || j.provider !== 'antigravity') continue;
          const r = remoteMap.get(j.remoteJobId ?? j.id);
          if (!r) continue;
          if (r.status === 'completed' && r.record && typeof r.record === 'object') {
            const rec = r.record as MistakeRecord;
            if (!syncedRemoteMistakeIdsRef.current.has(rec.id)) {
              syncedRemoteMistakeIdsRef.current.add(rec.id);
              if (isAndroid) {
                if (!snapshotRef.current.mistakes.some((m) => m.id === rec.id)) {
                  recordsToPersist.push(rec);
                }
              } else {
                needDesktopReload = true;
              }
            }
          }
        }

        commitQueueJobs((prev) =>
          prev.map((j) => {
            if ((j.taskKind ?? 'mistake') !== 'mistake' || j.provider !== 'antigravity') return j;
            const r = remoteMap.get(j.remoteJobId ?? j.id);
            if (!r) return j;
            if (cancelledJobIdsRef.current.has(j.id) && r.status !== 'completed') {
              return j;
            }
            const nextStatus =
              typeof r.status === 'string'
                ? (r.status as AnalysisQueueJob['status'])
                : j.status;
            const rec =
              r.record && typeof r.record === 'object' ? (r.record as MistakeRecord) : j.resultRecord;
            if (nextStatus === 'completed' && j.persistedPending) {
              void repository.deletePendingQueueJob(j.id);
            }
            return {
              ...j,
              status: nextStatus,
              persistedPending: nextStatus === 'completed' ? false : j.persistedPending,
              startedAt: typeof r.startedAt === 'number' ? r.startedAt : j.startedAt,
              finishedAt: typeof r.finishedAt === 'number' ? r.finishedAt : j.finishedAt,
              stemPreview:
                typeof r.stemPreview === 'string' && r.stemPreview.trim()
                  ? r.stemPreview
                  : j.stemPreview,
              progressText:
                typeof r.progressText === 'string' ? r.progressText : j.progressText,
              errorMsg: typeof r.errorMsg === 'string' ? r.errorMsg : j.errorMsg,
              resultMistakeId: rec?.id ?? j.resultMistakeId,
              resultRecord: rec,
            };
          }),
        );

        for (const rec of recordsToPersist) {
          await handleAddMistake(rec, false);
        }
        if (needDesktopReload) {
          await refreshFromDesktopDb(true);
        }
      } catch {
        // tolerate transient LAN polling timeouts
      }
    };

    const timer = window.setInterval(() => void pollQueue(), 1200);
    return () => {
      disposed = true;
      window.clearInterval(timer);
    };
  }, [hasActiveAgyJobs, commitQueueJobs, handleAddMistake, isAndroid, refreshFromDesktopDb]);

  const handleCancelJob = useCallback((jobId: string) => {
    cancelledJobIdsRef.current.add(jobId);
    const target = queueJobsRef.current.find((j) => j.id === jobId);
    if (target?.status === 'waiting') {
      commitQueueJobs((prev) => prev.filter((j) => j.id !== jobId));
      void repository.deletePendingQueueJob(jobId);
      return;
    }
    commitQueueJobs((prev) =>
      prev.map((j) =>
        j.id === jobId
          ? {
              ...j,
              status: 'cancelled',
              finishedAt: Date.now(),
              persistedPending: false,
              progressText: j.taskKind === 'variant' ? '已取消变式改编' : '已取消解析',
            }
          : j,
      ),
    );
    void repository.deletePendingQueueJob(jobId);
    if (target && (target.taskKind ?? 'mistake') === 'mistake' && target.provider === 'antigravity') {
      void antigravityBridgeApi.cancelJob(
        snapshotRef.current.settings.ai,
        target.remoteJobId ?? target.id,
      );
    }
  }, [commitQueueJobs]);

  const syncRemoteAgyOrder = useCallback((nextJobs: AnalysisQueueJob[]) => {
    const orderedIds = nextJobs
      .filter(
        (j) =>
          (j.taskKind ?? 'mistake') === 'mistake' &&
          j.provider === 'antigravity' &&
          j.status === 'queued',
      )
      .map((j) => j.remoteJobId ?? j.id);
    if (orderedIds.length > 0) {
      void antigravityBridgeApi.reorderJobs(snapshotRef.current.settings.ai, orderedIds);
    }
  }, []);

  const handleMoveJob = useCallback(
    (jobId: string, action: 'up' | 'down' | 'top') => {
      const next = commitQueueJobs((prev) => moveQueuedJobByStep(prev, jobId, action));
      syncRemoteAgyOrder(next);
    },
    [commitQueueJobs, syncRemoteAgyOrder],
  );

  const handleReorderQueued = useCallback(
    (fromIdx: number, toIdx: number) => {
      const next = commitQueueJobs((prev) => reorderQueuedJobs(prev, fromIdx, toIdx));
      syncRemoteAgyOrder(next);
    },
    [commitQueueJobs, syncRemoteAgyOrder],
  );

  const handleMoveWaitingJob = useCallback(
    (jobId: string, action: 'up' | 'down' | 'top') => {
      const next = commitQueueJobs((prev) => moveWaitingJobByStep(prev, jobId, action));
      persistWaitingJobs(next);
    },
    [commitQueueJobs, persistWaitingJobs],
  );

  const handleReorderWaitingJobs = useCallback(
    (fromWaitingIdx: number, toWaitingIdx: number) => {
      const next = commitQueueJobs((prev) =>
        reorderWaitingJobs(prev, fromWaitingIdx, toWaitingIdx),
      );
      persistWaitingJobs(next);
    },
    [commitQueueJobs, persistWaitingJobs],
  );

  const handleRetryJob = useCallback(
    (oldJob: AnalysisQueueJob) => {
      const isAgy = oldJob.provider === 'antigravity';
      const isVariant = oldJob.taskKind === 'variant';
      if (oldJob.persistedPending) {
        void repository.deletePendingQueueJob(oldJob.id);
      }
      const newJob: AnalysisQueueJob = {
        ...oldJob,
        id: `${isVariant ? 'vjob' : 'job'}_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
        status: isAgy ? 'queued' : 'running',
        createdAt: Date.now(),
        startedAt: isAgy ? undefined : Date.now(),
        finishedAt: undefined,
        errorMsg: undefined,
        rateLimited: undefined,
        serviceUnavailable: undefined,
        remoteJobId: undefined,
        resultMistakeId: undefined,
        resultRecord: undefined,
        persistedPending: false,
        progressText: isVariant
          ? isAgy
            ? `重新排队等待本机 Antigravity 改编（第 ${oldJob.variantMeta?.itemOrder ?? ''} 题）...`
            : `正在重新并发调用 ${oldJob.modelLabel} 生成变式...`
          : isAgy
            ? '正在重新发送到电脑端队列...'
            : `正在重新并发调用 ${oldJob.modelLabel} 解析...`,
      };
      commitQueueJobs((prev) => prev.filter((x) => x.id !== oldJob.id));
      void enqueueNewJobObject(newJob);
    },
    [commitQueueJobs, enqueueNewJobObject],
  );

  const handleClearFinishedJobs = useCallback(() => {
    const removedPendingIds = queueJobsRef.current
      .filter(
        (j) =>
          j.status !== 'waiting' &&
          j.status !== 'queued' &&
          j.status !== 'running' &&
          j.persistedPending,
      )
      .map((j) => j.id);
    commitQueueJobs((prev) =>
      prev.filter(
        (j) => j.status === 'waiting' || j.status === 'queued' || j.status === 'running',
      ),
    );
    for (const id of removedPendingIds) {
      void repository.deletePendingQueueJob(id);
    }
  }, [commitQueueJobs]);

  const clipboardPacketForFallback = useMemo<ClipboardTaskPacket | null>(() => {
    if (!clipboardFallbackJob) return null;
    if (clipboardFallbackJob.taskKind === 'variant' && clipboardFallbackJob.variantMeta) {
      const vm = clipboardFallbackJob.variantMeta;
      return {
        title: `第 ${vm.itemOrder} 题 · 转用剪贴板完成变式改编`,
        promptText: buildVariantGeneratePrompt(
          vm.originalStemLatex,
          vm.kpName,
          vm.difficulty,
          vm.errorFocus,
        ),
        attachmentHint: '纯文本任务：点击「一键复制 Prompt」发送给任意 AI，再把返回的 JSON 粘贴回来即可自动写入练习卷。',
      };
    }
    const promptText = buildMistakeAnalyzePrompt(
      clipboardFallbackJob.userNote || undefined,
      clipboardFallbackJob.images.length || 1,
      {
        enableCodeExecution: false,
        confirmedStemLatex: clipboardFallbackJob.confirmedStemLatex,
      },
    );
    return {
      title: '转用剪贴板完成错题解析',
      promptText,
      attachmentHint:
        clipboardFallbackJob.images.length > 1
          ? `请点「一键复制 Prompt」，附上这 ${clipboardFallbackJob.images.length} 张错题图片发送给 AI，再粘贴 JSON 回来。`
          : '请点「一键复制 Prompt」，附上错题图片发送给 AI，再粘贴 JSON 回来。',
    };
  }, [clipboardFallbackJob]);

  const floatingNav = snapshot.settings.theme.floatingNav ?? true;
  const tabAnimation = snapshot.settings.theme.tabAnimation ?? 'slide';

  const dashboardTabActive = isAndroid || !isLandscapeOrTablet ? tab === 'dashboard' : true;
  const mistakesTabActive = isAndroid || !isLandscapeOrTablet ? tab === 'mistakes' : false;
  const settingsTabActive = isAndroid || !isLandscapeOrTablet ? tab === 'settings' : false;
  const chatTabActive = tab === 'chat';

  const activeMistakeSelSummary = useMemo(() => {
    const sel = normalizeSelection(
      snapshot.settings.ai.lastMistakeSelection,
      snapshot.settings.ai,
      true,
    );
    return formatSelectionSummary(sel);
  }, [snapshot.settings.ai]);

  const activeChatSelSummary = useMemo(() => {
    const sel = normalizeSelection(snapshot.settings.ai.lastChatSelection, snapshot.settings.ai);
    return formatSelectionSummary(sel);
  }, [snapshot.settings.ai]);

  const activeVariantSelSummary = useMemo(() => {
    const cfg = resolveVariantAdaptConfig(snapshot.settings.ai);
    return formatSelectionSummary(cfg);
  }, [snapshot.settings.ai]);

  const dashboardContent = useMemo(
    () => (
      <DashboardPage
        profile={profile}
        papers={snapshot.papers}
        questions={snapshot.questions}
        mistakes={snapshot.mistakes}
        isMobileApp={isAndroid}
        isTabActive={dashboardTabActive}
        onNavigate={setTab}
        onNavigateMistakes={handleNavigateMistakes}
        onImportDemo={handleImportDemoMerge}
      />
    ),
    [
      profile,
      snapshot.papers,
      snapshot.questions,
      snapshot.mistakes,
      isAndroid,
      dashboardTabActive,
      handleNavigateMistakes,
      handleImportDemoMerge,
    ],
  );

  const papersContent = useMemo(
    () => (
      <PapersPage
        aiSettings={snapshot.settings.ai}
        papers={snapshot.papers}
        questions={snapshot.questions}
        onSavePaper={handleSavePaper}
        onDeletePaper={handleDeletePaper}
        onUpdateQuestion={handleUpdateQuestion}
        onSwitchToClipboardMode={switchToClipboardMode}
        onTaskUpdate={setGlobalTask}
      />
    ),
    [
      snapshot.settings.ai,
      snapshot.papers,
      snapshot.questions,
      handleSavePaper,
      handleDeletePaper,
      handleUpdateQuestion,
      switchToClipboardMode,
    ],
  );

  const mistakesContent = useMemo(
    () => (
      <MistakesPage
        aiSettings={snapshot.settings.ai}
        mistakes={snapshot.mistakes}
        kpStates={snapshot.kpStates}
        isSplitLayout={isLandscapeOrTablet}
        isMobileApp={isAndroid}
        isTabActive={mistakesTabActive}
        navIntent={mistakeNavIntent}
        onSubpageModeChange={setMistakeSubpageHidden}
        onAddMistake={handleAddMistake}
        onUpdateMistake={handleUpdateMistake}
        onReviewFsrs={handleReviewFsrs}
        onDeleteMistake={handleDeleteMistake}
        onUpdateAiSettings={handleUpdateAiSettings}
        onEnqueueMistakeJob={handleEnqueueMistakeJob}
        onAddMistakeToChat={handleAddMistakeToChat}
        onTaskUpdate={setGlobalTask}
      />
    ),
    [
      snapshot.settings.ai,
      snapshot.mistakes,
      snapshot.kpStates,
      isLandscapeOrTablet,
      isAndroid,
      mistakesTabActive,
      mistakeNavIntent,
      handleAddMistake,
      handleUpdateMistake,
      handleReviewFsrs,
      handleDeleteMistake,
      handleUpdateAiSettings,
      handleEnqueueMistakeJob,
      handleAddMistakeToChat,
    ],
  );

  const hasQueueBanner = queueJobs.length > 0 || globalTask.status !== 'idle';

  const chatContent = useMemo(
    () => (
      <ChatPage
        aiSettings={snapshot.settings.ai}
        sessions={snapshot.chatSessions ?? []}
        isTabActive={chatTabActive}
        isMobilePortrait={!isLandscapeOrTablet}
        isMobileApp={isAndroid}
        mobileNavVisible={chatMobileNavVisible}
        externalTopBar={isAndroid && !isLandscapeOrTablet}
        externalActionRef={chatActionRef}
        onActiveTitleChange={setChatHeaderTitle}
        topBarHandlesSafeArea={isAndroid && !isLandscapeOrTablet && !hasQueueBanner}
        onToggleMobileNav={setChatMobileNavVisible}
        pendingMistakeContext={pendingMistakeForChat}
        onConsumePendingMistake={() => setPendingMistakeForChat(null)}
        onSaveSession={handleSaveChatSession}
        onDeleteSession={handleDeleteChatSession}
        onUpdateAiSettings={handleUpdateAiSettings}
      />
    ),
    [
      snapshot.settings.ai,
      snapshot.chatSessions,
      chatTabActive,
      isLandscapeOrTablet,
      isAndroid,
      hasQueueBanner,
      chatMobileNavVisible,
      pendingMistakeForChat,
      handleSaveChatSession,
      handleDeleteChatSession,
      handleUpdateAiSettings,
    ],
  );

  const practiceContent = useMemo(
    () => (
      <PracticePage
        aiSettings={snapshot.settings.ai}
        profile={profile}
        questions={snapshot.questions}
        mistakes={snapshot.mistakes}
        practiceSets={snapshot.practiceSets}
        variantQueueJobs={queueJobs.filter((j) => j.taskKind === 'variant')}
        navTargetSet={practiceNavTarget}
        onSavePracticeSet={handleSavePracticeSet}
        onDeletePracticeSet={handleDeletePracticeSet}
        onEnqueueVariantJobs={handleEnqueueVariantJobs}
        onCancelVariantJob={handleCancelJob}
        onOpenSettings={() => setTab('settings')}
      />
    ),
    [
      snapshot.settings.ai,
      profile,
      snapshot.questions,
      snapshot.mistakes,
      snapshot.practiceSets,
      queueJobs,
      practiceNavTarget,
      handleSavePracticeSet,
      handleDeletePracticeSet,
      handleEnqueueVariantJobs,
      handleCancelJob,
    ],
  );

  const settingsContent = useMemo(
    () => (
      <SettingsPage
        settings={snapshot.settings}
        snapshot={snapshot}
        isMobileApp={isAndroid}
        isTabActive={settingsTabActive}
        onUpdateSettings={handleUpdateSettings}
        onImportDemo={handleImportDemo}
        onRestoreSnapshot={handleRestoreSnapshot}
        onMergeSnapshot={handleMergeSnapshot}
        onSyncMistakesToBank={handleSyncMistakesToBank}
        onSyncWithBridge={() => syncWithAntigravityBridge({ force: true, silent: false })}
      />
    ),
    [
      snapshot,
      isAndroid,
      settingsTabActive,
      handleUpdateSettings,
      handleImportDemo,
      handleRestoreSnapshot,
      handleMergeSnapshot,
      handleSyncMistakesToBank,
      syncWithAntigravityBridge,
    ],
  );

  const isMobilePortraitAndroid = isAndroid && !isLandscapeOrTablet;

  const tabEntries = useMemo(() => {
    const all: Array<{
      id: TabId;
      content: React.ReactNode;
      fullHeight?: boolean;
      paddingClass?: string;
    }> = [
      {
        id: 'dashboard' as TabId,
        content: dashboardContent,
        paddingClass: isMobilePortraitAndroid ? 'pb-28' : isAndroid ? 'pb-6' : undefined,
      },
      { id: 'papers' as TabId, content: papersContent },
      {
        id: 'mistakes' as TabId,
        content: mistakesContent,
        paddingClass: isMobilePortraitAndroid
          ? mistakeSubpageHidden
            ? 'pb-6'
            : 'pb-28'
          : isAndroid
            ? 'pb-6'
            : undefined,
      },
      {
        id: 'chat' as TabId,
        content: chatContent,
        fullHeight: true,
        paddingClass: isMobilePortraitAndroid
          ? chatMobileNavVisible
            ? 'pb-1'
            : 'safe-pb'
          : isAndroid
            ? 'pb-6'
            : undefined,
      },
      { id: 'practice' as TabId, content: practiceContent },
      {
        id: 'settings' as TabId,
        content: settingsContent,
        paddingClass: isAndroid ? 'pb-6' : undefined,
      },
    ];
    return isAndroid
      ? all.filter(
          (it) =>
            it.id === 'dashboard' ||
            it.id === 'mistakes' ||
            it.id === 'chat' ||
            it.id === 'settings',
        )
      : all;
  }, [
    isAndroid,
    isMobilePortraitAndroid,
    mistakeSubpageHidden,
    chatMobileNavVisible,
    dashboardContent,
    papersContent,
    mistakesContent,
    chatContent,
    practiceContent,
    settingsContent,
  ]);

  if (loading) {
    if (isAndroid) {
      return (
        <div className="h-full flex items-center justify-center bg-surface text-onSurface">
          <div className="text-center space-y-3">
            <img
              src={appIconUrl}
              alt="沪数研习"
              className="w-16 h-16 rounded-[14px] mx-auto object-cover"
            />
            <p className="text-[14px] text-onSurfaceVariant">正在加载沪数研习工作台...</p>
          </div>
        </div>
      );
    }
    return (
      <div className="h-full flex items-center justify-center bg-[rgb(var(--fl-page-bg))] text-onSurface">
        <div className="text-center space-y-2.5">
          <img
            src={appIconUrl}
            alt="沪数研习"
            className="w-12 h-12 rounded-2xl bg-white p-1.5 shadow-sm mx-auto object-contain"
          />
          <p className="text-sm text-onSurfaceVariant">正在加载沪数研习工作台...</p>
        </div>
      </div>
    );
  }

  const activeModelChipLabel = (
    tab === 'chat'
      ? activeChatSelSummary
      : tab === 'practice'
        ? activeVariantSelSummary
        : activeMistakeSelSummary
  ).modelLabel;

  const effectiveHideBottomNav =
    !isLandscapeOrTablet &&
    ((tab === 'mistakes' && mistakeSubpageHidden) ||
      (tab === 'chat' && !chatMobileNavVisible));

  const showExtendedFab =
    isAndroid &&
    !isLandscapeOrTablet &&
    !effectiveHideBottomNav &&
    (tab === 'dashboard' || (tab === 'mistakes' && !mistakeSubpageHidden));

  return (
    <div
      className={
        isAndroid
          ? 'h-full flex bg-surface text-onSurface overflow-hidden'
          : 'h-full flex bg-[rgb(var(--fl-page-bg))] text-onSurface overflow-hidden safe-pt'
      }
    >
      {/* 桌面端 & 安卓横屏：FlClash prism_ui 左侧 Sidebar */}
      {isLandscapeOrTablet && (
        <PrismSidebar
          items={navItems}
          activeId={tab}
          expanded={isDesktop && railExpanded}
          canToggle={isDesktop}
          footerLabel={
            tab === 'chat'
              ? activeChatSelSummary.providerLabel
              : tab === 'practice'
                ? activeVariantSelSummary.providerLabel
                : activeMistakeSelSummary.providerLabel
          }
          onToggleExpand={() => setRailExpanded((v) => !v)}
          onSelect={setTab}
        />
      )}

      {/* 主内容区 */}
      <div className="flex-1 flex flex-col min-w-0 h-full overflow-hidden">
        {/* 顶栏：手机端使用 M3TopAppBar，桌面端 100% 保持原 FlClash 极简顶栏 */}
        {(() => {
          const hideOuterHeader = isAndroid ? false : !isLandscapeOrTablet && tab === 'chat';
          const isMobilePortraitChat = isAndroid && !isLandscapeOrTablet && tab === 'chat';
          return (
            <div
              aria-hidden={hideOuterHeader}
              className={`no-print shrink-0 grid transition-[grid-template-rows,opacity] duration-240 ease-[cubic-bezier(0.22,1,0.36,1)] ${
                hideOuterHeader
                  ? 'grid-rows-[0fr] opacity-0 pointer-events-none'
                  : 'grid-rows-[1fr] opacity-100'
              }`}
            >
              <div className="overflow-hidden">
                {isAndroid ? (
                  <M3TopAppBar
                    title={isMobilePortraitChat ? chatHeaderTitle || '对话' : TAB_TITLES[tab]}
                    scrolled={headerScrolled}
                    large={!isLandscapeOrTablet && !isMobilePortraitChat}
                    leading={
                      isMobilePortraitChat ? (
                        <M3TopBarIconButton
                          aria-label="打开历史对话抽屉"
                          title="打开历史对话抽屉"
                          onClick={() => chatActionRef.current?.openDrawer()}
                        >
                          <Menu className="w-6 h-6" />
                        </M3TopBarIconButton>
                      ) : undefined
                    }
                    trailing={
                      isMobilePortraitChat ? (
                        <M3TopBarIconButton
                          aria-label="新建对话"
                          title="新建对话"
                          onClick={() => chatActionRef.current?.newChat()}
                        >
                          <SquarePen className="w-5 h-5" />
                        </M3TopBarIconButton>
                      ) : (
                        <M3ModelChipButton
                          label={activeModelChipLabel}
                          onClick={() => setTab('settings')}
                        />
                      )
                    }
                  />
                ) : (
                  <header className="px-4 sm:px-6 pt-3 pb-2.5 flex items-center justify-between gap-2">
                    <div className="flex items-center gap-2.5 min-w-0">
                      {!isLandscapeOrTablet && (
                        <img
                          src={appIconUrl}
                          alt="沪数研习"
                          className="w-8 h-8 rounded-[10px] bg-white p-1 border border-outlineVariant/35 shrink-0 object-contain"
                        />
                      )}
                      <div className="min-w-0">
                        <h1 className="text-lg sm:text-xl font-extrabold tracking-tight truncate leading-tight">
                          {TAB_TITLES[tab]}
                        </h1>
                      </div>
                    </div>

                    <div className="flex items-center gap-2 shrink-0">
                      {!isLandscapeOrTablet && tab !== 'mistakes' && (
                        <button
                          type="button"
                          onClick={() => setTab('mistakes')}
                          className="w-9 h-9 rounded-full bg-[rgb(var(--fl-card-bg))] border border-outlineVariant/40 flex items-center justify-center text-primary fl-pressable"
                          title="快速拍照录错题"
                        >
                          <Camera className="w-4 h-4" />
                        </button>
                      )}
                      <button
                        type="button"
                        onClick={() => setTab('settings')}
                        className="px-3 py-1.5 rounded-full bg-[rgb(var(--fl-card-bg))] border border-outlineVariant/40 hover:bg-[rgb(var(--fl-block-bg))] text-[11px] font-semibold text-onSurfaceVariant shrink-0 fl-pressable max-w-[160px] truncate"
                      >
                        {activeModelChipLabel}
                      </button>
                    </div>
                  </header>
                )}
              </div>
            </div>
          );
        })()}

        {/* 全局固定队列摘要条（替换原单一任务条；支持点开详情抽屉进行取消解析、拖拽排序） */}
        {hasQueueBanner && (
          <div
            className={`no-print shrink-0 px-3.5 sm:px-6 pb-2 ${
              !isAndroid && !isLandscapeOrTablet && tab === 'chat' ? 'pt-2' : ''
            }`}
          >
            <AnalysisQueueBar
              jobs={queueJobs}
              fallbackTask={globalTask}
              isMobileApp={isAndroid}
              onCancelJob={handleCancelJob}
              onMoveJob={handleMoveJob}
              onReorderQueued={handleReorderQueued}
              onStartWaitingJobs={handleStartWaitingJobs}
              onMoveWaitingJob={handleMoveWaitingJob}
              onReorderWaiting={handleReorderWaitingJobs}
              onRetryJob={handleRetryJob}
              onFallbackClipboardJob={(job) => setClipboardFallbackJob(job)}
              onOpenMistake={(mistakeId) => handleNavigateMistakes({ mistakeId })}
              onOpenPracticeSet={handleOpenPracticeSet}
              onClearFinished={handleClearFinishedJobs}
              onDismissFallbackTask={() => setGlobalTask({ status: 'idle', title: '', detail: '' })}
              onNavigateTab={setTab}
            />
          </div>
        )}

        {/* 主视口：60fps GPU 过渡动画 + 空闲预热错题本 + 全板块保活 */}
        {(() => {
          const viewportPad =
            !isLandscapeOrTablet && tab === 'chat' && effectiveHideBottomNav
              ? 'safe-pb'
              : !isLandscapeOrTablet && !effectiveHideBottomNav
                ? isAndroid
                  ? showExtendedFab
                    ? 'pb-28'
                    : 'pb-24'
                  : floatingNav
                    ? 'pb-28'
                    : 'pb-20'
                : 'pb-6';
          return (
            <>
              <PrismTabViewport
                activeTab={tab}
                tabs={tabEntries}
                animation={tabAnimation}
                compactMotion={isLandscapeOrTablet}
                prewarmIds={isAndroid ? ['mistakes', 'chat', 'settings'] : ['mistakes']}
                scrollPaddingClass={viewportPad}
                onActiveScroll={isAndroid ? handleActiveScroll : undefined}
              />

              {/* 移动端竖屏：手机端统一使用 M3NavigationBar，桌面端保留原底栏 */}
              {!isLandscapeOrTablet &&
                (isAndroid ? (
                  <M3NavigationBar
                    items={navItems}
                    activeId={tab}
                    onSelect={setTab}
                    hidden={effectiveHideBottomNav}
                  />
                ) : floatingNav ? (
                  <PrismNavigationDock
                    items={navItems}
                    activeId={tab}
                    onSelect={setTab}
                    hidden={effectiveHideBottomNav}
                  />
                ) : (
                  <PrismNavigationBar
                    items={navItems}
                    activeId={tab}
                    onSelect={setTab}
                    hidden={effectiveHideBottomNav}
                  />
                ))}
            </>
          );
        })()}

      <ClipboardBridgeSheet
        open={Boolean(clipboardFallbackJob)}
        packet={clipboardPacketForFallback}
        isMobileApp={isAndroid}
        onClose={() => setClipboardFallbackJob(null)}
        onSubmitJsonText={async (raw) => {
          if (!clipboardFallbackJob) return;
          const job = clipboardFallbackJob;
          if (job.taskKind === 'variant' && job.variantMeta) {
            const vm = job.variantMeta;
            const parsedVar = extractAndRepairJson<VariantGenPayload>(raw);
            const localCheck = verifyEquationHint(parsedVar.math_check_expr);
            await applyVariantResultToPracticeSet(
              vm.practiceSetId,
              vm.itemOrder,
              parsedVar,
              localCheck.status === 'verified' ? 'verified' : 'pending',
              `剪贴板兜底回填；${localCheck.detail}`,
            );
            setQueueJobs((prev) =>
              prev.map((x) =>
                x.id === job.id
                  ? {
                      ...x,
                      status: 'completed',
                      finishedAt: Date.now(),
                      stemPreview:
                        extractStemPreview(parsedVar.variant_stem_latex, 64) || x.stemPreview,
                      progressText: `第 ${vm.itemOrder} 题剪贴板回填并写入练习卷`,
                      errorMsg: undefined,
                    }
                  : x,
              ),
            );
            setClipboardFallbackJob(null);
            return;
          }
          const parsed = extractAndRepairJson<AnalyzedMistakePayload>(raw);
          const { record } = buildMistakeRecordFromPayload({
            payload: parsed,
            codeLogs: [],
            rawImageDataUrls: job.images.map((u) => u.dataUrl),
            meta: { modelUsed: '剪贴板兜底解析' },
          });
          await handleAddMistake(record, job.syncToBank);
          commitQueueJobs((prev) =>
            prev.map((x) =>
              x.id === job.id
                ? {
                    ...x,
                    status: 'completed',
                    finishedAt: Date.now(),
                    persistedPending: false,
                    stemPreview: extractStemPreview(record.stemLatex, 64),
                    progressText: '剪贴板回填并写入错题本',
                    errorMsg: undefined,
                    resultMistakeId: record.id,
                    resultRecord: record,
                  }
                : x,
            ),
          );
          if (job.persistedPending) {
            void repository.deletePendingQueueJob(job.id);
          }
          setClipboardFallbackJob(null);
        }}
      />
      </div>

      {/* 手机竖屏 M3 Extended FAB：概览与错题本主页一键录错题 */}
      {showExtendedFab && (
        <M3ExtendedFab
          label="录错题"
          icon={Camera}
          extended={fabExtended}
          onClick={handleOpenMistakeComposer}
        />
      )}
    </div>
  );
}

export default App;
