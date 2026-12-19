import React, { useEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import {
  Camera,
  ImagePlus,
  CheckCircle2,
  ShieldCheck,
  AlertTriangle,
  Loader2,
  Trash2,
  Clock,
  Edit3,
  Save,
  ArrowLeft,
  Search,
  Plus,
  SlidersHorizontal,
  X,
  ChevronDown,
  ChevronUp,
  Eye,
  EyeOff,
  ListPlus,
  MessageSquarePlus,
  PanelLeftClose,
  PanelLeftOpen,
} from 'lucide-react';
import {
  ERROR_CAUSES,
  ErrorCauseType,
  KNOWLEDGE_MODULES,
  KNOWLEDGE_POINTS,
  KP_MAP,
} from '../data/shanghaiTaxonomy';
import {
  buildMistakeAnalyzePrompt,
  buildMistakeOcrPrompt,
} from '../data/shanghaiRules';
import {
  getMistakeImages,
  MistakeRecord,
} from '../db/repository';
import { KpMasteryState } from '../engine/bktDag';
import { FsrsRating } from '../engine/fsrs';
import {
  AiSettings,
  ClipboardTaskPacket,
  DeepSeekReasoningEffort,
  extractAndRepairJson,
  formatErrorMessage,
  formatSelectionSummary,
  getImageUploadLimits,
  getProviderCatalog,
  MistakeAnalyzeSelection,
  normalizeSelection,
  runGeminiTask,
} from '../services/llmService';
import {
  AnalyzedMistakePayload,
  buildMistakeRecordFromPayload,
  QueuedImageInput,
} from '../services/analysisQueue';
import { compressImageFile } from '../services/pdfService';
import { evaluateCodeLogsStatus } from '../services/mathVerifier';
import type { GlobalTaskState } from '../App';
import { MathContent } from '../components/MathContent';
import { MathDiagram2D } from '../components/MathDiagram2D';
import { Geometry3DCanvas } from '../components/Geometry3DCanvas';
import { FlSelect } from '../components/FlSelect';
import { EditableFigure, FigureDiagramEditor } from '../components/FigureDiagramEditor';
import { ClipboardBridgeSheet } from '../components/ClipboardBridgeSheet';
import { ZoomableImage } from '../components/ImageLightbox';
import {
  M3ConnectedButtonGroup,
  M3ModalBottomSheet,
  M3SegmentedList,
  M3SegmentedListItem,
  M3Switch,
  PrismGroupedSection,
  PrismGroupTabs,
  PrismListRow,
  PrismSegmentedControl,
  PrismSubpageView,
} from '../components/PrismUI';
import { M3RippleLayer, useM3Ripple } from '../components/M3Ripple';
import {
  extractStemPreview,
  groupMistakesByKnowledgePoint,
  isMistakeDue,
  MistakeStatusFilter,
} from '../utils/mistakeGrouping';
import { registerBackHandler } from '../utils/backNavigation';

export interface MistakeNavIntent {
  nonce: number;
  mistakeId?: string;
  statusFilter?: MistakeStatusFilter;
  moduleId?: string;
  kpId?: string;
  fallbackKpId?: string;
  hintText?: string;
  openComposer?: boolean;
}

interface UploadedMistakeImage {
  id: string;
  base64: string;
  mimeType: string;
  dataUrl: string;
  approxBytes: number;
}

interface MistakesPageProps {
  aiSettings: AiSettings;
  mistakes: MistakeRecord[];
  kpStates: Record<string, KpMasteryState>;
  isSplitLayout: boolean; // 安卓横屏或桌面端自动双栏
  isMobileApp?: boolean;  // Android 手机客户端隐藏试卷库关联文案
  isTabActive?: boolean;  // 仅当当前位于错题本板块时激活系统返回拦截
  navIntent?: MistakeNavIntent | null;
  onSubpageModeChange?: (inSubpage: boolean) => void;
  onAddMistake: (m: MistakeRecord, syncToBank?: boolean) => Promise<void>;
  onUpdateMistake: (m: MistakeRecord) => Promise<void>;
  onReviewFsrs: (m: MistakeRecord, rating: FsrsRating) => Promise<void>;
  onDeleteMistake: (id: string) => Promise<void>;
  onUpdateAiSettings?: (patch: Partial<AiSettings>) => void;
  onEnqueueMistakeJob?: (input: {
    selection: MistakeAnalyzeSelection;
    userNote: string;
    confirmedStemLatex?: string;
    images: QueuedImageInput[];
    enableCodeExecution: boolean;
    syncToBank: boolean;
  }) => void;
  onAddMistakeToChat?: (mistake: MistakeRecord) => void;
  onTaskUpdate: (task: GlobalTaskState) => void;
}

interface PendingOcrState {
  stemLatex: string;
  qType: 'fill_blank' | 'single_choice' | 'solution';
  ocrWarnings: string[];
  handwritingSummary: string;
}

interface OcrPromptPayload {
  stem_latex: string;
  q_type?: 'fill_blank' | 'single_choice' | 'solution';
  ocr_warnings?: string[];
  handwriting_summary?: string;
}

const Q_TYPE_BADGE: Record<MistakeRecord['qType'], string> = {
  fill_blank: '填',
  single_choice: '选',
  solution: '解',
};

type MistakeViewLevel = 'kp_list' | 'kp_detail' | 'mistake_detail' | 'composer';

const M3RippleBtn: React.FC<
  React.ButtonHTMLAttributes<HTMLButtonElement> & { className?: string; innerClassName?: string }
> = ({ className = '', innerClassName = 'inline-flex items-center justify-center gap-1.5', children, onPointerDown, ...rest }) => {
  const { ripples, onPointerDown: triggerRipple } = useM3Ripple();
  return (
    <button
      type="button"
      {...rest}
      onPointerDown={(e) => {
        triggerRipple(e);
        onPointerDown?.(e);
      }}
      className={`m3-state ${className}`}
    >
      <M3RippleLayer ripples={ripples} />
      <span className={`relative z-10 ${innerClassName}`}>{children}</span>
    </button>
  );
};

const M3RippleLabel: React.FC<
  React.LabelHTMLAttributes<HTMLLabelElement> & { className?: string; innerClassName?: string }
> = ({ className = '', innerClassName = 'flex flex-col items-center justify-center gap-1.5', children, onPointerDown, ...rest }) => {
  const { ripples, onPointerDown: triggerRipple } = useM3Ripple();
  return (
    <label
      {...rest}
      onPointerDown={(e) => {
        triggerRipple(e);
        onPointerDown?.(e);
      }}
      className={`m3-state ${className}`}
    >
      <M3RippleLayer ripples={ripples} />
      <span className={`relative z-10 ${innerClassName}`}>{children}</span>
    </label>
  );
};

const MistakesPageInner: React.FC<MistakesPageProps> = ({
  aiSettings,
  mistakes,
  kpStates,
  isSplitLayout,
  isMobileApp = false,
  isTabActive = true,
  navIntent = null,
  onSubpageModeChange,
  onAddMistake,
  onUpdateMistake,
  onReviewFsrs,
  onDeleteMistake,
  onUpdateAiSettings,
  onEnqueueMistakeJob,
  onAddMistakeToChat,
  onTaskUpdate,
}) => {
  // 多级导航：kp_list -> composer / kp_detail -> mistake_detail
  const [activeKpId, setActiveKpId] = useState<string | null>(null);
  const [selectedId, setSelectedId] = useState<string | null>(mistakes[0]?.id ?? null);
  const [viewLevel, setViewLevel] = useState<MistakeViewLevel>('kp_list');
  const [navDirection, setNavDirection] = useState<'push' | 'pop'>('push');

  // 一级首页筛选与跨页跳转提示
  const [filterOpen, setFilterOpen] = useState(false);
  const [moduleFilter, setModuleFilter] = useState<string>('ALL');
  const [statusFilter, setStatusFilter] = useState<MistakeStatusFilter>('all');
  const [searchText, setSearchText] = useState('');
  const [navHint, setNavHint] = useState<string>('');

  // 二级录题页状态（多图上传至 API 上限 + 附加提示词 + 折叠高级选项 + 入队）
  const [uploadImgs, setUploadImgs] = useState<UploadedMistakeImage[]>([]);
  const [userNote, setUserNote] = useState('');
  const [syncToBank, setSyncToBank] = useState(!isMobileApp);
  const [advancedOpen, setAdvancedOpen] = useState(false);
  const [busyMsg, setBusyMsg] = useState('');
  const [errorMsg, setErrorMsg] = useState('');
  const [queueToast, setQueueToast] = useState('');
  const [pendingOcr, setPendingOcr] = useState<PendingOcrState | null>(null);
  const [clipboardPacket, setClipboardPacket] = useState<ClipboardTaskPacket | null>(null);
  const [reviewToast, setReviewToast] = useState('');
  const [editingMistake, setEditingMistake] = useState<MistakeRecord | null>(null);
  const [editModalMounted, setEditModalMounted] = useState(false);
  const [editModalVisible, setEditModalVisible] = useState(false);
  const [cachedEditingMistake, setCachedEditingMistake] = useState<MistakeRecord | null>(null);

  const [pendingDeleteMistake, setPendingDeleteMistake] = useState<MistakeRecord | null>(null);
  const [deleteModalMounted, setDeleteModalMounted] = useState(false);
  const [deleteModalVisible, setDeleteModalVisible] = useState(false);
  const [cachedDeleteMistake, setCachedDeleteMistake] = useState<MistakeRecord | null>(null);
  const [deletingMistakeBusy, setDeletingMistakeBusy] = useState(false);
  const [splitListCollapsed, setSplitListCollapsed] = useState(false);
  const [revealedAnswerId, setRevealedAnswerId] = useState<string | null>(null);

  useEffect(() => {
    if (editingMistake) {
      setCachedEditingMistake(editingMistake);
      setEditModalMounted(true);
      let raf2 = 0;
      const raf1 = requestAnimationFrame(() => {
        raf2 = requestAnimationFrame(() => setEditModalVisible(true));
      });
      return () => {
        cancelAnimationFrame(raf1);
        cancelAnimationFrame(raf2);
      };
    }
    setEditModalVisible(false);
    const t = window.setTimeout(() => setEditModalMounted(false), 240);
    return () => window.clearTimeout(t);
  }, [editingMistake]);

  useEffect(() => {
    if (pendingDeleteMistake) {
      setCachedDeleteMistake(pendingDeleteMistake);
      setDeleteModalMounted(true);
      let raf2 = 0;
      const raf1 = requestAnimationFrame(() => {
        raf2 = requestAnimationFrame(() => setDeleteModalVisible(true));
      });
      return () => {
        cancelAnimationFrame(raf1);
        cancelAnimationFrame(raf2);
      };
    }
    setDeleteModalVisible(false);
    const t = window.setTimeout(() => setDeleteModalMounted(false), 220);
    return () => window.clearTimeout(t);
  }, [pendingDeleteMistake]);

  const mistakeSelection = useMemo(
    () => normalizeSelection(aiSettings.lastMistakeSelection, aiSettings, true),
    [aiSettings],
  );
  const providerCatalog = useMemo(() => getProviderCatalog(aiSettings, true), [aiSettings]);
  const selSummary = useMemo(() => formatSelectionSummary(mistakeSelection), [mistakeSelection]);
  const activeProviderEntry = useMemo(
    () => providerCatalog.find((p) => p.id === mistakeSelection.provider) ?? providerCatalog[0],
    [providerCatalog, mistakeSelection.provider],
  );
  const activeModelEntry = useMemo(
    () =>
      activeProviderEntry?.models.find((m) => m.id === mistakeSelection.model) ??
      activeProviderEntry?.models[0],
    [activeProviderEntry, mistakeSelection.model],
  );
  const imageLimits = useMemo(
    () =>
      getImageUploadLimits({
        mode: mistakeSelection.provider,
        lastMistakeSelection: mistakeSelection,
      }),
    [mistakeSelection],
  );
  const confirmStemBeforeSolve = Boolean(aiSettings.confirmStemBeforeSolve);
  const isQueueHoldActive = Boolean(
    isMobileApp && aiSettings.queueHoldMode && mistakeSelection.provider !== 'clipboard',
  );

  const updateMistakeSelection = (nextRaw: MistakeAnalyzeSelection) => {
    const next = normalizeSelection(nextRaw, aiSettings, true);
    const patch: Partial<AiSettings> = {
      lastMistakeSelection: next,
      mode: next.provider,
    };
    if (next.provider === 'api') {
      patch.model = next.model;
      patch.geminiThinkingLevel = next.effort === 'xhigh' ? 'xhigh' : 'high';
    } else if (next.provider === 'deepseek') {
      patch.deepseekModel = next.model;
      patch.deepseekReasoningEffort = next.effort as DeepSeekReasoningEffort;
      patch.deepseekThinking = next.effort !== 'none';
    }
    onUpdateAiSettings?.(patch);
  };
  const mistakesRef = useRef(mistakes);
  mistakesRef.current = mistakes;
  const kpStatesRef = useRef(kpStates);
  kpStatesRef.current = kpStates;

  // 全局系统返回手势拦截器（仅当前处于错题本 Tab 时响应）
  const backStateRef = useRef({
    pendingDelete: false,
    editingMistake: false,
    clipboardOpen: false,
    pendingOcr: false,
    filterOpen: false,
    viewLevel: 'kp_list' as MistakeViewLevel,
    activeKpId: null as string | null,
  });
  backStateRef.current = {
    pendingDelete: Boolean(pendingDeleteMistake),
    editingMistake: Boolean(editingMistake),
    clipboardOpen: Boolean(clipboardPacket),
    pendingOcr: Boolean(pendingOcr),
    filterOpen,
    viewLevel,
    activeKpId,
  };

  useEffect(() => {
    const inSubpage = Boolean(isTabActive && !isSplitLayout && viewLevel !== 'kp_list');
    onSubpageModeChange?.(inSubpage);
  }, [isTabActive, isSplitLayout, viewLevel, onSubpageModeChange]);

  useEffect(() => {
    if (!pendingDeleteMistake) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && !deletingMistakeBusy) {
        setPendingDeleteMistake(null);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [pendingDeleteMistake, deletingMistakeBusy]);

  useEffect(() => {
    if (!isTabActive) return;
    const unregModal = registerBackHandler(100, () => {
      const st = backStateRef.current;
      if (st.pendingDelete) {
        setPendingDeleteMistake(null);
        return true;
      }
      if (st.editingMistake) {
        setEditingMistake(null);
        return true;
      }
      if (st.clipboardOpen) {
        setClipboardPacket(null);
        return true;
      }
      if (st.pendingOcr) {
        setPendingOcr(null);
        return true;
      }
      if (st.filterOpen) {
        setFilterOpen(false);
        return true;
      }
      return false;
    });

    const unregDetail = registerBackHandler(70, () => {
      const st = backStateRef.current;
      if (st.viewLevel === 'mistake_detail') {
        setNavDirection('pop');
        setViewLevel(st.activeKpId ? 'kp_detail' : 'kp_list');
        return true;
      }
      return false;
    });

    const unregSub = registerBackHandler(60, () => {
      const st = backStateRef.current;
      if (st.viewLevel === 'composer' || st.viewLevel === 'kp_detail') {
        setNavDirection('pop');
        setActiveKpId(null);
        setViewLevel('kp_list');
        return true;
      }
      return false;
    });

    return () => {
      unregModal();
      unregDetail();
      unregSub();
    };
  }, [isTabActive]);

  // 响应来自「概览」板块的精准跳转指令
  useEffect(() => {
    if (!navIntent) return;
    if (navIntent.openComposer) {
      setRevealedAnswerId(null);
      setNavHint('');
      setFilterOpen(false);
      openComposer();
      return;
    }
    setRevealedAnswerId(null);
    const allMistakes = mistakesRef.current;
    const allKpStates = kpStatesRef.current;
    const fullGrouped = groupMistakesByKnowledgePoint(allMistakes, allKpStates);

    if (navIntent.mistakeId) {
      const targetMistake = allMistakes.find((m) => m.id === navIntent.mistakeId);
      if (targetMistake) {
        setSearchText('');
        setFilterOpen(false);
        setNavHint(navIntent.hintText || '');
        setActiveKpId(targetMistake.primaryKpId);
        setSelectedId(targetMistake.id);
        setNavDirection('push');
        setViewLevel(isSplitLayout ? 'kp_detail' : 'mistake_detail');
        return;
      }
    }

    const nextStatus = navIntent.statusFilter ?? 'all';
    const nextModule = navIntent.moduleId ?? 'ALL';
    setSearchText('');
    setFilterOpen(false);
    setStatusFilter(nextStatus);
    setModuleFilter(nextModule);
    setNavHint(navIntent.hintText || '');

    const findKpGroupWithMistakes = (kpId?: string) => {
      if (!kpId) return null;
      const g = fullGrouped.allGroupsByKpId[kpId];
      if (g && (g.primaryMistakes.length > 0 || g.relatedMistakes.length > 0)) {
        return g;
      }
      return null;
    };

    if (navIntent.kpId) {
      const targetGroup = findKpGroupWithMistakes(navIntent.kpId);
      if (targetGroup) {
        const firstM = targetGroup.primaryMistakes[0] ?? targetGroup.relatedMistakes[0];
        setActiveKpId(targetGroup.kpId);
        if (firstM) setSelectedId(firstM.id);
        setNavDirection('push');
        setViewLevel('kp_detail');
        return;
      }

      const fallbackGroup = findKpGroupWithMistakes(navIntent.fallbackKpId);
      if (fallbackGroup) {
        const firstM = fallbackGroup.primaryMistakes[0] ?? fallbackGroup.relatedMistakes[0];
        const reqName = KP_MAP[navIntent.kpId]?.name || navIntent.kpId;
        const fbName = KP_MAP[fallbackGroup.kpId]?.name || fallbackGroup.kpId;
        setActiveKpId(fallbackGroup.kpId);
        if (firstM) setSelectedId(firstM.id);
        setModuleFilter('ALL');
        setNavHint(
          `前置考点 ${navIntent.kpId} ${reqName} 暂无直接错题，已定位到关联错因源：${fallbackGroup.kpId} ${fbName}`,
        );
        setNavDirection('push');
        setViewLevel('kp_detail');
        return;
      }

      const reqKp = KP_MAP[navIntent.kpId];
      const modId = navIntent.moduleId || navIntent.kpId.slice(0, 3);
      if (modId && modId !== 'ALL') {
        setModuleFilter(modId);
      }
      setActiveKpId(null);
      setNavDirection('pop');
      setViewLevel('kp_list');
      setNavHint(
        reqKp
          ? `考点 ${reqKp.id} ${reqKp.name} 暂未录入错题，可直接点击右侧「+ 录错题」补充。`
          : '该知识点暂未录入错题。',
      );
      return;
    }

    if (nextModule !== 'ALL') {
      const modGrouped = groupMistakesByKnowledgePoint(allMistakes, allKpStates, {
        moduleId: nextModule,
        status: nextStatus,
      });
      const modGroups = modGrouped.sections.flatMap((s) => s.groups);
      if (modGroups.length === 1) {
        const onlyGrp = modGroups[0];
        const firstM = onlyGrp.primaryMistakes[0] ?? onlyGrp.relatedMistakes[0];
        setActiveKpId(onlyGrp.kpId);
        if (firstM) setSelectedId(firstM.id);
        setNavDirection('push');
        setViewLevel('kp_detail');
        return;
      }
      if (modGroups.length === 0) {
        const modName = KNOWLEDGE_MODULES.find((m) => m.id === nextModule)?.name ?? nextModule;
        setNavHint(`${nextModule} ${modName} 暂无已录入错题，可直接拍照录入或查看其它模块。`);
      }
      setActiveKpId(null);
      setNavDirection('pop');
      setViewLevel('kp_list');
      return;
    }

    // 仅带状态筛选（如「抗遗忘 -> due」或「错题档案 -> all」）
    setActiveKpId(null);
    setNavDirection('pop');
    setViewLevel('kp_list');
    if (nextStatus === 'due' && allMistakes.filter((m) => isMistakeDue(m)).length === 0) {
      setNavHint('当前暂无待复习错题，可切换筛选为「全部」查看全部错题。');
    }
  }, [navIntent]);

  const { sections, moduleCounts, allGroupsByKpId } = useMemo(
    () =>
      groupMistakesByKnowledgePoint(mistakes, kpStates, {
        moduleId: moduleFilter,
        status: statusFilter,
        query: searchText,
      }),
    [mistakes, kpStates, moduleFilter, statusFilter, searchText],
  );

  const activeKpGroup = useMemo(() => {
    if (!activeKpId) return null;
    if (allGroupsByKpId[activeKpId]) return allGroupsByKpId[activeKpId];
    const full = groupMistakesByKnowledgePoint(mistakes, kpStates);
    return full.allGroupsByKpId[activeKpId] ?? null;
  }, [activeKpId, allGroupsByKpId, mistakes, kpStates]);

  const activeMistake = useMemo(
    () => mistakes.find((m) => m.id === selectedId) ?? activeKpGroup?.primaryMistakes[0] ?? mistakes[0] ?? null,
    [mistakes, selectedId, activeKpGroup],
  );

  const openComposer = () => {
    setNavDirection('push');
    setErrorMsg('');
    setQueueToast('');
    setSplitListCollapsed(false);
    setViewLevel('composer');
  };

  const openKpSubmenu = (kpId: string) => {
    setNavDirection('push');
    setActiveKpId(kpId);
    setRevealedAnswerId(null);
    const firstInKp =
      allGroupsByKpId[kpId]?.primaryMistakes[0] ??
      mistakes.find((m) => m.primaryKpId === kpId);
    if (firstInKp) {
      setSelectedId(firstInKp.id);
    }
    setViewLevel('kp_detail');
  };

  const backToKpList = () => {
    setNavDirection('pop');
    setActiveKpId(null);
    setRevealedAnswerId(null);
    setViewLevel('kp_list');
  };

  const openMistakeDetail = (m: MistakeRecord) => {
    setSelectedId(m.id);
    setRevealedAnswerId(null);
    if (!isSplitLayout) {
      setNavDirection('push');
      setViewLevel('mistake_detail');
    }
  };

  const backToKpSubmenu = () => {
    setNavDirection('pop');
    setRevealedAnswerId(null);
    setViewLevel(activeKpId ? 'kp_detail' : 'kp_list');
  };

  const handleImageSelect = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const files = Array.from(e.target.files ?? []);
    e.target.value = '';
    if (files.length === 0) return;

    setErrorMsg('');
    setQueueToast('');
    setBusyMsg(
      files.length > 1 ? `正在优化处理 ${files.length} 张错题图片...` : '正在优化错题照片清晰度...',
    );

    try {
      const nextList = [...uploadImgs];
      let totalBytes = nextList.reduce((sum, img) => sum + img.approxBytes, 0);
      let skippedReason = '';

      for (let i = 0; i < files.length; i++) {
        if (nextList.length >= imageLimits.maxCount) {
          skippedReason = `已达到当前通道单次最多 ${imageLimits.maxCount} 张图片上限（${imageLimits.label}）。`;
          break;
        }
        const compressed = await compressImageFile(files[i], 1800, 0.9);
        const approxBytes = Math.round(compressed.base64.length * 0.75);
        if (totalBytes + approxBytes > imageLimits.maxTotalBase64Bytes) {
          skippedReason = `累计体积已接近单次请求上限（${imageLimits.label}），其余图片已略过。`;
          break;
        }
        totalBytes += approxBytes;
        nextList.push({
          id: `img_${Date.now()}_${i}_${Math.random().toString(36).slice(2, 6)}`,
          base64: compressed.base64,
          mimeType: compressed.mimeType,
          dataUrl: compressed.dataUrl,
          approxBytes,
        });
      }

      setUploadImgs(nextList);
      setPendingOcr(null);
      setBusyMsg('');
      if (skippedReason) {
        setErrorMsg(skippedReason);
      }
    } catch (err) {
      setBusyMsg('');
      const msg = `图片读取失败: ${formatErrorMessage(err)}`;
      setErrorMsg(msg);
      onTaskUpdate({ status: 'error', title: '图片读取失败', detail: msg });
    }
  };

  const finalizeClipboardMistake = async (payload: AnalyzedMistakePayload) => {
    const rawUrls = uploadImgs.map((u) => u.dataUrl);
    const { record, kpId, kpName, statusTags } = buildMistakeRecordFromPayload({
      payload,
      codeLogs: [],
      rawImageDataUrls: rawUrls,
      meta: { modelUsed: '剪贴板桥接' },
    });

    await onAddMistake(record, !isMobileApp && syncToBank);
    setActiveKpId(record.primaryKpId);
    setSelectedId(record.id);
    setNavDirection('push');
    setViewLevel(isSplitLayout ? 'kp_detail' : 'mistake_detail');
    setUploadImgs([]);
    setPendingOcr(null);
    setUserNote('');

    onTaskUpdate({
      status: 'success',
      title: `错题解析完成 · ${kpId} ${kpName}`,
      detail: `${statusTags.length > 0 ? `${statusTags.join(' · ')}。` : ''}${
        !isMobileApp && syncToBank
          ? '已归类至对应知识点次级菜单，并同步收录至「试卷库」。'
          : '已生成上海高考规范解析并归类至对应知识点。'
      }`,
      actionTab: 'mistakes',
    });
  };

  const handleOpenClipboard = (confirmedStem?: string) => {
    const stemToUse = confirmedStem?.trim();
    if (uploadImgs.length === 0 && !userNote.trim() && !stemToUse) {
      setErrorMsg('请先拍照/选择错题图片，或在「附加提示词」中粘贴题干文字。');
      return;
    }
    setErrorMsg('');
    const promptText = buildMistakeAnalyzePrompt(
      userNote.trim() || undefined,
      uploadImgs.length || 1,
      {
        enableCodeExecution: false,
        confirmedStemLatex: stemToUse,
      },
    );
    setClipboardPacket({
      title: '错题识图诊断与规范解析',
      promptText,
      attachmentHint:
        uploadImgs.length > 1
          ? `请点「一键复制 Prompt」，在 AI 应用中一并附上这 ${uploadImgs.length} 张错题图片发送，再将返回的 JSON 粘贴回来即可。`
          : '请点「一键复制 Prompt」，在 AI 应用中附上错题照片发送，再将返回的 JSON 粘贴回来即可自动生成图解。',
    });
  };

  const handleOcrStep = async () => {
    if (uploadImgs.length === 0) {
      setErrorMsg('请先拍照或从相册选择错题图片。');
      return;
    }
    setErrorMsg('');
    setQueueToast('');

    const engine: 'api' | 'deepseek' =
      mistakeSelection.provider === 'deepseek' ? 'deepseek' : 'api';
    const startMsg = `第 1/2 步：正在调用 ${selSummary.modelLabel} 逐字识别题干并核对细小符号...`;
    setBusyMsg(startMsg);
    onTaskUpdate({
      status: 'running',
      title: '正在识别并校对错题题干',
      detail: startMsg,
      startedAt: Date.now(),
    });

    try {
      const mediaBlocks = uploadImgs.map((img) => ({
        type: 'image',
        data: img.base64,
        mime_type: img.mimeType,
      }));
      const ocrPrompt = buildMistakeOcrPrompt(userNote.trim() || undefined, uploadImgs.length);
      const { data } = await runGeminiTask<OcrPromptPayload>({
        settings: aiSettings,
        promptText: ocrPrompt,
        mediaBlocks,
        thinkingLevel: 'low',
        deepseekReasoningEffort: 'low',
        overrideModel: mistakeSelection.model,
        useCodeExecution: engine === 'api' && aiSettings.enableCodeExecution,
        forceEngine: engine,
      });

      setPendingOcr({
        stemLatex: (data.stem_latex || '').trim(),
        qType: data.q_type || 'solution',
        ocrWarnings: Array.isArray(data.ocr_warnings) ? data.ocr_warnings.filter(Boolean) : [],
        handwritingSummary: (data.handwriting_summary || '').trim(),
      });
      setBusyMsg('');
      onTaskUpdate({ status: 'idle', title: '', detail: '' });
    } catch (err) {
      setBusyMsg('');
      const msg = formatErrorMessage(err);
      setErrorMsg(msg);
      onTaskUpdate({
        status: 'error',
        title: '题干识图未能完成',
        detail: msg,
        onFallbackClipboard: () => handleOpenClipboard(pendingOcr?.stemLatex),
      });
    }
  };

  const handleEnqueueCurrent = (confirmedStem?: string) => {
    const stemTrimmed = confirmedStem?.trim();
    if (uploadImgs.length === 0 && !userNote.trim() && !stemTrimmed) {
      setErrorMsg('请先拍照/选择错题图片，或在「附加提示词」中粘贴题干文字。');
      return;
    }
    setErrorMsg('');

    if (mistakeSelection.provider === 'clipboard') {
      handleOpenClipboard(stemTrimmed);
      return;
    }

    onEnqueueMistakeJob?.({
      selection: mistakeSelection,
      userNote: userNote.trim(),
      confirmedStemLatex: stemTrimmed,
      images: uploadImgs.map((u) => ({
        base64: u.base64,
        mimeType: u.mimeType,
        dataUrl: u.dataUrl,
      })),
      enableCodeExecution: Boolean(
        mistakeSelection.provider === 'api' && aiSettings.enableCodeExecution,
      ),
      syncToBank: !isMobileApp && syncToBank,
    });

    setUploadImgs([]);
    setPendingOcr(null);
    setUserNote('');
    setQueueToast(
      isQueueHoldActive
        ? `已暂存至待发送队列（${selSummary.modelLabel}${selSummary.effortLabel ? ` · ${selSummary.effortLabel}` : ''}），可在顶部队列页面点击「开始发送解析」`
        : `已加入解析队列（${selSummary.modelLabel}${selSummary.effortLabel ? ` · ${selSummary.effortLabel}` : ''}），可继续录入下一道错题`,
    );
    window.setTimeout(() => setQueueToast(''), 2800);
  };

  const handleFsrsRate = async (rating: FsrsRating) => {
    if (!activeMistake) return;
    await onReviewFsrs(activeMistake, rating);
    const labels: Record<FsrsRating, string> = {
      1: '已标记重来，间隔已缩短以便明日重测',
      2: '已标记困难，掌握度小幅巩固',
      3: '已记录掌握，下次复习时间已拉长',
      4: '秒杀攻克，记忆稳定性大幅提升',
    };
    setReviewToast(labels[rating]);
    setTimeout(() => setReviewToast(''), 2600);
  };

  const editingFigures: EditableFigure[] = useMemo(() => {
    if (!editingMistake) return [];
    const imgs = getMistakeImages(editingMistake);
    return imgs.map((dataUrl, idx) => ({
      page: idx + 1,
      dataUrl,
      caption: imgs.length > 1 ? `错题原图 ${idx + 1}` : '错题原图',
    }));
  }, [editingMistake]);

  const hasActiveFilter = moduleFilter !== 'ALL' || statusFilter !== 'all';

  const moduleTabItems = useMemo(() => {
    const items: Array<{ id: string; label: string; count?: number }> = [
      { id: 'ALL', label: '全部模块', count: mistakes.length },
    ];
    for (const mod of KNOWLEDGE_MODULES) {
      const cnt = moduleCounts[mod.id] ?? 0;
      if (cnt > 0) {
        items.push({ id: mod.id, label: mod.shortName, count: cnt });
      }
    }
    return items;
  }, [mistakes.length, moduleCounts]);

  // 渲染单道错题详情卡片（Level 3 或桌面右侧栏）
  const renderMistakeDetailCard = (m: MistakeRecord, showMobileBackHeader: boolean) => {
    const codeEval = evaluateCodeLogsStatus(m.codeLogs);
    const kpName = KP_MAP[m.primaryKpId]?.name || m.primaryKpId;

    const actionButtons = (
      <div className="flex items-center gap-1.5 shrink-0">
        {onAddMistakeToChat && (
          <button
            type="button"
            onClick={() => onAddMistakeToChat(m)}
            className="px-2.5 py-1.5 rounded-full bg-primaryContainer text-onPrimaryContainer hover:brightness-95 text-xs font-semibold inline-flex items-center gap-1 fl-pressable"
            title="将题干、原图与解析带入 AI 对话追问"
          >
            <MessageSquarePlus className="w-3.5 h-3.5" /> 添加到对话
          </button>
        )}
        <button
          type="button"
          onClick={() => setEditingMistake(structuredClone(m))}
          className="px-2.5 py-1.5 rounded-full bg-[rgb(var(--fl-block-bg))] hover:bg-primaryContainer text-xs font-medium inline-flex items-center gap-1 fl-pressable"
        >
          <Edit3 className="w-3.5 h-3.5" /> 编辑
        </button>
        <button
          type="button"
          onClick={() => setPendingDeleteMistake(m)}
          className="p-1.5 rounded-full hover:bg-errorContainer hover:text-onErrorContainer text-onSurfaceVariant fl-pressable"
          title="删除错题"
        >
          <Trash2 className="w-4 h-4" />
        </button>
      </div>
    );

    const statusTagsRow = (
      <div className="flex flex-wrap items-center gap-1.5">
        <span className="px-2.5 py-0.5 rounded-full bg-errorContainer text-onErrorContainer text-[11px] font-medium">
          错因：{ERROR_CAUSES[m.errorCause]?.label}
        </span>
        {m.verificationStatus === 'verified' ? (
          <span className="px-2.5 py-0.5 rounded-full bg-emerald-500/15 text-emerald-400 text-[11px] inline-flex items-center gap-1">
            <ShieldCheck className="w-3.5 h-3.5" />
            {codeEval.passed ? 'Python 已验算' : '端侧已验算'}
          </span>
        ) : m.verificationStatus === 'mismatch' ? (
          <span className="px-2.5 py-0.5 rounded-full bg-errorContainer text-onErrorContainer text-[11px] inline-flex items-center gap-1">
            <AlertTriangle className="w-3.5 h-3.5" /> 提示复核
          </span>
        ) : (
          <span className="px-2.5 py-0.5 rounded-full bg-amber-500/15 text-amber-400 text-[11px] inline-flex items-center gap-1">
            <AlertTriangle className="w-3.5 h-3.5" /> 未程序验算
          </span>
        )}
      </div>
    );

    if (isMobileApp) {
      const mobileStatusTagsRow = (
        <div className="flex flex-wrap items-center gap-1.5">
          <span className="px-2.5 py-1 rounded-full fl-badge-rose text-[11px] font-semibold">
            错因：{ERROR_CAUSES[m.errorCause]?.label}
          </span>
          {m.verificationStatus === 'verified' ? (
            <span className="px-2.5 py-1 rounded-full fl-badge-sage text-[11px] font-semibold inline-flex items-center gap-1">
              <ShieldCheck className="w-3.5 h-3.5" />
              {codeEval.passed ? 'Python 已验算' : '端侧已验算'}
            </span>
          ) : m.verificationStatus === 'mismatch' ? (
            <span className="px-2.5 py-1 rounded-full fl-badge-rose text-[11px] font-semibold inline-flex items-center gap-1">
              <AlertTriangle className="w-3.5 h-3.5" /> 提示复核
            </span>
          ) : (
            <span className="px-2.5 py-1 rounded-full fl-badge-amber text-[11px] font-semibold inline-flex items-center gap-1">
              <AlertTriangle className="w-3.5 h-3.5" /> 未程序验算
            </span>
          )}
        </div>
      );

      const mobileActionButtons = (
        <div className="flex items-center gap-1.5 shrink-0">
          {onAddMistakeToChat && (
            <M3RippleBtn
              onClick={() => onAddMistakeToChat(m)}
              className="min-h-[48px] px-3.5 rounded-full bg-primaryContainer text-onPrimaryContainer text-[13px] font-semibold inline-flex items-center"
              title="将题干、原图与解析带入 AI 对话追问"
            >
              <MessageSquarePlus className="w-4 h-4 shrink-0" />
              <span>对话</span>
            </M3RippleBtn>
          )}
          <M3RippleBtn
            onClick={() => setEditingMistake(structuredClone(m))}
            aria-label="编辑错题"
            title="编辑错题"
            className="w-12 h-12 rounded-full bg-surfaceContainerHigh text-onSurface inline-flex items-center justify-center shrink-0"
          >
            <Edit3 className="w-[18px] h-[18px]" />
          </M3RippleBtn>
          <M3RippleBtn
            onClick={() => setPendingDeleteMistake(m)}
            aria-label="删除错题"
            title="删除错题"
            className="w-12 h-12 rounded-full bg-surfaceContainerHigh text-error inline-flex items-center justify-center shrink-0"
          >
            <Trash2 className="w-[18px] h-[18px]" />
          </M3RippleBtn>
        </div>
      );

      const isAnswerRevealed = revealedAnswerId === m.id;
      const hasDiagram = Boolean(
        (m.diagram?.kind === '2d' && m.diagram.spec_2d) ||
          (m.diagram?.kind === '3d' && m.diagram.spec_3d),
      );
      const hasCodeLogs = Boolean(m.codeLogs && m.codeLogs.length > 0);
      const imgs = getMistakeImages(m);

      return (
        <div className="m3-card p-4 space-y-4">
          {showMobileBackHeader ? (
            <div className="space-y-3">
              <div className="flex items-center justify-between gap-2">
                <M3RippleBtn
                  onClick={backToKpSubmenu}
                  className="min-h-[48px] px-4 rounded-full bg-surfaceContainerHigh text-[13px] font-semibold text-onSurface inline-flex items-center shrink-0"
                >
                  <ArrowLeft className="w-4 h-4" />
                  <span>返回</span>
                </M3RippleBtn>
                {mobileActionButtons}
              </div>

              <div className="space-y-2">
                <div className="flex items-start gap-2 min-w-0">
                  <span className="px-2.5 py-0.5 rounded-[10px] bg-primaryContainer text-onPrimaryContainer text-[11px] font-mono font-bold shrink-0 mt-0.5">
                    {m.primaryKpId}
                  </span>
                  <span className="text-[16px] font-bold text-onSurface leading-snug min-w-0">
                    {kpName}
                  </span>
                </div>
                {mobileStatusTagsRow}
              </div>
            </div>
          ) : (
            <div className="space-y-2.5">
              <div className="flex items-center justify-between gap-2">
                <div className="flex items-center gap-2 min-w-0 flex-1">
                  {isSplitLayout && (
                    <M3RippleBtn
                      onClick={() => setSplitListCollapsed((v) => !v)}
                      className={`min-h-[48px] px-3.5 rounded-full text-[12px] font-semibold shrink-0 ${
                        splitListCollapsed
                          ? 'bg-primaryContainer text-onPrimaryContainer'
                          : 'bg-surfaceContainerHigh text-onSurfaceVariant'
                      }`}
                      title={splitListCollapsed ? '展开左侧错题选择栏' : '折叠左侧错题选择栏'}
                    >
                      {splitListCollapsed ? (
                        <>
                          <PanelLeftOpen className="w-4 h-4" />
                          <span>列表</span>
                        </>
                      ) : (
                        <PanelLeftClose className="w-4 h-4" />
                      )}
                    </M3RippleBtn>
                  )}
                  <span className="px-2.5 py-0.5 rounded-[10px] bg-primaryContainer text-onPrimaryContainer text-[11px] font-mono font-bold shrink-0">
                    {m.primaryKpId}
                  </span>
                  <span className="text-[15px] font-bold text-onSurface leading-snug min-w-0 truncate">
                    {kpName}
                  </span>
                </div>
                {mobileActionButtons}
              </div>
              {mobileStatusTagsRow}
            </div>
          )}

          {imgs.length === 1 && (
            <ZoomableImage
              src={imgs[0]}
              alt="错题原图"
              className="max-h-60 rounded-[16px] bg-white block"
            />
          )}
          {imgs.length > 1 && (
            <div className="grid grid-cols-2 gap-2">
              {imgs.map((url, idx) => (
                <ZoomableImage
                  key={`${m.id}_img_${idx}`}
                  src={url}
                  alt={`错题原图 ${idx + 1}`}
                  badgeText={`第${idx + 1}张`}
                  className="w-full h-36 object-cover rounded-[16px] bg-white block"
                />
              ))}
            </div>
          )}

          <div className="m3-block p-4 space-y-2">
            <div className="text-[12px] font-semibold text-primary">原题题干</div>
            <div className="m3-selectable">
              <MathContent text={m.stemLatex} />
            </div>
          </div>

          <div className="rounded-[20px] bg-surfaceContainer overflow-hidden">
            <M3RippleBtn
              onClick={() => setRevealedAnswerId(isAnswerRevealed ? null : m.id)}
              aria-expanded={isAnswerRevealed}
              innerClassName="flex items-center justify-between gap-3 w-full text-left"
              className={`w-full min-h-[60px] px-4 py-3.5 transition-colors duration-200 ${
                isAnswerRevealed ? 'bg-primaryContainer text-onPrimaryContainer' : 'bg-surfaceContainer'
              }`}
            >
              <div className="flex items-center gap-3 min-w-0">
                <span
                  className={`w-10 h-10 rounded-[14px] flex items-center justify-center shrink-0 ${
                    isAnswerRevealed
                      ? 'bg-primary text-onPrimary'
                      : 'bg-primaryContainer text-onPrimaryContainer'
                  }`}
                >
                  {isAnswerRevealed ? <EyeOff className="w-5 h-5" /> : <Eye className="w-5 h-5" />}
                </span>
                <div className="min-w-0">
                  <div className="text-[14px] font-bold flex flex-wrap items-center gap-1.5">
                    <span>{isAnswerRevealed ? '参考答案与规范解析' : '答案与解析已隐藏'}</span>
                    {!isAnswerRevealed && hasDiagram && (
                      <span className="px-2 py-0.5 rounded-full fl-badge-sky text-[10px] font-semibold">
                        含{m.diagram?.kind === '3d' ? '3D' : '2D'}图解
                      </span>
                    )}
                    {!isAnswerRevealed && hasCodeLogs && (
                      <span className="px-2 py-0.5 rounded-full fl-badge-sage text-[10px] font-semibold">
                        含验算
                      </span>
                    )}
                  </div>
                  <div
                    className={`text-[12px] mt-0.5 truncate ${
                      isAnswerRevealed ? 'text-onPrimaryContainer' : 'text-onSurfaceVariant'
                    }`}
                  >
                    {isAnswerRevealed
                      ? '再次点击可收起答案，便于重做自测'
                      : '先独立思考再点击展开核对思路'}
                  </div>
                </div>
              </div>
              <span
                className={`px-3 py-1.5 rounded-full text-[12px] font-semibold inline-flex items-center gap-1 shrink-0 ${
                  isAnswerRevealed
                    ? 'bg-surfaceContainerLow text-onSurface'
                    : 'bg-primary text-onPrimary'
                }`}
              >
                <span>{isAnswerRevealed ? '收起' : '展开'}</span>
                {isAnswerRevealed ? (
                  <ChevronUp className="w-4 h-4" />
                ) : (
                  <ChevronDown className="w-4 h-4" />
                )}
              </span>
            </M3RippleBtn>

            <div
              className={`grid transition-[grid-template-rows,opacity] duration-260 ease-m3 ${
                isAnswerRevealed ? 'grid-rows-[1fr] opacity-100' : 'grid-rows-[0fr] opacity-0'
              }`}
            >
              <div className="overflow-hidden min-h-0">
                {isAnswerRevealed && (
                  <div className="p-4 space-y-3.5 animate-fade-in">
                    {m.handwritingDiagnosis && (
                      <div className="rounded-[16px] bg-tertiaryContainer text-onTertiaryContainer p-4 space-y-1.5">
                        <div className="text-[13px] font-bold">手写与错因诊断</div>
                        <div className="m3-selectable text-[13px]">
                          <MathContent text={m.handwritingDiagnosis} className="text-[13px]" />
                        </div>
                      </div>
                    )}

                    {m.diagram?.kind === '2d' && m.diagram.spec_2d && (
                      <MathDiagram2D spec={m.diagram.spec_2d} />
                    )}
                    {m.diagram?.kind === '3d' && m.diagram.spec_3d && (
                      <Geometry3DCanvas spec={m.diagram.spec_3d} />
                    )}

                    <div className="rounded-[16px] bg-surfaceContainerLow p-4 space-y-3">
                      <div className="text-[12px] font-semibold text-primary">规范解析</div>
                      <div className="m3-selectable">
                        <MathContent text={m.shanghaiSolutionMd} />
                      </div>
                      {m.finalAnswer && (
                        <div className="rounded-[14px] bg-surfaceContainer px-3.5 py-2.5 flex items-center flex-wrap gap-2 text-[14px] font-bold text-primary">
                          <CheckCircle2 className="w-4 h-4 shrink-0" />
                          <span>最终答案：</span>
                          <span className="m3-selectable">
                            <MathContent text={m.finalAnswer} className="inline font-bold" />
                          </span>
                        </div>
                      )}
                    </div>

                    {m.verificationNote && (
                      <div className="m3-selectable text-[12px] text-onSurfaceVariant px-1 leading-relaxed">
                        验算备注：{m.verificationNote}
                      </div>
                    )}

                    {m.codeLogs && m.codeLogs.length > 0 && (
                      <details className="rounded-[16px] bg-surfaceContainerLow p-3.5 text-[12px]">
                        <summary className="cursor-pointer font-semibold text-primary min-h-[36px] flex items-center select-none">
                          查看云端 Python 验算过程（{m.codeLogs.length} 步）
                        </summary>
                        <div className="mt-2.5 space-y-2.5">
                          {m.codeLogs.map((log, idx) => (
                            <div key={idx} className="space-y-1">
                              <div className="text-[11px] font-semibold text-onSurfaceVariant">
                                {log.kind === 'code' ? '执行代码' : '运行输出'}
                              </div>
                              <pre className="m3-selectable rounded-[12px] bg-surfaceContainer p-3 text-[11px] font-mono overflow-x-auto whitespace-pre-wrap break-words">
                                {log.content}
                              </pre>
                            </div>
                          ))}
                        </div>
                      </details>
                    )}
                  </div>
                )}
              </div>
            </div>
          </div>

          <div className="m3-block p-4 space-y-3">
            <div className="flex items-center justify-between text-[13px]">
              <span className="font-bold text-onSurface">记忆复习打卡</span>
              <span className="text-onSurfaceVariant text-[12px] tabular-nums">
                稳定度 {m.fsrs.stability} 天
              </span>
            </div>
            <div className="grid grid-cols-4 gap-2">
              {[
                { r: 1 as FsrsRating, label: '重来', cls: 'fl-badge-rose' },
                { r: 2 as FsrsRating, label: '困难', cls: 'fl-badge-amber' },
                { r: 3 as FsrsRating, label: '记得', cls: 'fl-badge-sky' },
                { r: 4 as FsrsRating, label: '秒杀', cls: 'fl-badge-sage' },
              ].map((btn) => (
                <M3RippleBtn
                  key={btn.r}
                  onClick={() => handleFsrsRate(btn.r)}
                  className={`min-h-[48px] rounded-full text-[13px] font-bold ${btn.cls}`}
                >
                  {btn.label}
                </M3RippleBtn>
              ))}
            </div>
            {reviewToast && (
              <div className="text-[12px] text-primary font-medium">{reviewToast}</div>
            )}
          </div>
        </div>
      );
    }

    return (
    <div className="fl-card p-4 sm:p-5 space-y-4">
      {showMobileBackHeader ? (
        <div className="space-y-3">
          <div className="flex items-center justify-between gap-2 pb-2.5 border-b border-outlineVariant/30">
            <button
              type="button"
              onClick={backToKpSubmenu}
              className="inline-flex items-center gap-1 px-3 py-1.5 rounded-full bg-[rgb(var(--fl-block-bg))] text-xs font-semibold text-onSurface shrink-0 fl-pressable"
            >
              <ArrowLeft className="w-3.5 h-3.5" />
              返回
            </button>
            {actionButtons}
          </div>

          <div className="space-y-2">
            <div className="flex items-start gap-2 min-w-0">
              <span className="px-2 py-0.5 rounded-md bg-primaryContainer text-onPrimaryContainer text-[11px] font-mono font-bold shrink-0 mt-0.5">
                {m.primaryKpId}
              </span>
              <span className="text-sm font-bold text-onSurface leading-snug min-w-0">
                {kpName}
              </span>
            </div>
            {statusTagsRow}
          </div>
        </div>
      ) : (
        <div className="space-y-2">
          <div className="flex items-start justify-between gap-2.5">
            <div className="flex items-start gap-2 min-w-0 flex-1">
              {isSplitLayout && (
                <button
                  type="button"
                  onClick={() => setSplitListCollapsed((v) => !v)}
                  className={`px-2.5 py-1 rounded-full text-xs font-semibold inline-flex items-center gap-1 shrink-0 fl-pressable transition-colors ${
                    splitListCollapsed
                      ? 'bg-primaryContainer text-onPrimaryContainer'
                      : 'bg-[rgb(var(--fl-block-bg))] text-onSurfaceVariant hover:text-onSurface hover:bg-primaryContainer/50'
                  }`}
                  title={splitListCollapsed ? '展开左侧错题选择栏' : '折叠左侧错题选择栏，扩宽解析视野'}
                >
                  {splitListCollapsed ? (
                    <>
                      <PanelLeftOpen className="w-3.5 h-3.5" />
                      <span>展开列表</span>
                    </>
                  ) : (
                    <>
                      <PanelLeftClose className="w-3.5 h-3.5" />
                      <span className="hidden xl:inline">收起列表</span>
                    </>
                  )}
                </button>
              )}
              <span className="px-2 py-0.5 rounded-md bg-primaryContainer text-onPrimaryContainer text-[11px] font-mono font-bold shrink-0 mt-0.5">
                {m.primaryKpId}
              </span>
              <span className="text-sm font-bold text-onSurface leading-snug min-w-0">
                {kpName}
              </span>
            </div>
            {actionButtons}
          </div>
          {statusTagsRow}
        </div>
      )}

      {(() => {
        const imgs = getMistakeImages(m);
        if (imgs.length === 0) return null;
        if (imgs.length === 1) {
          return (
            <ZoomableImage
              src={imgs[0]}
              alt="错题原图"
              className="max-h-56 rounded-2xl border border-outlineVariant/50 bg-white block"
            />
          );
        }
        return (
          <div className="grid grid-cols-2 sm:grid-cols-3 gap-2">
            {imgs.map((url, idx) => (
              <ZoomableImage
                key={`${m.id}_img_${idx}`}
                src={url}
                alt={`错题原图 ${idx + 1}`}
                badgeText={`第${idx + 1}张`}
                className="w-full h-36 object-cover rounded-2xl border border-outlineVariant/50 bg-white block"
              />
            ))}
          </div>
        );
      })()}

      <div className="fl-block p-3.5">
        <div className="text-xs font-semibold text-primary mb-1">原题题干</div>
        <MathContent text={m.stemLatex} />
      </div>

      {(() => {
        const isAnswerRevealed = revealedAnswerId === m.id;
        const hasDiagram = Boolean(
          (m.diagram?.kind === '2d' && m.diagram.spec_2d) ||
            (m.diagram?.kind === '3d' && m.diagram.spec_3d),
        );
        const hasCodeLogs = Boolean(m.codeLogs && m.codeLogs.length > 0);
        return (
          <div className="rounded-2xl border border-outlineVariant/45 bg-surfaceContainerLowest/70 overflow-hidden transition-colors duration-240">
            <button
              type="button"
              onClick={() => setRevealedAnswerId(isAnswerRevealed ? null : m.id)}
              aria-expanded={isAnswerRevealed}
              className={`w-full px-4 py-3 flex items-center justify-between gap-3 text-left transition-colors duration-200 fl-pressable ${
                isAnswerRevealed
                  ? 'bg-primaryContainer/35 border-b border-outlineVariant/35'
                  : 'hover:bg-[rgb(var(--fl-block-bg))]'
              }`}
            >
              <div className="flex items-center gap-2.5 min-w-0">
                <span
                  className={`w-8 h-8 rounded-xl flex items-center justify-center shrink-0 transition-colors duration-200 ${
                    isAnswerRevealed
                      ? 'bg-primary text-onPrimary'
                      : 'bg-primaryContainer text-onPrimaryContainer'
                  }`}
                >
                  {isAnswerRevealed ? (
                    <EyeOff className="w-4 h-4" />
                  ) : (
                    <Eye className="w-4 h-4" />
                  )}
                </span>
                <div className="min-w-0">
                  <div className="text-xs sm:text-[13px] font-bold text-onSurface flex flex-wrap items-center gap-1.5">
                    <span>{isAnswerRevealed ? '参考答案与规范解析' : '答案与解析已隐藏'}</span>
                    {!isAnswerRevealed && hasDiagram && (
                      <span className="px-1.5 py-0.5 rounded-md bg-primary/15 text-primary text-[10px] font-semibold">
                        含{m.diagram?.kind === '3d' ? '3D' : '2D'}图解
                      </span>
                    )}
                    {!isAnswerRevealed && hasCodeLogs && (
                      <span className="px-1.5 py-0.5 rounded-md bg-emerald-500/15 text-emerald-500 text-[10px] font-semibold">
                        含验算
                      </span>
                    )}
                  </div>
                  <div className="text-[11px] text-onSurfaceVariant mt-0.5 truncate">
                    {isAnswerRevealed
                      ? '点击右侧按钮可再次隐藏，便于独立重做自测'
                      : '先独立思考再点击展开核对思路与最终答案'}
                  </div>
                </div>
              </div>
              <span
                className={`px-3 py-1.5 rounded-full text-xs font-semibold inline-flex items-center gap-1 shrink-0 transition-colors duration-200 ${
                  isAnswerRevealed
                    ? 'bg-[rgb(var(--fl-block-bg))] text-onSurface'
                    : 'bg-primary text-onPrimary'
                }`}
              >
                <span>{isAnswerRevealed ? '收起答案' : '展开答案'}</span>
                {isAnswerRevealed ? (
                  <ChevronUp className="w-3.5 h-3.5" />
                ) : (
                  <ChevronDown className="w-3.5 h-3.5" />
                )}
              </span>
            </button>

            <div
              className={`grid transition-[grid-template-rows,opacity] duration-260 ease-[cubic-bezier(0.22,1,0.36,1)] ${
                isAnswerRevealed ? 'grid-rows-[1fr] opacity-100' : 'grid-rows-[0fr] opacity-0'
              }`}
            >
              <div className="overflow-hidden min-h-0">
                {isAnswerRevealed && (
                  <div className="p-3.5 sm:p-4 space-y-3.5 animate-fade-in">
                    {m.handwritingDiagnosis && (
                      <div className="rounded-2xl bg-tertiaryContainer/35 p-3.5 text-xs space-y-1 border border-outlineVariant/40">
                        <div className="font-bold text-onSurface">手写与错因诊断</div>
                        <MathContent text={m.handwritingDiagnosis} className="text-xs" />
                      </div>
                    )}

                    {m.diagram?.kind === '2d' && m.diagram.spec_2d && (
                      <MathDiagram2D spec={m.diagram.spec_2d} />
                    )}
                    {m.diagram?.kind === '3d' && m.diagram.spec_3d && (
                      <Geometry3DCanvas spec={m.diagram.spec_3d} />
                    )}

                    <div className="rounded-2xl bg-surfaceContainerLowest p-4 border border-outlineVariant/40">
                      <MathContent text={m.shanghaiSolutionMd} />
                      {m.finalAnswer && (
                        <div className="mt-3 pt-2.5 border-t border-outlineVariant/40 flex items-center gap-2 text-sm font-bold text-primary">
                          <CheckCircle2 className="w-4 h-4 shrink-0" />
                          <span>最终答案：</span>
                          <MathContent text={m.finalAnswer} className="inline font-bold" />
                        </div>
                      )}
                    </div>

                    {m.verificationNote && (
                      <div className="text-[11px] text-onSurfaceVariant px-1 leading-relaxed">
                        验算备注：{m.verificationNote}
                      </div>
                    )}

                    {m.codeLogs && m.codeLogs.length > 0 && (
                      <details className="fl-block p-3 text-xs">
                        <summary className="cursor-pointer font-semibold text-primary select-none">
                          查看云端 Python 验算过程（{m.codeLogs.length} 步）
                        </summary>
                        <div className="mt-2.5 space-y-2">
                          {m.codeLogs.map((log, idx) => (
                            <div key={idx} className="space-y-1">
                              <div className="text-[10.5px] font-semibold text-onSurfaceVariant">
                                {log.kind === 'code' ? '执行代码' : '运行输出'}
                              </div>
                              <pre className="rounded-xl bg-surfaceContainerLowest border border-outlineVariant/40 p-2.5 text-[11px] font-mono overflow-x-auto whitespace-pre-wrap break-words">
                                {log.content}
                              </pre>
                            </div>
                          ))}
                        </div>
                      </details>
                    )}
                  </div>
                )}
              </div>
            </div>
          </div>
        );
      })()}

      <div className="fl-block p-3.5 space-y-2">
        <div className="flex items-center justify-between text-xs">
          <span className="font-bold">记忆复习打卡</span>
          <span className="text-onSurfaceVariant tabular-nums">
            稳定度 {m.fsrs.stability} 天
          </span>
        </div>
        <div className="grid grid-cols-4 gap-2">
          {[
            { r: 1 as FsrsRating, label: '重来', cls: 'bg-errorContainer text-onErrorContainer' },
            { r: 2 as FsrsRating, label: '困难', cls: 'bg-amber-500/20 text-amber-400' },
            { r: 3 as FsrsRating, label: '记得', cls: 'bg-primaryContainer text-onPrimaryContainer' },
            { r: 4 as FsrsRating, label: '秒杀', cls: 'bg-emerald-500/20 text-emerald-400' },
          ].map((btn) => (
            <button
              key={btn.r}
              type="button"
              onClick={() => handleFsrsRate(btn.r)}
              className={`py-2 rounded-xl text-xs font-bold fl-pressable ${btn.cls}`}
            >
              {btn.label}
            </button>
          ))}
        </div>
        {reviewToast && (
          <div className="text-xs text-primary font-medium">{reviewToast}</div>
        )}
      </div>
    </div>
    );
  };

  // 渲染紧凑型错题入口行（知识点次级菜单内）
  const renderCompactMistakeRow = (m: MistakeRecord, isSecondaryRef = false) => {
    const isSelected = activeMistake?.id === m.id;
    const due = isMistakeDue(m);
    const cause = ERROR_CAUSES[m.errorCause];
    const has3d = m.diagram?.kind === '3d';
    const has2d = m.diagram?.kind === '2d';
    const hasImg = Boolean(m.rawImageDataUrl);

    if (isMobileApp) {
      return (
        <M3SegmentedListItem
          key={`${isSecondaryRef ? 'sec_' : ''}${m.id}`}
          active={isSplitLayout && isSelected}
          onClick={() => openMistakeDetail(m)}
          showChevron
          leading={
            <span
              className={`w-9 h-9 rounded-[12px] text-[12px] font-bold flex items-center justify-center shrink-0 ${
                due
                  ? 'fl-badge-amber'
                  : m.mastered
                    ? 'fl-badge-sage'
                    : 'bg-primaryContainer text-onPrimaryContainer'
              }`}
            >
              {Q_TYPE_BADGE[m.qType] || '题'}
            </span>
          }
          title={extractStemPreview(m.stemLatex, 44)}
          subtitle={
            <span className="inline-flex flex-wrap items-center gap-1.5 text-[12px]">
              <span>{cause?.shortLabel}</span>
              <span>·</span>
              <span className="tabular-nums">难度{m.difficulty}</span>
              {has3d && (
                <span className="px-1.5 py-0.5 rounded-full fl-badge-sky text-[10px] font-semibold">
                  3D
                </span>
              )}
              {!has3d && has2d && (
                <span className="px-1.5 py-0.5 rounded-full fl-badge-sky text-[10px] font-semibold">
                  2D
                </span>
              )}
              {!has3d && !has2d && hasImg && (
                <span className="px-1.5 py-0.5 rounded-full bg-surfaceContainerHigh text-onSurfaceVariant text-[10px] font-medium">
                  原图
                </span>
              )}
            </span>
          }
          trailing={
            due ? (
              <span className="px-2.5 py-0.5 rounded-full fl-badge-amber text-[11px] font-semibold inline-flex items-center gap-1 shrink-0">
                <Clock className="w-3 h-3" /> 待复习
              </span>
            ) : m.mastered ? (
              <span className="px-2.5 py-0.5 rounded-full fl-badge-sage text-[11px] font-semibold shrink-0">
                已掌握
              </span>
            ) : null
          }
        />
      );
    }

    return (
      <PrismListRow
        key={`${isSecondaryRef ? 'sec_' : ''}${m.id}`}
        active={isSplitLayout && isSelected}
        onClick={() => openMistakeDetail(m)}
        chevron
        leading={
          <span
            className={`w-7 h-7 rounded-[9px] text-[11px] font-bold flex items-center justify-center ${
              due
                ? 'bg-amber-500/20 text-amber-400'
                : m.mastered
                  ? 'bg-emerald-500/20 text-emerald-400'
                  : 'bg-primaryContainer text-onPrimaryContainer'
            }`}
          >
            {Q_TYPE_BADGE[m.qType] || '题'}
          </span>
        }
        title={extractStemPreview(m.stemLatex, 44)}
        subtitle={
          <span className="inline-flex flex-wrap items-center gap-1.5">
            <span>{cause?.shortLabel}</span>
            <span className="opacity-50">·</span>
            <span className="tabular-nums">难度{m.difficulty}</span>
            {has3d && <span className="px-1 py-0.2 rounded bg-primary/15 text-primary text-[10px]">3D</span>}
            {!has3d && has2d && <span className="px-1 py-0.2 rounded bg-primary/15 text-primary text-[10px]">2D</span>}
            {!has3d && !has2d && hasImg && (
              <span className="px-1 py-0.2 rounded bg-[rgb(var(--fl-inset-bg))] text-[10px]">原图</span>
            )}
          </span>
        }
        trailing={
          due ? (
            <span className="px-2 py-0.5 rounded-full bg-amber-500/15 text-amber-400 text-[10px] font-semibold inline-flex items-center gap-0.5 shrink-0">
              <Clock className="w-2.5 h-2.5" /> 待复习
            </span>
          ) : m.mastered ? (
            <span className="px-2 py-0.5 rounded-full bg-emerald-500/15 text-emerald-400 text-[10px] font-semibold shrink-0">
              已掌握
            </span>
          ) : null
        }
      />
    );
  };

  // Level 2A：独立简洁的「录入错题」二级页面，支持多图上传（至 API 上限）与「附加提示词」
  const renderComposerSubpage = () => {
    const totalApproxKb = Math.round(
      uploadImgs.reduce((sum, img) => sum + img.approxBytes, 0) / 1024,
    );
    if (isMobileApp) {
      return (
        <PrismSubpageView viewKey="composer" direction={navDirection} className="space-y-4">
          <div className="m3-card p-2.5 flex items-center justify-between gap-2">
            <M3RippleBtn
              onClick={backToKpList}
              className="min-h-[48px] px-4 rounded-full bg-surfaceContainerHigh text-[13px] font-semibold text-onSurface shrink-0"
            >
              <ArrowLeft className="w-4 h-4" />
              <span>返回</span>
            </M3RippleBtn>
            <div className="text-[15px] font-bold text-onSurface truncate">录入新错题</div>
            <span className="px-2.5 py-1 rounded-full bg-secondaryContainer text-onSecondaryContainer text-[11px] font-semibold shrink-0 max-w-[42%] truncate">
              {selSummary.modelLabel}
            </span>
          </div>

          <div className="m3-card p-4 space-y-4">
            <div className="grid grid-cols-2 gap-3">
              <M3RippleLabel className="min-h-[88px] py-4 px-3 rounded-[24px] bg-primaryContainer text-onPrimaryContainer text-[14px] font-bold flex flex-col items-center justify-center cursor-pointer">
                <Camera className="w-6 h-6" />
                <span>{uploadImgs.length > 0 ? '继续拍照追加' : '拍照上传'}</span>
                <input
                  type="file"
                  accept="image/*"
                  capture="environment"
                  className="hidden"
                  onChange={handleImageSelect}
                />
              </M3RippleLabel>
              <M3RippleLabel className="min-h-[88px] py-4 px-3 rounded-[24px] bg-secondaryContainer text-onSecondaryContainer text-[14px] font-bold flex flex-col items-center justify-center cursor-pointer">
                <ImagePlus className="w-6 h-6" />
                <span>相册多选图</span>
                <input
                  type="file"
                  accept="image/*"
                  multiple
                  className="hidden"
                  onChange={handleImageSelect}
                />
              </M3RippleLabel>
            </div>

            <div className="flex items-center justify-between gap-2 text-[12px] text-onSurfaceVariant px-1">
              <span>{imageLimits.label}</span>
              {uploadImgs.length > 0 && (
                <span className="tabular-nums font-semibold text-onSurface">
                  已添 {uploadImgs.length} 张 · {totalApproxKb} KB
                </span>
              )}
            </div>

            {uploadImgs.length > 0 && (
              <div className="m3-block p-3.5 space-y-3">
                <div className="flex items-center justify-between gap-2">
                  <span className="text-[13px] font-semibold text-onSurface">
                    已选图片（点击放大预览）
                  </span>
                  <M3RippleBtn
                    onClick={() => {
                      setUploadImgs([]);
                      setPendingOcr(null);
                    }}
                    className="min-h-[40px] px-3 rounded-full bg-errorContainer text-onErrorContainer text-[12px] font-semibold"
                  >
                    清空
                  </M3RippleBtn>
                </div>
                <div className="grid grid-cols-3 gap-2">
                  {uploadImgs.map((img, idx) => (
                    <div
                      key={img.id}
                      className="relative rounded-[14px] bg-white overflow-hidden aspect-square"
                    >
                      <ZoomableImage
                        src={img.dataUrl}
                        alt={`待分析错题第 ${idx + 1} 张`}
                        badgeText=""
                        wrapperClassName="w-full h-full block"
                        className="w-full h-full object-cover block"
                      />
                      <span className="absolute left-1.5 top-1.5 px-1.5 py-0.5 rounded-full bg-black/65 text-white text-[10px] font-bold pointer-events-none">
                        {idx + 1}
                      </span>
                      <button
                        type="button"
                        onClick={(e) => {
                          e.stopPropagation();
                          setUploadImgs((prev) => prev.filter((item) => item.id !== img.id));
                          setPendingOcr(null);
                        }}
                        aria-label="移除此图"
                        className="absolute right-1 top-1 w-8 h-8 rounded-full bg-black/65 text-white flex items-center justify-center"
                      >
                        <X className="w-4 h-4" />
                      </button>
                    </div>
                  ))}
                </div>
              </div>
            )}

            <div className="m3-block p-3.5 space-y-2">
              <div className="flex items-center justify-between gap-2 px-0.5">
                <label className="text-[13px] font-semibold text-onSurface">附加提示词</label>
                <span className="text-[11px] text-onSurfaceVariant">可选 · 补充卡壳点</span>
              </div>
              <textarea
                rows={3}
                value={userNote}
                onChange={(e) => setUserNote(e.target.value)}
                placeholder="例如：已知函数 f(x)=... 或补充“重点看第二步绝对值讨论是否漏解”"
                className="m3-selectable w-full rounded-[16px] bg-surfaceContainerHigh px-3.5 py-3 text-[14px] text-onSurface placeholder:text-onSurfaceVariant focus:outline-none focus:ring-2 focus:ring-primary/40"
              />
            </div>

            {queueToast && (
              <div className="rounded-[16px] fl-badge-sage px-4 py-3 text-[13px] font-semibold flex items-center gap-2">
                <CheckCircle2 className="w-4 h-4 shrink-0" />
                <span>{queueToast}</span>
              </div>
            )}

            {pendingOcr ? (
              <div className="m3-block p-4 space-y-3">
                <div className="flex items-center justify-between gap-2">
                  <span className="text-[13px] font-bold text-primary">
                    第 1 步完成 · 核对题干符号
                  </span>
                  <span className="px-2.5 py-0.5 rounded-full bg-primaryContainer text-onPrimaryContainer text-[11px] font-semibold">
                    {pendingOcr.qType === 'fill_blank'
                      ? '填空题'
                      : pendingOcr.qType === 'single_choice'
                        ? '选择题'
                        : '解答题'}
                  </span>
                </div>

                <div className="rounded-[16px] bg-surfaceContainerLow p-3.5 space-y-1">
                  <div className="text-[11px] text-onSurfaceVariant">公式实时预览</div>
                  <div className="m3-selectable">
                    <MathContent text={pendingOcr.stemLatex} className="text-[13px]" />
                  </div>
                </div>

                {pendingOcr.ocrWarnings.length > 0 && (
                  <div className="rounded-[16px] fl-badge-amber p-3 text-[12px] space-y-1">
                    <div className="font-semibold">AI 标注疑似模糊处：</div>
                    <ul className="list-disc pl-4 space-y-0.5">
                      {pendingOcr.ocrWarnings.map((w, idx) => (
                        <li key={idx}>{w}</li>
                      ))}
                    </ul>
                  </div>
                )}

                {pendingOcr.handwritingSummary && (
                  <div className="m3-selectable text-[12px] text-onSurfaceVariant px-0.5">
                    手写识别：{pendingOcr.handwritingSummary}
                  </div>
                )}

                <textarea
                  rows={4}
                  value={pendingOcr.stemLatex}
                  onChange={(e) =>
                    setPendingOcr((prev) =>
                      prev ? { ...prev, stemLatex: e.target.value } : null,
                    )
                  }
                  className="m3-selectable w-full rounded-[16px] bg-surfaceContainerHigh px-3.5 py-3 text-[13px] font-mono text-onSurface focus:outline-none focus:ring-2 focus:ring-primary/40"
                />

                <div className="flex flex-wrap items-center gap-2">
                  <M3RippleBtn
                    disabled={Boolean(busyMsg) || !pendingOcr.stemLatex.trim()}
                    onClick={() => handleEnqueueCurrent(pendingOcr.stemLatex)}
                    className="flex-1 min-w-[180px] min-h-[52px] px-4 rounded-full bg-primary text-onPrimary text-[14px] font-bold disabled:opacity-50"
                  >
                    {busyMsg ? (
                      <Loader2 className="w-4 h-4 animate-spin" />
                    ) : (
                      <CheckCircle2 className="w-4 h-4" />
                    )}
                    <span>
                      {busyMsg
                        ? '正在识图...'
                        : isQueueHoldActive
                          ? '确认题干 · 暂存队列'
                          : '确认题干 · 加入队列'}
                    </span>
                  </M3RippleBtn>
                  <M3RippleBtn
                    disabled={Boolean(busyMsg)}
                    onClick={() => void handleOcrStep()}
                    className="min-h-[48px] px-4 rounded-full bg-secondaryContainer text-onSecondaryContainer text-[13px] font-semibold disabled:opacity-50"
                  >
                    重识
                  </M3RippleBtn>
                  <M3RippleBtn
                    disabled={Boolean(busyMsg)}
                    onClick={() => setPendingOcr(null)}
                    className="min-h-[48px] px-4 rounded-full bg-surfaceContainerHigh text-onSurfaceVariant text-[13px] font-semibold disabled:opacity-50"
                  >
                    取消
                  </M3RippleBtn>
                </div>
              </div>
            ) : (
              <M3RippleBtn
                disabled={Boolean(busyMsg)}
                onClick={() => {
                  if (
                    confirmStemBeforeSolve &&
                    !isQueueHoldActive &&
                    uploadImgs.length > 0 &&
                    mistakeSelection.provider !== 'clipboard' &&
                    mistakeSelection.provider !== 'antigravity'
                  ) {
                    void handleOcrStep();
                  } else {
                    handleEnqueueCurrent();
                  }
                }}
                className="w-full min-h-[52px] px-5 rounded-full bg-primary text-onPrimary text-[15px] font-bold disabled:opacity-50"
              >
                {busyMsg ? (
                  <Loader2 className="w-5 h-5 animate-spin" />
                ) : (
                  <ListPlus className="w-5 h-5" />
                )}
                <span>
                  {busyMsg
                    ? '正在识图校对...'
                    : mistakeSelection.provider === 'clipboard'
                      ? '剪贴板桥接生成解析'
                      : confirmStemBeforeSolve &&
                          !isQueueHoldActive &&
                          uploadImgs.length > 0 &&
                          mistakeSelection.provider !== 'antigravity'
                        ? '第 1 步：识别并核对题干'
                        : isQueueHoldActive
                          ? '暂存到待发送队列'
                          : '生成上海规范解析 · 加入队列'}
                </span>
              </M3RippleBtn>
            )}

            {/* 折叠式高级选项（纯 Tonal + M3ConnectedButtonGroup + M3Switch） */}
            <div className="m3-block overflow-hidden">
              <M3RippleBtn
                onClick={() => setAdvancedOpen((v) => !v)}
                innerClassName="flex items-center justify-between gap-2 w-full"
                className="w-full min-h-[52px] px-4 py-3 text-[13px] font-semibold text-onSurface"
              >
                <span className="inline-flex items-center gap-2 shrink-0">
                  <SlidersHorizontal className="w-4 h-4 text-primary" />
                  高级选项
                </span>
                <span className="inline-flex items-center gap-1.5 min-w-0 text-[12px] font-medium text-onSurfaceVariant">
                  <span className="truncate">{selSummary.fullText}</span>
                  <ChevronDown
                    className={`w-4 h-4 shrink-0 transition-transform duration-200 ${
                      advancedOpen ? 'rotate-180' : ''
                    }`}
                  />
                </span>
              </M3RippleBtn>

              <div
                className={`grid transition-[grid-template-rows,opacity] duration-250 ease-m3 ${
                  advancedOpen ? 'grid-rows-[1fr] opacity-100' : 'grid-rows-[0fr] opacity-0'
                }`}
              >
                <div className="overflow-hidden">
                  <div className="px-4 pb-4 pt-1 space-y-4">
                    <div className="space-y-2">
                      <div className="text-[12px] font-semibold text-onSurfaceVariant px-1">
                        解析模式
                      </div>
                      <M3ConnectedButtonGroup<string>
                        tone="primary"
                        value={mistakeSelection.provider}
                        onChange={(provId) => {
                          const p = providerCatalog.find((x) => x.id === provId);
                          if (!p) return;
                          const preferredModelId =
                            p.id === 'api'
                              ? aiSettings.model
                              : p.id === 'deepseek'
                                ? aiSettings.deepseekModel || 'deepseek-flash'
                                : p.models[0]?.id || 'gemini-4-hydrogen';
                          const mEntry =
                            p.models.find((m) => m.id === preferredModelId) ?? p.models[0];
                          const prefEffort =
                            mEntry?.efforts.find((e) => e.id === 'high')?.id ??
                            mEntry?.efforts[0]?.id ??
                            'default';
                          updateMistakeSelection({
                            provider: p.id,
                            model: mEntry?.id || preferredModelId,
                            effort: prefEffort,
                          });
                        }}
                        options={providerCatalog.map((p) => ({
                          value: p.id,
                          label: p.label.replace(' API', ''),
                        }))}
                      />
                    </div>

                    {activeProviderEntry && activeProviderEntry.id !== 'clipboard' && (
                      <div className="space-y-2">
                        <div className="text-[12px] font-semibold text-onSurfaceVariant px-1">
                          选择模型（{activeProviderEntry.label}）
                        </div>
                        <div className="flex flex-wrap gap-2">
                          {activeProviderEntry.models.map((m) => {
                            const active = m.id === mistakeSelection.model;
                            return (
                              <M3RippleBtn
                                key={m.id}
                                onClick={() => {
                                  const keepEffort = m.efforts.find(
                                    (e) => e.id === mistakeSelection.effort,
                                  )?.id;
                                  const fallbackEffort =
                                    m.efforts.find((e) => e.id === 'high')?.id ??
                                    m.efforts[0]?.id ??
                                    'default';
                                  updateMistakeSelection({
                                    provider: mistakeSelection.provider,
                                    model: m.id,
                                    effort: keepEffort || fallbackEffort,
                                  });
                                }}
                                className={`min-h-[48px] px-3.5 py-2 rounded-[16px] text-left transition-colors ${
                                  active
                                    ? 'bg-secondaryContainer text-onSecondaryContainer font-semibold'
                                    : 'bg-surfaceContainerHigh text-onSurface'
                                }`}
                                innerClassName="flex flex-col items-start"
                              >
                                <span className="text-[12px] leading-tight">{m.label}</span>
                                {m.hint && (
                                  <span className="text-[10px] opacity-80 leading-tight mt-0.5">
                                    {m.hint}
                                  </span>
                                )}
                              </M3RippleBtn>
                            );
                          })}
                        </div>
                      </div>
                    )}

                    {activeModelEntry && activeModelEntry.efforts.length > 1 && (
                      <div className="space-y-2">
                        <div className="text-[12px] font-semibold text-onSurfaceVariant px-1">
                          思考强度
                        </div>
                        {activeModelEntry.efforts.length <= 4 ? (
                          <M3ConnectedButtonGroup<string>
                            tone="secondary"
                            value={mistakeSelection.effort}
                            onChange={(effId) =>
                              updateMistakeSelection({
                                provider: mistakeSelection.provider,
                                model: activeModelEntry.id,
                                effort: effId,
                              })
                            }
                            options={activeModelEntry.efforts.map((ef) => ({
                              value: ef.id,
                              label: ef.shortLabel,
                            }))}
                          />
                        ) : (
                          <div className="flex flex-wrap gap-2">
                            {activeModelEntry.efforts.map((ef) => {
                              const active = ef.id === mistakeSelection.effort;
                              return (
                                <M3RippleBtn
                                  key={ef.id}
                                  onClick={() =>
                                    updateMistakeSelection({
                                      provider: mistakeSelection.provider,
                                      model: activeModelEntry.id,
                                      effort: ef.id,
                                    })
                                  }
                                  className={`min-h-[44px] px-3.5 rounded-full text-[12px] font-semibold ${
                                    active
                                      ? 'bg-secondaryContainer text-onSecondaryContainer'
                                      : 'bg-surfaceContainerHigh text-onSurfaceVariant'
                                  }`}
                                >
                                  {ef.shortLabel}
                                </M3RippleBtn>
                              );
                            })}
                          </div>
                        )}
                      </div>
                    )}

                    <div className="space-y-1">
                      {mistakeSelection.provider === 'api' && (
                        <div
                          onClick={() =>
                            onUpdateAiSettings?.({
                              enableCodeExecution: !aiSettings.enableCodeExecution,
                            })
                          }
                          className="min-h-[56px] rounded-[16px] bg-surfaceContainerLow px-3.5 py-2 flex items-center justify-between gap-3 cursor-pointer"
                        >
                          <div className="min-w-0">
                            <div className="text-[13px] font-semibold text-onSurface">
                              开启云端 Python 代码验算
                            </div>
                            <div className="text-[11px] text-onSurfaceVariant">
                              在云端沙盒核验方程与数值结果
                            </div>
                          </div>
                          <M3Switch
                            checked={Boolean(aiSettings.enableCodeExecution)}
                            ariaLabel="开启云端 Python 代码验算"
                            onChange={(checked) =>
                              onUpdateAiSettings?.({ enableCodeExecution: checked })
                            }
                          />
                        </div>
                      )}

                      {(mistakeSelection.provider === 'api' ||
                        mistakeSelection.provider === 'deepseek') && (
                        <div
                          onClick={() => {
                            const next = !confirmStemBeforeSolve;
                            onUpdateAiSettings?.({ confirmStemBeforeSolve: next });
                            if (!next) setPendingOcr(null);
                          }}
                          className="min-h-[56px] rounded-[16px] bg-surfaceContainerLow px-3.5 py-2 flex items-center justify-between gap-3 cursor-pointer"
                        >
                          <div className="min-w-0">
                            <div className="text-[13px] font-semibold text-onSurface">
                              先核对题干再解析
                            </div>
                            <div className="text-[11px] text-onSurfaceVariant">
                              {isQueueHoldActive
                                ? '队列等待模式已开启，录入时直接暂存本地'
                                : '先识图微调绝对值/上下标再入队'}
                            </div>
                          </div>
                          <M3Switch
                            checked={confirmStemBeforeSolve}
                            ariaLabel="先核对题干再解析"
                            onChange={(checked) => {
                              onUpdateAiSettings?.({ confirmStemBeforeSolve: checked });
                              if (!checked) setPendingOcr(null);
                            }}
                          />
                        </div>
                      )}

                      {mistakeSelection.provider === 'antigravity' && (
                        <div className="rounded-[16px] bg-surfaceContainerLow px-3.5 py-3 text-[12px] text-onSurfaceVariant leading-relaxed">
                          Antigravity 模式经电脑端局域网队列顺序解析，完成后自动将规范解析与数据库同步到双端。
                        </div>
                      )}
                    </div>
                  </div>
                </div>
              </div>
            </div>

            {busyMsg && (
              <div className="rounded-[16px] bg-primaryContainer text-onPrimaryContainer p-3.5 text-[13px] flex items-center gap-2">
                <Loader2 className="w-4 h-4 animate-spin shrink-0" />
                <span>{busyMsg}</span>
              </div>
            )}

            {errorMsg && (
              <div className="rounded-[16px] bg-errorContainer text-onErrorContainer p-3.5 text-[13px] space-y-2.5">
                <div className="leading-relaxed break-words">{errorMsg}</div>
                <M3RippleBtn
                  onClick={() => handleOpenClipboard(pendingOcr?.stemLatex)}
                  className="min-h-[44px] px-4 rounded-full bg-surfaceContainerLow text-onSurface text-[12px] font-semibold"
                >
                  转入剪贴板桥接解析
                </M3RippleBtn>
              </div>
            )}
          </div>
        </PrismSubpageView>
      );
    }
    return (
      <PrismSubpageView viewKey="composer" direction={navDirection} className="space-y-3.5">
        <div className="fl-card p-3 flex items-center justify-between gap-2">
          <button
            type="button"
            onClick={backToKpList}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-full bg-[rgb(var(--fl-block-bg))] text-xs font-semibold text-onSurface fl-pressable shrink-0"
          >
            <ArrowLeft className="w-3.5 h-3.5" />
            返回错题本
          </button>
          <div className="text-xs font-bold text-onSurface">录入新错题</div>
          <span className="px-2.5 py-1 rounded-full bg-[rgb(var(--fl-block-bg))] text-[11px] font-medium text-onSurfaceVariant shrink-0 max-w-[46%] truncate">
            {selSummary.modelLabel}
            {selSummary.effortLabel ? ` · ${selSummary.effortLabel}` : ''}
          </span>
        </div>

        {/* 主操作卡：多图拍照追加 / 多选相册 + 预览网格 + 附加提示词 + 一键解析 */}
        <div className="fl-card p-4 sm:p-5 space-y-4">
          <div className="grid grid-cols-2 gap-3">
            <label className="py-4 px-3 rounded-2xl bg-primary text-onPrimary text-xs sm:text-sm font-bold flex flex-col items-center justify-center gap-1.5 cursor-pointer fl-pressable">
              <Camera className="w-5 h-5" />
              <span>{uploadImgs.length > 0 ? '继续拍照追加' : '拍照上传'}</span>
              <input type="file" accept="image/*" capture="environment" className="hidden" onChange={handleImageSelect} />
            </label>
            <label className="py-4 px-3 rounded-2xl bg-secondaryContainer text-onSecondaryContainer text-xs sm:text-sm font-bold flex flex-col items-center justify-center gap-1.5 cursor-pointer fl-pressable">
              <ImagePlus className="w-5 h-5" />
              <span>相册多选图</span>
              <input type="file" accept="image/*" multiple className="hidden" onChange={handleImageSelect} />
            </label>
          </div>

          <div className="flex items-center justify-between gap-2 text-[11px] text-onSurfaceVariant px-0.5">
            <span>{imageLimits.label}</span>
            {uploadImgs.length > 0 && (
              <span className="tabular-nums font-medium text-onSurface">
                已添 {uploadImgs.length} 张 · 约 {totalApproxKb} KB
              </span>
            )}
          </div>

          {uploadImgs.length > 0 && (
            <div className="fl-block p-3 space-y-2.5">
              <div className="flex items-center justify-between">
                <span className="text-xs font-semibold">已选错题图片（点图可放大，点右上角移除）</span>
                <button
                  type="button"
                  onClick={() => {
                    setUploadImgs([]);
                    setPendingOcr(null);
                  }}
                  className="text-[11px] text-error font-medium"
                >
                  清空全部
                </button>
              </div>
              <div className="grid grid-cols-3 sm:grid-cols-4 gap-2">
                {uploadImgs.map((img, idx) => (
                  <div
                    key={img.id}
                    className="relative rounded-xl bg-white border border-outlineVariant/40 overflow-hidden aspect-square"
                  >
                    <ZoomableImage
                      src={img.dataUrl}
                      alt={`待分析错题第 ${idx + 1} 张`}
                      badgeText=""
                      wrapperClassName="w-full h-full block"
                      className="w-full h-full object-cover block"
                    />
                    <span className="absolute left-1.5 top-1.5 px-1.5 py-0.5 rounded-full bg-black/65 text-white text-[10px] font-bold pointer-events-none">
                      {idx + 1}
                    </span>
                    <button
                      type="button"
                      onClick={(e) => {
                        e.stopPropagation();
                        setUploadImgs((prev) => prev.filter((item) => item.id !== img.id));
                        setPendingOcr(null);
                      }}
                      className="absolute right-1.5 top-1.5 w-6 h-6 rounded-full bg-black/65 hover:bg-error text-white flex items-center justify-center"
                      title="移除此图"
                    >
                      <X className="w-3.5 h-3.5" />
                    </button>
                  </div>
                ))}
              </div>
            </div>
          )}

          {/* 附加提示词 */}
          <div className="fl-block p-3.5 space-y-2.5">
            <div className="flex items-center justify-between gap-2">
              <label className="text-xs font-semibold text-onSurface">附加提示词</label>
              <span className="text-[11px] text-onSurfaceVariant">可选 · 补充卡壳点或直接贴题</span>
            </div>
            <textarea
              rows={3}
              value={userNote}
              onChange={(e) => setUserNote(e.target.value)}
              placeholder="例如：已知函数 f(x)=... 或补充“重点看第二步绝对值讨论是否漏解”"
              className="w-full rounded-xl bg-surfaceContainerLowest px-3 py-2 text-xs border border-outlineVariant/50 focus:outline-none focus:border-primary"
            />
            <div className="text-[11px] text-onSurfaceVariant">
              支持多图连拍、纯文字贴题与连续入队批量录入
            </div>
          </div>

          {queueToast && (
            <div className="rounded-2xl bg-emerald-500/15 border border-emerald-500/40 px-3.5 py-2.5 text-xs font-semibold text-emerald-700 dark:text-emerald-300 flex items-center gap-2">
              <CheckCircle2 className="w-4 h-4 shrink-0" />
              <span>{queueToast}</span>
            </div>
          )}

          {/* 两步式核对模式第 1 步完成后的题干确认卡片 */}
          {pendingOcr ? (
            <div className="fl-block p-3.5 space-y-3 border border-primary/45">
              <div className="flex items-center justify-between gap-2">
                <span className="text-xs font-bold text-primary">
                  第 1 步完成 · 请对照原图核对题干符号
                </span>
                <span className="px-2 py-0.5 rounded-full bg-primaryContainer text-onPrimaryContainer text-[10.5px] font-semibold">
                  {pendingOcr.qType === 'fill_blank'
                    ? '填空题'
                    : pendingOcr.qType === 'single_choice'
                      ? '选择题'
                      : '解答题'}
                </span>
              </div>

              <div className="rounded-xl bg-surfaceContainerLowest p-3 border border-outlineVariant/40">
                <div className="text-[10.5px] text-onSurfaceVariant mb-1">公式实时预览</div>
                <MathContent text={pendingOcr.stemLatex} className="text-xs" />
              </div>

              {pendingOcr.ocrWarnings.length > 0 && (
                <div className="rounded-xl bg-amber-500/15 border border-amber-500/40 p-2.5 text-[11px] text-amber-300 space-y-1">
                  <div className="font-semibold">AI 标注疑似模糊处（请重点核对原图）：</div>
                  <ul className="list-disc pl-4 space-y-0.5">
                    {pendingOcr.ocrWarnings.map((w, idx) => (
                      <li key={idx}>{w}</li>
                    ))}
                  </ul>
                </div>
              )}

              {pendingOcr.handwritingSummary && (
                <div className="text-[11px] text-onSurfaceVariant">
                  手写识别：{pendingOcr.handwritingSummary}
                </div>
              )}

              <div>
                <label className="text-[11px] font-medium text-onSurfaceVariant block mb-1">
                  如需修正绝对值、上下标或负号，可直接在此微调（自动同步上方预览）：
                </label>
                <textarea
                  rows={4}
                  value={pendingOcr.stemLatex}
                  onChange={(e) =>
                    setPendingOcr((prev) =>
                      prev ? { ...prev, stemLatex: e.target.value } : null,
                    )
                  }
                  className="w-full rounded-xl bg-surfaceContainerLowest px-3 py-2 text-xs font-mono border border-outlineVariant/50 focus:outline-none focus:border-primary"
                />
              </div>

              <div className="flex flex-wrap items-center gap-2">
                <button
                  type="button"
                  disabled={Boolean(busyMsg) || !pendingOcr.stemLatex.trim()}
                  onClick={() => handleEnqueueCurrent(pendingOcr.stemLatex)}
                  className="flex-1 min-w-[180px] py-2.5 px-4 rounded-full bg-primary text-onPrimary text-xs sm:text-sm font-bold inline-flex items-center justify-center gap-1.5 disabled:opacity-50 fl-pressable"
                >
                  {busyMsg ? (
                    <Loader2 className="w-4 h-4 animate-spin" />
                  ) : (
                    <CheckCircle2 className="w-4 h-4" />
                  )}
                  <span>
                    {busyMsg
                      ? '正在识图...'
                      : isQueueHoldActive
                        ? '确认题干无误 · 暂存到待发送队列'
                        : '确认题干无误 · 加入解析队列'}
                  </span>
                </button>
                <button
                  type="button"
                  disabled={Boolean(busyMsg)}
                  onClick={() => void handleOcrStep()}
                  className="px-3.5 py-2.5 rounded-full bg-secondaryContainer text-onSecondaryContainer text-xs font-semibold disabled:opacity-50 fl-pressable"
                >
                  重新识图
                </button>
                <button
                  type="button"
                  disabled={Boolean(busyMsg)}
                  onClick={() => setPendingOcr(null)}
                  className="px-3 py-2.5 rounded-full bg-[rgb(var(--fl-card-bg))] text-onSurfaceVariant text-xs font-medium disabled:opacity-50"
                >
                  取消
                </button>
              </div>
            </div>
          ) : (
            <button
              type="button"
              disabled={Boolean(busyMsg)}
              onClick={() => {
                if (
                  confirmStemBeforeSolve &&
                  !isQueueHoldActive &&
                  uploadImgs.length > 0 &&
                  mistakeSelection.provider !== 'clipboard' &&
                  mistakeSelection.provider !== 'antigravity'
                ) {
                  void handleOcrStep();
                } else {
                  handleEnqueueCurrent();
                }
              }}
              className="w-full py-3 rounded-full bg-primary text-onPrimary text-sm font-bold inline-flex items-center justify-center gap-2 disabled:opacity-50 fl-pressable"
            >
              {busyMsg ? (
                <Loader2 className="w-4 h-4 animate-spin" />
              ) : (
                <ListPlus className="w-4 h-4" />
              )}
              <span>
                {busyMsg
                  ? '正在识图校对...'
                  : mistakeSelection.provider === 'clipboard'
                    ? '剪贴板桥接生成解析'
                    : confirmStemBeforeSolve &&
                        !isQueueHoldActive &&
                        uploadImgs.length > 0 &&
                        mistakeSelection.provider !== 'antigravity'
                      ? '第 1 步：识别并核对题干'
                      : isQueueHoldActive
                        ? '暂存到待发送队列'
                        : '生成上海规范解析 · 加入队列'}
              </span>
            </button>
          )}

          {/* 生成按钮正下方：折叠式「高级选项」二级菜单（解析模式 / 模型 / 思考强度 / 验算选项） */}
          <div className="fl-block overflow-hidden">
            <button
              type="button"
              onClick={() => setAdvancedOpen((v) => !v)}
              className="w-full px-3.5 py-2.5 flex items-center justify-between gap-2 text-xs font-semibold text-onSurface hover:bg-surface/40 transition"
            >
              <span className="inline-flex items-center gap-1.5 shrink-0">
                <SlidersHorizontal className="w-3.5 h-3.5 text-primary" />
                高级选项
              </span>
              <span className="inline-flex items-center gap-1.5 min-w-0 text-[11px] font-medium text-onSurfaceVariant">
                <span className="truncate">{selSummary.fullText}</span>
                <ChevronDown
                  className={`w-4 h-4 shrink-0 transition-transform duration-200 ${
                    advancedOpen ? 'rotate-180' : ''
                  }`}
                />
              </span>
            </button>

            <div
              className={`grid transition-[grid-template-rows,opacity] duration-250 ease-out ${
                advancedOpen ? 'grid-rows-[1fr] opacity-100' : 'grid-rows-[0fr] opacity-0'
              }`}
            >
              <div className="overflow-hidden">
                <div className="px-3.5 pb-3.5 pt-2.5 space-y-3.5 border-t border-outlineVariant/35">
                  {/* 1. 解析模式（提供方） */}
                  <div className="space-y-1.5">
                    <div className="text-[11px] font-semibold text-onSurfaceVariant">解析模式</div>
                    <div className="flex flex-wrap gap-1.5">
                      {providerCatalog.map((p) => {
                        const active = p.id === mistakeSelection.provider;
                        return (
                          <button
                            key={p.id}
                            type="button"
                            onClick={() => {
                              const preferredModelId =
                                p.id === 'api'
                                  ? aiSettings.model
                                  : p.id === 'deepseek'
                                    ? aiSettings.deepseekModel || 'deepseek-flash'
                                    : p.models[0]?.id || 'gemini-4-hydrogen';
                              const mEntry =
                                p.models.find((m) => m.id === preferredModelId) ?? p.models[0];
                              const prefEffort =
                                mEntry?.efforts.find((e) => e.id === 'high')?.id ??
                                mEntry?.efforts[0]?.id ??
                                'default';
                              updateMistakeSelection({
                                provider: p.id,
                                model: mEntry?.id || preferredModelId,
                                effort: prefEffort,
                              });
                            }}
                            className={`px-2.5 py-1.5 rounded-xl text-[11.5px] font-semibold transition border ${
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

                  {/* 2. 推理模型 */}
                  {activeProviderEntry && activeProviderEntry.id !== 'clipboard' && (
                    <div className="space-y-1.5">
                      <div className="text-[11px] font-semibold text-onSurfaceVariant">
                        选择模型（{activeProviderEntry.label}）
                      </div>
                      <div className="flex flex-wrap gap-1.5">
                        {activeProviderEntry.models.map((m) => {
                          const active = m.id === mistakeSelection.model;
                          return (
                            <button
                              key={m.id}
                              type="button"
                              onClick={() => {
                                const keepEffort = m.efforts.find(
                                  (e) => e.id === mistakeSelection.effort,
                                )?.id;
                                const fallbackEffort =
                                  m.efforts.find((e) => e.id === 'high')?.id ??
                                  m.efforts[0]?.id ??
                                  'default';
                                updateMistakeSelection({
                                  provider: mistakeSelection.provider,
                                  model: m.id,
                                  effort: keepEffort || fallbackEffort,
                                });
                              }}
                              className={`px-2.5 py-1.5 rounded-xl text-[11px] font-medium transition border text-left ${
                                active
                                  ? 'bg-primaryContainer text-onPrimaryContainer border-primary font-bold'
                                  : 'bg-surfaceContainerLowest text-onSurface border-outlineVariant/50 hover:border-primary/40'
                              }`}
                            >
                              <div>{m.label}</div>
                              {m.hint && (
                                <div className="text-[10px] opacity-75">{m.hint}</div>
                              )}
                            </button>
                          );
                        })}
                      </div>
                    </div>
                  )}

                  {/* 3. 思考强度 */}
                  {activeModelEntry && activeModelEntry.efforts.length > 1 && (
                    <div className="space-y-1.5">
                      <div className="text-[11px] font-semibold text-onSurfaceVariant">思考强度</div>
                      <div className="flex flex-wrap gap-1.5">
                        {activeModelEntry.efforts.map((ef) => {
                          const active = ef.id === mistakeSelection.effort;
                          return (
                            <button
                              key={ef.id}
                              type="button"
                              onClick={() =>
                                updateMistakeSelection({
                                  provider: mistakeSelection.provider,
                                  model: activeModelEntry.id,
                                  effort: ef.id,
                                })
                              }
                              className={`px-2.5 py-1.5 rounded-xl text-[11px] font-semibold transition border ${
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
                      {activeModelEntry.efforts.find((e) => e.id === mistakeSelection.effort)?.hint && (
                        <div className="text-[10.5px] text-onSurfaceVariant">
                          {activeModelEntry.efforts.find((e) => e.id === mistakeSelection.effort)?.hint}
                        </div>
                      )}
                    </div>
                  )}

                  {/* 4. 附加开关与说明 */}
                  <div className="space-y-2 pt-2 border-t border-outlineVariant/30">
                    {mistakeSelection.provider === 'api' && (
                      <label className="flex items-center justify-between gap-2 text-xs cursor-pointer">
                        <div>
                          <div className="font-semibold text-onSurface">开启云端 Python 代码验算</div>
                          <div className="text-[10.5px] text-onSurfaceVariant">
                            自动在云端沙盒核验方程与数值结果
                          </div>
                        </div>
                        <input
                          type="checkbox"
                          checked={Boolean(aiSettings.enableCodeExecution)}
                          onChange={(e) =>
                            onUpdateAiSettings?.({ enableCodeExecution: e.target.checked })
                          }
                          className="accent-primary w-4 h-4 rounded shrink-0"
                        />
                      </label>
                    )}

                    {(mistakeSelection.provider === 'api' ||
                      mistakeSelection.provider === 'deepseek') && (
                      <label className="flex items-center justify-between gap-2 text-xs cursor-pointer">
                        <div>
                          <div className="font-semibold text-onSurface">先核对题干再解析</div>
                          <div className="text-[10.5px] text-onSurfaceVariant">
                            {isQueueHoldActive
                              ? '当前已开启队列等待模式，录入时将直接暂存本地不提前联网识图'
                              : '先识图预览，微调绝对值/上下标后再加入队列'}
                          </div>
                        </div>
                        <input
                          type="checkbox"
                          checked={confirmStemBeforeSolve}
                          onChange={(e) => {
                            const checked = e.target.checked;
                            onUpdateAiSettings?.({ confirmStemBeforeSolve: checked });
                            if (!checked) setPendingOcr(null);
                          }}
                          className="accent-primary w-4 h-4 rounded shrink-0"
                        />
                      </label>
                    )}

                    {mistakeSelection.provider === 'antigravity' && (
                      <div className="rounded-xl bg-primaryContainer/35 px-3 py-2 text-[11px] text-onSurfaceVariant leading-relaxed">
                        Antigravity 模式经电脑端局域网消息队列顺序解析，完成后自动将规范解析与数据库同步到双端。
                      </div>
                    )}

                    {!isMobileApp && (
                      <label className="flex items-center justify-between gap-2 text-xs cursor-pointer">
                        <div>
                          <div className="font-semibold text-onSurface">同步收录至试卷题库</div>
                          <div className="text-[10.5px] text-onSurfaceVariant">
                            同时加入自主整理错题本试卷供后续组卷使用
                          </div>
                        </div>
                        <input
                          type="checkbox"
                          checked={syncToBank}
                          onChange={(e) => setSyncToBank(e.target.checked)}
                          className="accent-primary w-4 h-4 rounded shrink-0"
                        />
                      </label>
                    )}
                  </div>
                </div>
              </div>
            </div>
          </div>

          {busyMsg && (
            <div className="rounded-2xl bg-primaryContainer text-onPrimaryContainer p-3 text-xs flex items-center gap-2 border border-primary/50">
              <Loader2 className="w-4 h-4 animate-spin shrink-0" />
              <span>{busyMsg}</span>
            </div>
          )}

          {errorMsg && (
            <div className="rounded-2xl bg-errorContainer text-onErrorContainer p-3 text-xs space-y-2 border border-error/50">
              <div className="leading-relaxed break-words">{errorMsg}</div>
              <div className="flex flex-wrap gap-2">
                <button
                  type="button"
                  onClick={() => handleOpenClipboard(pendingOcr?.stemLatex)}
                  className="px-3 py-1.5 rounded-full bg-surface text-onSurface font-semibold"
                >
                  转入剪贴板桥接解析
                </button>
              </div>
            </div>
          )}
        </div>
      </PrismSubpageView>
    );
  };

  // Level 1：极其简洁的知识点分类首页
  const renderKnowledgePointIndex = () => {
    if (isMobileApp) {
      return (
        <PrismSubpageView viewKey="kp_list" direction={navDirection} className="space-y-3.5">
          {/* 顶部全圆角 M3 Search Bar + 48×48 筛选按钮（无冗余「+ 录错题」，由右下角 Extended FAB 承接） */}
          <div className="flex items-center gap-2">
            <div className="relative flex-1 min-w-0">
              <Search className="w-5 h-5 text-onSurfaceVariant absolute left-4 top-1/2 -translate-y-1/2 pointer-events-none" />
              <input
                value={searchText}
                onChange={(e) => setSearchText(e.target.value)}
                placeholder="搜考点或关键词..."
                className="w-full h-12 rounded-full bg-surfaceContainerHigh pl-11 pr-10 text-[14px] text-onSurface placeholder:text-onSurfaceVariant focus:outline-none focus:ring-2 focus:ring-primary/40"
              />
              {searchText && (
                <button
                  type="button"
                  aria-label="清除搜索"
                  onClick={() => setSearchText('')}
                  className="w-10 h-10 rounded-full text-onSurfaceVariant flex items-center justify-center absolute right-1 top-1/2 -translate-y-1/2"
                >
                  <X className="w-4 h-4" />
                </button>
              )}
            </div>

            <M3RippleBtn
              onClick={() => setFilterOpen(true)}
              aria-label="打开筛选面板"
              className={`relative w-12 h-12 rounded-full shrink-0 inline-flex items-center justify-center ${
                hasActiveFilter
                  ? 'bg-secondaryContainer text-onSecondaryContainer'
                  : 'bg-surfaceContainerHigh text-onSurfaceVariant'
              }`}
            >
              <SlidersHorizontal className="w-5 h-5" />
              {hasActiveFilter && (
                <span className="absolute top-2.5 right-2.5 w-2 h-2 rounded-full bg-primary" />
              )}
            </M3RippleBtn>
          </div>

          {/* 模块筛选横向纯 Tonal Chip 条 */}
          {moduleTabItems.length > 1 && (
            <div className="flex items-center gap-2 overflow-x-auto pb-0.5">
              {moduleTabItems.map((it) => {
                const active = it.id === moduleFilter;
                return (
                  <M3RippleBtn
                    key={it.id}
                    onClick={() => setModuleFilter(it.id)}
                    className={`shrink-0 min-h-[40px] px-4 rounded-full text-[13px] transition-colors ${
                      active
                        ? 'bg-secondaryContainer text-onSecondaryContainer font-semibold'
                        : 'bg-surfaceContainerHigh text-onSurfaceVariant font-medium'
                    }`}
                  >
                    <span>{it.label}</span>
                    {it.count !== undefined && (
                      <span className="text-[11px] opacity-80 tabular-nums">{it.count}</span>
                    )}
                  </M3RippleBtn>
                );
              })}
            </div>
          )}

          {hasActiveFilter && (
            <div className="flex items-center justify-between gap-2 px-4 min-h-[44px] rounded-full bg-secondaryContainer text-onSecondaryContainer text-[12px]">
              <span className="truncate font-medium">
                当前筛选：
                {statusFilter === 'due' ? '待复习' : statusFilter === 'mastered' ? '已掌握' : '全部'}
                {moduleFilter !== 'ALL'
                  ? ` · ${KNOWLEDGE_MODULES.find((m) => m.id === moduleFilter)?.shortName}`
                  : ''}
              </span>
              <button
                type="button"
                onClick={() => {
                  setStatusFilter('all');
                  setModuleFilter('ALL');
                  setNavHint('');
                }}
                className="min-h-[36px] px-2 font-bold text-primary shrink-0"
              >
                清除
              </button>
            </div>
          )}

          {navHint && (
            <div className="flex items-center justify-between gap-2 px-4 py-3 rounded-[16px] bg-primaryContainer text-onPrimaryContainer text-[12px]">
              <span className="leading-relaxed">{navHint}</span>
              <button
                type="button"
                onClick={() => setNavHint('')}
                aria-label="关闭提示"
                className="w-10 h-10 rounded-full flex items-center justify-center shrink-0"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
          )}

          {mistakes.length === 0 ? (
            <div className="m3-card p-7 text-center space-y-4">
              <div className="text-[14px] text-onSurfaceVariant leading-relaxed">
                还没有录入错题。点击右下角「录错题」拍照分析，或在设置中导入样例题库。
              </div>
              <M3RippleBtn
                onClick={openComposer}
                className="min-h-[48px] px-6 rounded-full bg-primary text-onPrimary text-[14px] font-semibold"
              >
                <Plus className="w-4 h-4" />
                录入第一道错题
              </M3RippleBtn>
            </div>
          ) : sections.length === 0 ? (
            <div className="m3-card p-6 text-center text-[13px] text-onSurfaceVariant">
              当前筛选条件下暂无匹配错题，可点筛选按钮调整或清除关键词。
            </div>
          ) : (
            <div className="space-y-4">
              {sections.map((sec) => (
                <M3SegmentedList
                  key={sec.moduleId}
                  title={`${sec.moduleId} ${sec.moduleName}`}
                  trailing={
                    <span className="text-[11px] text-onSurfaceVariant tabular-nums">
                      {sec.totalMistakes} 题{sec.dueMistakes > 0 ? ` · ${sec.dueMistakes} 待复习` : ''}
                    </span>
                  }
                >
                  {sec.groups.map((grp) => {
                    const badgeCls =
                      grp.dueCount > 0
                        ? 'fl-badge-amber'
                        : grp.masteryPct < 50
                          ? 'fl-badge-rose'
                          : 'fl-badge-sage';
                    const barCls =
                      grp.masteryPct < 50
                        ? 'bg-[rgb(var(--sem-rose-fg))]'
                        : grp.dueCount > 0
                          ? 'bg-[rgb(var(--sem-amber-fg))]'
                          : 'bg-[rgb(var(--sem-sage-fg))]';
                    return (
                      <M3SegmentedListItem
                        key={grp.kpId}
                        onClick={() => openKpSubmenu(grp.kpId)}
                        showChevron
                        leading={
                          <span className="px-2.5 py-1 rounded-[10px] bg-surfaceContainerHigh text-[11px] font-mono font-bold text-primary shrink-0">
                            {grp.kpId}
                          </span>
                        }
                        title={grp.kpName}
                        subtitle={
                          <div className="space-y-1.5 mt-1">
                            <div className="h-1.5 w-full rounded-full bg-surfaceContainerHighest overflow-hidden">
                              <div
                                className={`h-full rounded-full ${barCls}`}
                                style={{ width: `${grp.masteryPct}%` }}
                              />
                            </div>
                            <span className="text-[11px] text-onSurfaceVariant tabular-nums block">
                              掌握度 {grp.masteryPct}%
                              {grp.dueCount > 0
                                ? ` · ${grp.dueCount} 道待复习`
                                : grp.masteredCount === grp.totalCount
                                  ? ' · 已全部巩固'
                                  : ''}
                            </span>
                          </div>
                        }
                        trailing={
                          <span
                            className={`px-2.5 py-0.5 rounded-full text-[11px] font-semibold tabular-nums shrink-0 ${badgeCls}`}
                          >
                            {grp.totalCount} 题
                          </span>
                        }
                      />
                    );
                  })}
                </M3SegmentedList>
              ))}
            </div>
          )}
        </PrismSubpageView>
      );
    }

    return (
    <PrismSubpageView viewKey="kp_list" direction={navDirection} className="space-y-3">
      {/* 精简顶部栏：搜索 + 筛选折叠 + 录错题 */}
      <div className="flex items-center gap-2">
        <div className="relative flex-1 min-w-0">
          <Search className="w-4 h-4 text-onSurfaceVariant absolute left-3.5 top-1/2 -translate-y-1/2" />
          <input
            value={searchText}
            onChange={(e) => setSearchText(e.target.value)}
            placeholder="搜考点或关键词..."
            className="w-full rounded-full bg-[rgb(var(--fl-card-bg))] border border-outlineVariant/40 pl-9 pr-3.5 py-2 text-xs focus:outline-none focus:border-primary"
          />
        </div>

        <button
          type="button"
          onClick={() => setFilterOpen((v) => !v)}
          className={`relative px-3 py-2 rounded-full border text-xs font-semibold inline-flex items-center gap-1 shrink-0 fl-pressable ${
            filterOpen || hasActiveFilter
              ? 'bg-primaryContainer text-onPrimaryContainer border-primary/50'
              : 'bg-[rgb(var(--fl-card-bg))] text-onSurfaceVariant border-outlineVariant/40'
          }`}
        >
          <SlidersHorizontal className="w-3.5 h-3.5" />
          <span>筛选</span>
          {hasActiveFilter && <span className="w-1.5 h-1.5 rounded-full bg-primary" />}
        </button>

        <button
          type="button"
          onClick={openComposer}
          className="px-3.5 py-2 rounded-full bg-primary text-onPrimary text-xs font-bold inline-flex items-center gap-1 shrink-0 fl-pressable shadow-sm"
        >
          <Plus className="w-3.5 h-3.5" />
          <span>录错题</span>
        </button>
      </div>

      {/* 高级筛选平滑折叠面板（消除硬切） */}
      <div
        className={`grid transition-[grid-template-rows,opacity] duration-240 ease-[cubic-bezier(0.22,1,0.36,1)] ${
          filterOpen ? 'grid-rows-[1fr] opacity-100' : 'grid-rows-[0fr] opacity-0 pointer-events-none'
        }`}
      >
        <div className="overflow-hidden">
          <div className="fl-card p-3.5 space-y-3 mb-0.5">
            <div className="flex items-center justify-between">
              <span className="text-xs font-bold text-onSurface">筛选条件</span>
              {hasActiveFilter && (
                <button
                  type="button"
                  onClick={() => {
                    setStatusFilter('all');
                    setModuleFilter('ALL');
                  }}
                  className="text-[11px] text-primary font-semibold"
                >
                  重置全部
                </button>
              )}
            </div>
            <PrismSegmentedControl<MistakeStatusFilter>
              compact
              value={statusFilter}
              onChange={setStatusFilter}
              segments={[
                { value: 'all', label: '全部' },
                { value: 'due', label: '待复习' },
                { value: 'mastered', label: '已掌握' },
              ]}
            />
            {moduleTabItems.length > 1 && (
              <PrismGroupTabs
                items={moduleTabItems}
                activeId={moduleFilter}
                onSelect={setModuleFilter}
              />
            )}
          </div>
        </div>
      </div>

      {/* 折叠时若存在生效筛选，显示精简提示条 */}
      {!filterOpen && hasActiveFilter && (
        <div className="flex items-center justify-between px-3 py-1.5 rounded-full bg-primaryContainer/50 text-xs">
          <span className="text-onPrimaryContainer truncate">
            当前筛选：
            {statusFilter === 'due' ? '待复习' : statusFilter === 'mastered' ? '已掌握' : '全部状态'}
            {moduleFilter !== 'ALL' ? ` · ${KNOWLEDGE_MODULES.find((m) => m.id === moduleFilter)?.shortName}` : ''}
          </span>
          <button
            type="button"
            onClick={() => {
              setStatusFilter('all');
              setModuleFilter('ALL');
              setNavHint('');
            }}
            className="text-primary font-semibold shrink-0 ml-2"
          >
            清除
          </button>
        </div>
      )}

      {navHint && (
        <div className="flex items-center justify-between gap-2 px-3.5 py-2 rounded-2xl bg-primaryContainer/45 text-xs text-onSurface border border-primary/30">
          <span className="leading-relaxed">{navHint}</span>
          <button
            type="button"
            onClick={() => setNavHint('')}
            className="p-1 rounded-lg hover:bg-surface/40 shrink-0"
            title="关闭提示"
          >
            <X className="w-3.5 h-3.5" />
          </button>
        </div>
      )}

      {/* 按 14 大模块分组展示二级知识点入口行 */}
      {mistakes.length === 0 ? (
        <div className="fl-card p-8 text-center space-y-3">
          <div className="text-sm text-onSurfaceVariant">
            还没有录入错题。点击右上角「+ 录错题」拍照分析，或在设置中导入样例题库。
          </div>
        </div>
      ) : sections.length === 0 ? (
        <div className="fl-card p-6 text-center text-xs text-onSurfaceVariant">
          当前筛选条件下暂无匹配错题，可点「筛选」调整或清除关键词。
        </div>
      ) : (
        <div className="space-y-3.5">
          {sections.map((sec) => (
            <PrismGroupedSection
              key={sec.moduleId}
              title={`${sec.moduleId} ${sec.moduleName}`}
              trailing={
                <span className="text-[11px] text-onSurfaceVariant tabular-nums">
                  {sec.totalMistakes} 题{sec.dueMistakes > 0 ? ` · ${sec.dueMistakes} 待复习` : ''}
                </span>
              }
            >
              {sec.groups.map((grp) => {
                const statusDot =
                  grp.dueCount > 0
                    ? 'bg-amber-400'
                    : grp.masteryPct < 50
                      ? 'bg-error'
                      : 'bg-emerald-400';
                return (
                  <PrismListRow
                    key={grp.kpId}
                    onClick={() => openKpSubmenu(grp.kpId)}
                    chevron
                    leading={
                      <div className="flex items-center gap-2">
                        <span className={`w-2 h-2 rounded-full ${statusDot}`} />
                        <span className="px-2 py-1 rounded-[10px] bg-[rgb(var(--fl-block-bg))] text-[11px] font-mono font-bold text-primary">
                          {grp.kpId}
                        </span>
                      </div>
                    }
                    title={grp.kpName}
                    subtitle={
                      <span className="tabular-nums">
                        掌握度 {grp.masteryPct}%
                        {grp.dueCount > 0
                          ? ` · ${grp.dueCount} 道待复习`
                          : grp.masteredCount === grp.totalCount
                            ? ' · 已全部巩固'
                            : ''}
                      </span>
                    }
                    trailing={
                      <span className="px-2.5 py-0.5 rounded-full bg-[rgb(var(--fl-block-bg))] text-[11px] font-bold tabular-nums text-onSurface">
                        {grp.totalCount} 题
                      </span>
                    }
                  />
                );
              })}
            </PrismGroupedSection>
          ))}
        </div>
      )}
    </PrismSubpageView>
    );
  };

  // Level 2B：知识点次级菜单（展示该知识点下的紧凑型错题入口标签）
  const renderKpSubmenu = () => {
    if (!activeKpGroup) {
      return renderKnowledgePointIndex();
    }
    if (isMobileApp) {
      return (
        <PrismSubpageView
          viewKey={`kp_detail_${activeKpGroup.kpId}`}
          direction={navDirection}
          className="space-y-3.5"
        >
          <div className="m3-card p-2.5 flex items-center justify-between gap-2">
            <M3RippleBtn
              onClick={backToKpList}
              className="min-h-[48px] px-4 rounded-full bg-surfaceContainerHigh text-[13px] font-semibold text-onSurface shrink-0"
            >
              <ArrowLeft className="w-4 h-4" />
              <span>返回</span>
            </M3RippleBtn>
            <div className="min-w-0 text-right flex-1 pr-1">
              <div className="text-[14px] font-bold text-onSurface truncate">
                {activeKpGroup.kpId} {activeKpGroup.kpName}
              </div>
              <div className="text-[11px] text-onSurfaceVariant tabular-nums">
                掌握度 {activeKpGroup.masteryPct}% · 共 {activeKpGroup.totalCount} 题
              </div>
            </div>
            {isSplitLayout && (
              <M3RippleBtn
                onClick={() => setSplitListCollapsed(true)}
                aria-label="折叠错题选择栏"
                className="w-12 h-12 rounded-full bg-surfaceContainerHigh text-onSurfaceVariant shrink-0 inline-flex items-center justify-center"
              >
                <PanelLeftClose className="w-5 h-5" />
              </M3RippleBtn>
            )}
          </div>

          {navHint && (
            <div className="flex items-center justify-between gap-2 px-4 py-3 rounded-[16px] bg-primaryContainer text-onPrimaryContainer text-[12px]">
              <span className="leading-relaxed">{navHint}</span>
              <button
                type="button"
                onClick={() => setNavHint('')}
                aria-label="关闭提示"
                className="w-10 h-10 rounded-full flex items-center justify-center shrink-0"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
          )}

          <M3SegmentedList title={`错题列表 · ${activeKpGroup.primaryMistakes.length} 题`}>
            {activeKpGroup.primaryMistakes.map((m) => renderCompactMistakeRow(m, false))}
          </M3SegmentedList>

          {activeKpGroup.relatedMistakes.length > 0 && (
            <M3SegmentedList title={`关联综合题 · ${activeKpGroup.relatedMistakes.length} 题`}>
              {activeKpGroup.relatedMistakes.map((m) => renderCompactMistakeRow(m, true))}
            </M3SegmentedList>
          )}
        </PrismSubpageView>
      );
    }
    return (
      <PrismSubpageView
        viewKey={`kp_detail_${activeKpGroup.kpId}`}
        direction={navDirection}
        className="space-y-3"
      >
        <div className="fl-card p-3 flex items-center justify-between gap-2">
          <button
            type="button"
            onClick={backToKpList}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-full bg-[rgb(var(--fl-block-bg))] text-xs font-semibold text-onSurface fl-pressable shrink-0"
          >
            <ArrowLeft className="w-3.5 h-3.5" />
            知识点分类
          </button>
          <div className="min-w-0 text-right flex-1">
            <div className="text-xs font-bold truncate">
              {activeKpGroup.kpId} {activeKpGroup.kpName}
            </div>
            <div className="text-[10.5px] text-onSurfaceVariant tabular-nums">
              掌握度 {activeKpGroup.masteryPct}% · 共 {activeKpGroup.totalCount} 道错题
            </div>
          </div>
          {isSplitLayout && (
            <button
              type="button"
              onClick={() => setSplitListCollapsed(true)}
              className="p-1.5 rounded-full bg-[rgb(var(--fl-block-bg))] hover:bg-primaryContainer text-onSurfaceVariant hover:text-onPrimaryContainer shrink-0 fl-pressable"
              title="折叠此错题选择栏"
            >
              <PanelLeftClose className="w-4 h-4" />
            </button>
          )}
        </div>

        {navHint && (
          <div className="flex items-center justify-between gap-2 px-3.5 py-2 rounded-2xl bg-primaryContainer/45 text-xs text-onSurface border border-primary/30">
            <span className="leading-relaxed">{navHint}</span>
            <button
              type="button"
              onClick={() => setNavHint('')}
              className="p-1 rounded-lg hover:bg-surface/40 shrink-0"
              title="关闭提示"
            >
              <X className="w-3.5 h-3.5" />
            </button>
          </div>
        )}

        <PrismGroupedSection title={`错题列表 · ${activeKpGroup.primaryMistakes.length} 题`}>
          {activeKpGroup.primaryMistakes.map((m) => renderCompactMistakeRow(m, false))}
        </PrismGroupedSection>

        {activeKpGroup.relatedMistakes.length > 0 && (
          <PrismGroupedSection
            title={`关联综合题 · ${activeKpGroup.relatedMistakes.length} 题`}
          >
            {activeKpGroup.relatedMistakes.map((m) => renderCompactMistakeRow(m, true))}
          </PrismGroupedSection>
        )}
      </PrismSubpageView>
    );
  };

  return (
    <div className="space-y-3.5">
      {isSplitLayout ? (
        <div className="flex items-start min-w-0">
          <div
            aria-hidden={splitListCollapsed}
            className={`shrink-0 max-h-[78vh] overflow-y-auto overflow-x-hidden transition-[width,opacity,margin] duration-280 ease-[cubic-bezier(0.22,1,0.36,1)] ${
              splitListCollapsed
                ? 'w-0 opacity-0 mr-0 pointer-events-none'
                : 'w-[38%] min-w-[300px] max-w-[420px] opacity-100 mr-4 pr-1'
            }`}
          >
            <div className="min-w-[290px]">
              {viewLevel === 'composer'
                ? renderComposerSubpage()
                : viewLevel === 'kp_detail' && activeKpGroup
                  ? renderKpSubmenu()
                  : renderKnowledgePointIndex()}
            </div>
          </div>

          <div className="flex-1 min-w-0 max-h-[78vh] overflow-y-auto pr-1">
            {activeMistake ? (
              <PrismSubpageView viewKey={`detail_${activeMistake.id}`} direction="push">
                {renderMistakeDetailCard(activeMistake, false)}
              </PrismSubpageView>
            ) : (
              <div className="fl-card p-8 text-center space-y-3 text-xs text-onSurfaceVariant">
                <div>点击左侧知识点查看错题解析，或点「+ 录错题」新增错题。</div>
                {splitListCollapsed && (
                  <button
                    type="button"
                    onClick={() => setSplitListCollapsed(false)}
                    className="px-3.5 py-1.5 rounded-full bg-primaryContainer text-onPrimaryContainer font-semibold inline-flex items-center gap-1.5 fl-pressable"
                  >
                    <PanelLeftOpen className="w-3.5 h-3.5" />
                    展开错题列表
                  </button>
                )}
              </div>
            )}
          </div>
        </div>
      ) : (
        <div>
          {viewLevel === 'kp_list' && renderKnowledgePointIndex()}
          {viewLevel === 'composer' && renderComposerSubpage()}
          {viewLevel === 'kp_detail' && renderKpSubmenu()}
          {viewLevel === 'mistake_detail' && activeMistake && (
            <PrismSubpageView
              viewKey={`mobile_detail_${activeMistake.id}`}
              direction={navDirection}
            >
              {renderMistakeDetailCard(activeMistake, true)}
            </PrismSubpageView>
          )}
        </div>
      )}

      {/* 手机端筛选面板（M3ModalBottomSheet） */}
      {isMobileApp && (
        <M3ModalBottomSheet
          open={filterOpen}
          onClose={() => setFilterOpen(false)}
          title="筛选错题"
          disableBackHandler
        >
          <div className="space-y-5">
            <div className="space-y-2">
              <div className="text-[13px] font-semibold text-onSurfaceVariant px-1">掌握状态</div>
              <M3ConnectedButtonGroup<MistakeStatusFilter>
                tone="primary"
                value={statusFilter}
                onChange={setStatusFilter}
                options={[
                  { value: 'all', label: '全部' },
                  { value: 'due', label: '待复习' },
                  { value: 'mastered', label: '已掌握' },
                ]}
              />
            </div>

            {moduleTabItems.length > 1 && (
              <div className="space-y-2">
                <div className="text-[13px] font-semibold text-onSurfaceVariant px-1">所属模块</div>
                <div className="flex flex-wrap gap-2">
                  {moduleTabItems.map((it) => {
                    const active = it.id === moduleFilter;
                    return (
                      <M3RippleBtn
                        key={it.id}
                        onClick={() => setModuleFilter(it.id)}
                        className={`min-h-[44px] px-4 rounded-full text-[13px] ${
                          active
                            ? 'bg-secondaryContainer text-onSecondaryContainer font-semibold'
                            : 'bg-surfaceContainerHigh text-onSurfaceVariant font-medium'
                        }`}
                      >
                        <span>{it.label}</span>
                        {it.count !== undefined && (
                          <span className="text-[11px] opacity-80 tabular-nums">{it.count}</span>
                        )}
                      </M3RippleBtn>
                    );
                  })}
                </div>
              </div>
            )}

            <div className="flex items-center gap-2.5 pt-1">
              <M3RippleBtn
                onClick={() => {
                  setStatusFilter('all');
                  setModuleFilter('ALL');
                }}
                className="flex-1 min-h-[48px] rounded-full bg-surfaceContainerHigh text-onSurface text-[14px] font-semibold"
              >
                重置全部
              </M3RippleBtn>
              <M3RippleBtn
                onClick={() => setFilterOpen(false)}
                className="flex-1 min-h-[48px] rounded-full bg-primary text-onPrimary text-[14px] font-semibold"
              >
                完成
              </M3RippleBtn>
            </div>
          </div>
        </M3ModalBottomSheet>
      )}

      {/* 错题编辑与配图/矢量渲染弹窗 */}
      {isMobileApp ? (
        <M3ModalBottomSheet
          open={Boolean(editingMistake)}
          onClose={() => setEditingMistake(null)}
          title="编辑错题与图解"
          maxWidthClass="sm:max-w-2xl"
          disableBackHandler
        >
          {editingMistake && (
            <div className="space-y-4 pb-2">
              <div className="grid grid-cols-1 gap-3">
                <div className="space-y-1.5">
                  <label className="text-[12px] font-semibold text-onSurfaceVariant px-1">
                    考察知识点
                  </label>
                  <FlSelect
                    searchable
                    value={editingMistake.primaryKpId}
                    onChange={(val) => setEditingMistake({ ...editingMistake, primaryKpId: val })}
                    options={KNOWLEDGE_POINTS.map((kp) => ({
                      value: kp.id,
                      label: `${kp.id} ${kp.name}`,
                    }))}
                  />
                </div>
                <div className="space-y-1.5">
                  <label className="text-[12px] font-semibold text-onSurfaceVariant px-1">
                    错因归类
                  </label>
                  <FlSelect
                    value={editingMistake.errorCause}
                    onChange={(val) =>
                      setEditingMistake({
                        ...editingMistake,
                        errorCause: val as ErrorCauseType,
                      })
                    }
                    options={(Object.keys(ERROR_CAUSES) as ErrorCauseType[]).map((c) => ({
                      value: c,
                      label: ERROR_CAUSES[c].label,
                    }))}
                  />
                </div>
              </div>

              <div className="space-y-1.5">
                <label className="text-[12px] font-semibold text-onSurfaceVariant px-1">
                  题干内容
                </label>
                <textarea
                  rows={3}
                  value={editingMistake.stemLatex}
                  onChange={(e) =>
                    setEditingMistake({ ...editingMistake, stemLatex: e.target.value })
                  }
                  className="m3-selectable w-full rounded-[16px] bg-surfaceContainerHigh px-3.5 py-3 text-[13px] font-mono text-onSurface focus:outline-none focus:ring-2 focus:ring-primary/40"
                />
              </div>

              <div className="space-y-1.5">
                <label className="text-[12px] font-semibold text-primary block px-1">
                  配图与矢量图解编辑
                </label>
                <FigureDiagramEditor
                  stemLatex={editingMistake.stemLatex}
                  aiSettings={aiSettings}
                  figures={editingFigures}
                  diagram={editingMistake.diagram}
                  onChangeFigures={(next) => {
                    const urls = next.map((f) => f.dataUrl).filter(Boolean) as string[];
                    setEditingMistake({
                      ...editingMistake,
                      rawImageDataUrl: urls[0],
                      rawImageDataUrls: urls.length > 0 ? urls : undefined,
                    });
                  }}
                  onChangeDiagram={(next) => setEditingMistake({ ...editingMistake, diagram: next })}
                />
              </div>

              <div className="space-y-1.5">
                <label className="text-[12px] font-semibold text-onSurfaceVariant px-1">
                  规范解析
                </label>
                <textarea
                  rows={4}
                  value={editingMistake.shanghaiSolutionMd}
                  onChange={(e) =>
                    setEditingMistake({
                      ...editingMistake,
                      shanghaiSolutionMd: e.target.value,
                    })
                  }
                  className="m3-selectable w-full rounded-[16px] bg-surfaceContainerHigh px-3.5 py-3 text-[13px] font-mono text-onSurface focus:outline-none focus:ring-2 focus:ring-primary/40"
                />
              </div>

              <div className="flex items-center gap-2.5 pt-2">
                <M3RippleBtn
                  onClick={() => setEditingMistake(null)}
                  className="flex-1 min-h-[48px] rounded-full bg-surfaceContainerHigh text-onSurface text-[14px] font-semibold"
                >
                  取消
                </M3RippleBtn>
                <M3RippleBtn
                  onClick={async () => {
                    if (!editingMistake) return;
                    await onUpdateMistake(editingMistake);
                    setEditingMistake(null);
                  }}
                  className="flex-1 min-h-[48px] rounded-full bg-primary text-onPrimary text-[14px] font-semibold"
                >
                  <Save className="w-4 h-4" /> 保存错题
                </M3RippleBtn>
              </div>
            </div>
          )}
        </M3ModalBottomSheet>
      ) : (
        editModalMounted &&
        (editingMistake ?? cachedEditingMistake) &&
        typeof document !== 'undefined' &&
        (() => {
          const curEdit = editingMistake ?? cachedEditingMistake!;
          return createPortal(
            <div
              onClick={() => setEditingMistake(null)}
              className={`fixed inset-0 z-[100] flex items-end sm:items-center justify-center p-0 sm:p-5 transition-colors duration-240 ease-out ${
                editModalVisible ? 'bg-black/60' : 'bg-black/0 pointer-events-none'
              }`}
            >
              <div
                onClick={(e) => e.stopPropagation()}
                className={`w-full sm:max-w-4xl rounded-t-[28px] sm:rounded-[28px] bg-[rgb(var(--fl-card-bg))] border border-outlineVariant/60 p-5 safe-pb space-y-4 max-h-[92vh] overflow-y-auto shadow-2xl transform-gpu transition-[transform,opacity] duration-280 ease-[cubic-bezier(0.22,1,0.36,1)] ${
                  editModalVisible
                    ? 'translate-y-0 sm:scale-100 opacity-100'
                    : 'translate-y-full sm:translate-y-4 sm:scale-95 opacity-0'
                }`}
              >
                <div className="sm:hidden w-10 h-1 rounded-full bg-outlineVariant/70 mx-auto -mt-1 mb-1" />
                <h3 className="text-base font-bold">编辑错题与图解</h3>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <div>
                    <label className="text-xs text-onSurfaceVariant">考察知识点</label>
                    <div className="mt-1">
                      <FlSelect
                        searchable
                        value={curEdit.primaryKpId}
                        onChange={(val) => setEditingMistake({ ...curEdit, primaryKpId: val })}
                        options={KNOWLEDGE_POINTS.map((kp) => ({
                          value: kp.id,
                          label: `${kp.id} ${kp.name}`,
                        }))}
                      />
                    </div>
                  </div>
                  <div>
                    <label className="text-xs text-onSurfaceVariant">错因归类</label>
                    <div className="mt-1">
                      <FlSelect
                        value={curEdit.errorCause}
                        onChange={(val) =>
                          setEditingMistake({ ...curEdit, errorCause: val as ErrorCauseType })
                        }
                        options={(Object.keys(ERROR_CAUSES) as ErrorCauseType[]).map((c) => ({
                          value: c,
                          label: ERROR_CAUSES[c].label,
                        }))}
                      />
                    </div>
                  </div>
                </div>

                <div>
                  <label className="text-xs text-onSurfaceVariant">题干内容</label>
                  <textarea
                    rows={3}
                    value={curEdit.stemLatex}
                    onChange={(e) => setEditingMistake({ ...curEdit, stemLatex: e.target.value })}
                    className="mt-1 w-full rounded-2xl bg-surfaceContainerLowest p-3 text-xs font-mono border border-outlineVariant/60"
                  />
                </div>

                <div>
                  <label className="text-xs font-medium text-primary block mb-1.5">
                    配图与矢量图解编辑
                  </label>
                  <FigureDiagramEditor
                    stemLatex={curEdit.stemLatex}
                    aiSettings={aiSettings}
                    figures={editingFigures}
                    diagram={curEdit.diagram}
                    onChangeFigures={(next) => {
                      const urls = next.map((f) => f.dataUrl).filter(Boolean) as string[];
                      setEditingMistake({
                        ...curEdit,
                        rawImageDataUrl: urls[0],
                        rawImageDataUrls: urls.length > 0 ? urls : undefined,
                      });
                    }}
                    onChangeDiagram={(next) => setEditingMistake({ ...curEdit, diagram: next })}
                  />
                </div>

                <div>
                  <label className="text-xs text-onSurfaceVariant">规范解析</label>
                  <textarea
                    rows={4}
                    value={curEdit.shanghaiSolutionMd}
                    onChange={(e) =>
                      setEditingMistake({ ...curEdit, shanghaiSolutionMd: e.target.value })
                    }
                    className="mt-1 w-full rounded-2xl bg-surfaceContainerLowest p-3 text-xs font-mono border border-outlineVariant/60"
                  />
                </div>

                <div className="flex justify-end gap-2">
                  <button
                    type="button"
                    onClick={() => setEditingMistake(null)}
                    className="px-4 py-2 rounded-full bg-[rgb(var(--fl-block-bg))] text-sm fl-pressable"
                  >
                    取消
                  </button>
                  <button
                    type="button"
                    onClick={async () => {
                      if (!editingMistake) return;
                      await onUpdateMistake(editingMistake);
                      setEditingMistake(null);
                    }}
                    className="px-5 py-2 rounded-full bg-primary text-onPrimary text-sm font-semibold inline-flex items-center gap-1.5 fl-pressable"
                  >
                    <Save className="w-4 h-4" /> 保存错题
                  </button>
                </div>
              </div>
            </div>,
            document.body,
          );
        })()
      )}

      {isMobileApp ? (
        <M3ModalBottomSheet
          open={Boolean(pendingDeleteMistake)}
          onClose={() => {
            if (!deletingMistakeBusy) setPendingDeleteMistake(null);
          }}
          title="确认删除错题"
          dismissDisabled={deletingMistakeBusy}
          zIndexClass="z-[130]"
          disableBackHandler
        >
          {pendingDeleteMistake && (
            <div className="space-y-4">
              <div className="flex items-start gap-3">
                <div className="w-11 h-11 rounded-[16px] bg-errorContainer text-onErrorContainer flex items-center justify-center shrink-0">
                  <Trash2 className="w-5 h-5" />
                </div>
                <p className="text-[13px] text-onSurfaceVariant leading-relaxed">
                  删除后本机将无法恢复；若已配对电脑端局域网桥接，下次连接自动同步时另一端也会同步移除该错题。
                </p>
              </div>

              <div className="m3-block px-4 py-3 space-y-1">
                <div className="text-[12px] font-semibold text-primary truncate">
                  {pendingDeleteMistake.primaryKpId} ·{' '}
                  {KP_MAP[pendingDeleteMistake.primaryKpId]?.name || pendingDeleteMistake.title}
                </div>
                <div className="text-[13px] text-onSurfaceVariant line-clamp-2 break-words">
                  {extractStemPreview(pendingDeleteMistake.stemLatex, 100) ||
                    pendingDeleteMistake.title}
                </div>
              </div>

              <div className="flex items-center gap-2.5 pt-1">
                <M3RippleBtn
                  disabled={deletingMistakeBusy}
                  onClick={() => setPendingDeleteMistake(null)}
                  className="flex-1 min-h-[48px] rounded-full bg-surfaceContainerHigh text-onSurface text-[14px] font-semibold disabled:opacity-50"
                >
                  取消
                </M3RippleBtn>
                <M3RippleBtn
                  disabled={deletingMistakeBusy}
                  onClick={async () => {
                    const targetId = pendingDeleteMistake.id;
                    setDeletingMistakeBusy(true);
                    try {
                      await onDeleteMistake(targetId);
                      setPendingDeleteMistake(null);
                      if (!isSplitLayout) {
                        backToKpSubmenu();
                      }
                    } finally {
                      setDeletingMistakeBusy(false);
                    }
                  }}
                  className="flex-1 min-h-[48px] rounded-full bg-error text-onError text-[14px] font-semibold disabled:opacity-50"
                >
                  {deletingMistakeBusy ? (
                    <Loader2 className="w-4 h-4 animate-spin" />
                  ) : (
                    <Trash2 className="w-4 h-4" />
                  )}
                  确认删除
                </M3RippleBtn>
              </div>
            </div>
          )}
        </M3ModalBottomSheet>
      ) : (
        deleteModalMounted &&
        (pendingDeleteMistake ?? cachedDeleteMistake) &&
        typeof document !== 'undefined' &&
        (() => {
          const curDel = pendingDeleteMistake ?? cachedDeleteMistake!;
          return createPortal(
            <div
              className={`fixed inset-0 z-[130] flex items-center justify-center p-4 transition-colors duration-220 ease-out ${
                deleteModalVisible ? 'bg-black/60' : 'bg-black/0 pointer-events-none'
              }`}
              onClick={() => {
                if (!deletingMistakeBusy) setPendingDeleteMistake(null);
              }}
            >
              <div
                className={`w-full max-w-md rounded-3xl bg-surfaceContainerHigh border border-outlineVariant/50 shadow-2xl p-5 space-y-4 transform-gpu transition-[transform,opacity] duration-240 ease-[cubic-bezier(0.22,1,0.36,1)] ${
                  deleteModalVisible ? 'scale-100 opacity-100 translate-y-0' : 'scale-95 opacity-0 translate-y-3'
                }`}
                onClick={(e) => e.stopPropagation()}
              >
                <div className="flex items-start gap-3">
                  <div className="w-10 h-10 rounded-2xl bg-errorContainer text-onErrorContainer flex items-center justify-center shrink-0">
                    <Trash2 className="w-5 h-5" />
                  </div>
                  <div className="min-w-0 flex-1">
                    <h3 className="text-base font-bold text-onSurface">确认删除这道错题？</h3>
                    <p className="text-xs text-onSurfaceVariant mt-1 leading-relaxed">
                      删除后本机将无法恢复；若已配对电脑端局域网桥接，下次连接自动同步时另一端也会同步移除该错题。
                    </p>
                  </div>
                </div>

                <div className="rounded-2xl bg-[rgb(var(--fl-block-bg))] px-3.5 py-2.5 space-y-1">
                  <div className="text-[11px] font-semibold text-primary truncate">
                    {curDel.primaryKpId} ·{' '}
                    {KP_MAP[curDel.primaryKpId]?.name || curDel.title}
                  </div>
                  <div className="text-xs text-onSurfaceVariant line-clamp-2 break-words">
                    {extractStemPreview(curDel.stemLatex, 100) || curDel.title}
                  </div>
                </div>

                <div className="flex items-center justify-end gap-2 pt-1">
                  <button
                    type="button"
                    disabled={deletingMistakeBusy}
                    onClick={() => setPendingDeleteMistake(null)}
                    className="px-4 py-2 rounded-full bg-[rgb(var(--fl-block-bg))] text-onSurface text-xs font-semibold fl-pressable disabled:opacity-50"
                  >
                    取消
                  </button>
                  <button
                    type="button"
                    disabled={deletingMistakeBusy}
                    onClick={async () => {
                      const targetId = curDel.id;
                      setDeletingMistakeBusy(true);
                      try {
                        await onDeleteMistake(targetId);
                        setPendingDeleteMistake(null);
                        if (!isSplitLayout) {
                          backToKpSubmenu();
                        }
                      } finally {
                        setDeletingMistakeBusy(false);
                      }
                    }}
                    className="px-4 py-2 rounded-full bg-error text-white text-xs font-semibold inline-flex items-center gap-1.5 fl-pressable disabled:opacity-50"
                  >
                    {deletingMistakeBusy ? (
                      <Loader2 className="w-3.5 h-3.5 animate-spin" />
                    ) : (
                      <Trash2 className="w-3.5 h-3.5" />
                    )}
                    确认删除
                  </button>
                </div>
              </div>
            </div>,
            document.body,
          );
        })()
      )}

      <ClipboardBridgeSheet
        open={Boolean(clipboardPacket)}
        packet={clipboardPacket}
        isMobileApp={isMobileApp}
        onClose={() => setClipboardPacket(null)}
        onSubmitJsonText={async (raw) => {
          const parsed = extractAndRepairJson<AnalyzedMistakePayload>(raw);
          await finalizeClipboardMistake(parsed);
        }}
      />
    </div>
  );
};

export const MistakesPage = React.memo(MistakesPageInner);
