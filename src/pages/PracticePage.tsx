import React, { useEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import {
  Wand2,
  Sparkles,
  FileText,
  Printer,
  ShieldCheck,
  AlertTriangle,
  Loader2,
  RefreshCw,
  SlidersHorizontal,
  ListPlus,
  Clock,
  X,
  CheckCircle2,
  Trash2,
  Eye,
  EyeOff,
  ChevronDown,
  ChevronUp,
} from 'lucide-react';
import {
  ERROR_CAUSES,
  KNOWLEDGE_MODULES,
  KP_MAP,
} from '../data/shanghaiTaxonomy';
import {
  buildVariantGeneratePrompt,
} from '../data/shanghaiRules';
import { MistakeRecord, PracticeSetRecord } from '../db/repository';
import { ScientificProfile } from '../engine/bktDag';
import {
  buildScientificPracticePaper,
  QuestionBankItem,
  SelectedPaperItem,
} from '../engine/irtPaperBuilder';
import {
  AiSettings,
  ClipboardTaskPacket,
  extractAndRepairJson,
  formatSelectionSummary,
  resolveVariantAdaptConfig,
} from '../services/llmService';
import {
  AnalysisQueueJob,
  applyVariantPayloadToPracticeSet,
  VariantGenPayload,
  VariantQueueMeta,
} from '../services/analysisQueue';
import { verifyEquationHint } from '../services/mathVerifier';
import { MathContent } from '../components/MathContent';
import { MathDiagram2D } from '../components/MathDiagram2D';
import { Geometry3DCanvas } from '../components/Geometry3DCanvas';
import { PrintPaperView } from '../components/PrintPaperView';
import { ClipboardBridgeSheet } from '../components/ClipboardBridgeSheet';
import { ZoomableImage } from '../components/ImageLightbox';
import { PrismGroupTabs, PrismSegmentedControl, PrismSubpageView } from '../components/PrismUI';
import { registerBackHandler } from '../utils/backNavigation';

interface PracticePageProps {
  aiSettings: AiSettings;
  profile: ScientificProfile;
  questions: QuestionBankItem[];
  mistakes: MistakeRecord[];
  practiceSets: PracticeSetRecord[];
  variantQueueJobs?: AnalysisQueueJob[];
  navTargetSet?: { setId: string; nonce: number } | null;
  onSavePracticeSet: (ps: PracticeSetRecord) => Promise<void>;
  onDeletePracticeSet: (practiceSetId: string) => Promise<void>;
  onEnqueueVariantJobs?: (items: VariantQueueMeta[]) => void;
  onCancelVariantJob?: (jobId: string) => void;
  onOpenSettings?: () => void;
}

const PracticePageInner: React.FC<PracticePageProps> = ({
  aiSettings,
  profile,
  questions,
  mistakes,
  practiceSets,
  variantQueueJobs = [],
  navTargetSet = null,
  onSavePracticeSet,
  onDeletePracticeSet,
  onEnqueueVariantJobs,
  onCancelVariantJob,
  onOpenSettings,
}) => {
  const variantCfg = useMemo(() => resolveVariantAdaptConfig(aiSettings), [aiSettings]);
  const variantSummary = useMemo(() => formatSelectionSummary(variantCfg), [variantCfg]);
  const [totalCount, setTotalCount] = useState(8);
  const [includeChallenge, setIncludeChallenge] = useState(true);
  const [preferUnpracticed, setPreferUnpracticed] = useState(true);
  const [selectedModules, setSelectedModules] = useState<string[]>([]);
  const [customTitle, setCustomTitle] = useState('');

  const [activeSetId, setActiveSetId] = useState<string | null>(practiceSets[0]?.id ?? null);
  const currentSet = useMemo(
    () => practiceSets.find((ps) => ps.id === activeSetId) ?? practiceSets[0] ?? null,
    [practiceSets, activeSetId],
  );
  const [previewPrintMode, setPreviewPrintMode] = useState(false);
  const previewPrintRef = useRef(false);
  previewPrintRef.current = previewPrintMode;

  // 每题参考答案/变式解析默认隐藏，按题号独立展开/收起，切卷自动重置
  const [revealedItemKeys, setRevealedItemKeys] = useState<Record<string, boolean>>({});

  // 删除练习卷二次确认弹窗（两阶段平滑动效）
  const [pendingDeleteSet, setPendingDeleteSet] = useState<PracticeSetRecord | null>(null);
  const [deleteModalMounted, setDeleteModalMounted] = useState(false);
  const [deleteModalVisible, setDeleteModalVisible] = useState(false);
  const [cachedDeleteSet, setCachedDeleteSet] = useState<PracticeSetRecord | null>(null);
  const [deletingSetBusy, setDeletingSetBusy] = useState(false);
  const pendingDeleteSetRef = useRef<PracticeSetRecord | null>(null);
  pendingDeleteSetRef.current = pendingDeleteSet;

  useEffect(() => {
    setRevealedItemKeys({});
  }, [currentSet?.id]);

  useEffect(() => {
    if (pendingDeleteSet) {
      setCachedDeleteSet(pendingDeleteSet);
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
  }, [pendingDeleteSet]);

  useEffect(() => {
    if (!pendingDeleteSet) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && !deletingSetBusy) {
        setPendingDeleteSet(null);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [pendingDeleteSet, deletingSetBusy]);

  useEffect(() => {
    if (!navTargetSet) return;
    setActiveSetId(navTargetSet.setId);
    setPreviewPrintMode(false);
  }, [navTargetSet]);

  useEffect(() => {
    return registerBackHandler(80, () => {
      if (pendingDeleteSetRef.current) {
        setPendingDeleteSet(null);
        return true;
      }
      if (previewPrintRef.current) {
        setPreviewPrintMode(false);
        return true;
      }
      return false;
    });
  }, []);

  const [queueToast, setQueueToast] = useState('');
  const [adaptErr, setAdaptErr] = useState('');
  const [clipboardPacket, setClipboardPacket] = useState<ClipboardTaskPacket | null>(null);
  const [clipboardTargetOrder, setClipboardTargetOrder] = useState<number | null>(null);
  const toastTimerRef = useRef<number | null>(null);

  const showQueueToast = (msg: string) => {
    if (toastTimerRef.current) window.clearTimeout(toastTimerRef.current);
    setQueueToast(msg);
    toastTimerRef.current = window.setTimeout(() => setQueueToast(''), 2800);
  };

  useEffect(() => {
    return () => {
      if (toastTimerRef.current) window.clearTimeout(toastTimerRef.current);
    };
  }, []);

  // 当前练习卷各题号的实时队列状态（排队序号 / 改编中）
  const activeJobByOrder = useMemo(() => {
    const map = new Map<number, { job: AnalysisQueueJob; queuePosition?: number }>();
    if (!currentSet) return map;
    const queuedList = variantQueueJobs.filter((j) => j.status === 'queued');
    for (const j of variantQueueJobs) {
      if (j.variantMeta?.practiceSetId !== currentSet.id) continue;
      if (j.status !== 'running' && j.status !== 'queued') continue;
      const qIdx = j.status === 'queued' ? queuedList.findIndex((x) => x.id === j.id) : -1;
      map.set(j.variantMeta.itemOrder, {
        job: j,
        queuePosition: qIdx >= 0 ? qIdx + 1 : undefined,
      });
    }
    return map;
  }, [currentSet, variantQueueJobs]);

  const unadaptedIdleItems = useMemo(() => {
    if (!currentSet) return [];
    return currentSet.items.filter(
      (it) => !it.isAiVariant && !activeJobByOrder.has(it.order),
    );
  }, [currentSet, activeJobByOrder]);

  const toggleModule = (modId: string) => {
    setSelectedModules((prev) =>
      prev.includes(modId) ? prev.filter((x) => x !== modId) : [...prev, modId],
    );
  };

  const handleGeneratePaper = async () => {
    setAdaptErr('');
    const { items, report } = buildScientificPracticePaper(questions, profile, {
      totalCount,
      includeChallenge,
      preferUnpracticed,
      focusModuleIds: selectedModules.length > 0 ? selectedModules : undefined,
    });

    if (items.length === 0) {
      setAdaptErr('当前题库中无匹配题目，请先在「试卷题库」导入试卷或点击「概览」导入样例题库。');
      return;
    }

    const now = Date.now();
    const dateStr = new Date(now).toLocaleDateString('zh-CN', { month: '2-digit', day: '2-digit' });
    const ps: PracticeSetRecord = {
      id: `ps_${now}`,
      title: customTitle.trim() || `上海高考靶向强化卷 (${dateStr})`,
      items,
      report,
      createdAt: now,
    };

    await onSavePracticeSet(ps);
    setActiveSetId(ps.id);
  };

  const applyVariantToSet = async (
    targetOrder: number,
    variant: VariantGenPayload,
    verifiedStatus: 'verified' | 'pending' | 'unverified',
    verifyIssues?: string,
  ) => {
    if (!currentSet) return;
    const updatedSet = applyVariantPayloadToPracticeSet(
      currentSet,
      targetOrder,
      variant,
      verifiedStatus,
      verifyIssues,
    );
    await onSavePracticeSet(updatedSet);
  };

  const buildVariantMetaForItem = (item: SelectedPaperItem): VariantQueueMeta => {
    const kpName = KP_MAP[item.question.primaryKpId]?.name ?? item.question.primaryKpId;
    const relatedMistake = mistakes.find((m) => m.primaryKpId === item.question.primaryKpId);
    const errorFocus = relatedMistake
      ? ERROR_CAUSES[relatedMistake.errorCause].label
      : '薄弱环节综合巩固';
    return {
      practiceSetId: currentSet!.id,
      practiceSetTitle: currentSet!.title,
      itemOrder: item.order,
      originalQuestionId: item.question.id,
      kpId: item.question.primaryKpId,
      kpName,
      difficulty: item.question.difficulty,
      errorFocus,
      originalStemLatex: item.question.stemLatex,
      enableIndependentVerify: variantCfg.enableIndependentVerify,
    };
  };

  const handleAdaptVariant = (item: SelectedPaperItem) => {
    if (!currentSet) return;
    setAdaptErr('');
    const meta = buildVariantMetaForItem(item);

    if (variantCfg.provider === 'clipboard') {
      const genPrompt = buildVariantGeneratePrompt(
        meta.originalStemLatex,
        meta.kpName,
        meta.difficulty,
        meta.errorFocus,
      );
      setClipboardTargetOrder(item.order);
      setClipboardPacket({
        title: `第 ${item.order} 题 · 生成同构变式`,
        promptText: genPrompt,
        attachmentHint: '纯文本任务：直接复制发给 AI 即可，无需附图。',
      });
      return;
    }

    onEnqueueVariantJobs?.([meta]);
    showQueueToast(
      `第 ${item.order} 题已加入改编队列（${variantSummary.fullText}），可继续点选其它题或切换板块`,
    );
  };

  const handleBatchEnqueueUnadapted = () => {
    if (!currentSet) return;
    setAdaptErr('');
    if (variantCfg.provider === 'clipboard') {
      setAdaptErr('当前变式模型为「半自动剪贴板」模式，请逐题点击「AI 同构变式改编」手动复制回填，或在「设置」中切换为直连 API / 本机服务以支持批量入队。');
      return;
    }
    const targets = unadaptedIdleItems;
    if (targets.length === 0) {
      showQueueToast('当前试卷所有题目均已完成变式改编或已在队列中');
      return;
    }
    onEnqueueVariantJobs?.(targets.map((it) => buildVariantMetaForItem(it)));
    showQueueToast(
      `已将 ${targets.length} 道未改编题目批量加入队列（${
        variantCfg.provider === 'antigravity' ? 'Antigravity FIFO 队列' : 'API 并发改编'
      }），可在顶部队列面板调序或取消`,
    );
  };

  const handleConfirmDeletePracticeSet = async () => {
    if (!pendingDeleteSet || deletingSetBusy) return;
    const target = pendingDeleteSet;
    setDeletingSetBusy(true);
    try {
      const remaining = practiceSets.filter((ps) => ps.id !== target.id);
      const nextActiveId =
        activeSetId === target.id || currentSet?.id === target.id
          ? (remaining[0]?.id ?? null)
          : activeSetId;
      await onDeletePracticeSet(target.id);
      setActiveSetId(nextActiveId);
      setPendingDeleteSet(null);
      if (clipboardPacket && currentSet?.id === target.id) {
        setClipboardPacket(null);
        setClipboardTargetOrder(null);
      }
      showQueueToast(`已删除试卷「${target.title}」`);
    } catch (e) {
      setAdaptErr(`删除试卷失败：${e instanceof Error ? e.message : String(e)}`);
    } finally {
      setDeletingSetBusy(false);
    }
  };

  if (previewPrintMode && currentSet) {
    return (
      <PrismSubpageView viewKey={`print_${currentSet.id}`} direction="push">
        <PrintPaperView practiceSet={currentSet} onBack={() => setPreviewPrintMode(false)} />
      </PrismSubpageView>
    );
  }

  return (
    <div className="space-y-4 pb-6">
      {/* 组卷参数面板 */}
      <div className="fl-card p-5 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <h2 className="text-base font-bold flex items-center gap-2">
              <Wand2 className="w-4 h-4 text-primary" />
              功能三：科学选/改题与定制强化练习卷
            </h2>
            <p className="text-xs text-onSurfaceVariant mt-0.5">
              采用「20% FSRS 抗遗忘 + 50% ZPD 费雪信息量最大题 + 20% 跨模块交错 + 10% 压轴」四段科学配比。
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            {onOpenSettings && (
              <button
                type="button"
                onClick={onOpenSettings}
                className="px-3.5 py-2 rounded-full bg-[rgb(var(--fl-block-bg))] hover:bg-primaryContainer text-xs font-semibold text-onSurface inline-flex items-center gap-1.5 fl-pressable"
                title="前往「设置」调整 AI 同构变式改编所使用的模型与验算策略"
              >
                <SlidersHorizontal className="w-3.5 h-3.5 text-primary" />
                <span>变式模型：{variantSummary.fullText}</span>
              </button>
            )}
            <button
              type="button"
              onClick={handleGeneratePaper}
              className="px-5 py-2.5 rounded-full bg-primary text-onPrimary text-sm font-semibold inline-flex items-center gap-2 fl-pressable"
            >
              <Sparkles className="w-4 h-4" /> 生成科学练习卷
            </button>
          </div>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 text-sm">
          <div>
            <label className="text-xs font-medium text-onSurfaceVariant">试卷标题（可选）</label>
            <input
              value={customTitle}
              onChange={(e) => setCustomTitle(e.target.value)}
              placeholder="如：考前导数与圆锥曲线专项"
              className="mt-1 w-full rounded-2xl bg-surfaceContainerLowest px-3 py-2 text-sm border border-outlineVariant/40 focus:outline-none focus:border-primary"
            />
          </div>

          <div>
            <label className="text-xs font-medium text-onSurfaceVariant">题量选择</label>
            <div className="mt-1">
              <PrismSegmentedControl
                compact
                value={String(totalCount)}
                onChange={(v) => setTotalCount(Number(v))}
                segments={[6, 8, 12, 16].map((cnt) => ({
                  value: String(cnt),
                  label: `${cnt} 题`,
                }))}
              />
            </div>
          </div>

          <div className="flex flex-col justify-center gap-2 pt-1">
            <label className="inline-flex items-center gap-2 text-xs cursor-pointer">
              <input
                type="checkbox"
                checked={includeChallenge}
                onChange={(e) => setIncludeChallenge(e.target.checked)}
                className="accent-primary w-4 h-4 rounded"
              />
              包含上海特色压轴拉练 (10%)
            </label>
            <label className="inline-flex items-center gap-2 text-xs cursor-pointer">
              <input
                type="checkbox"
                checked={preferUnpracticed}
                onChange={(e) => setPreferUnpracticed(e.target.checked)}
                className="accent-primary w-4 h-4 rounded"
              />
              优先选用题库未练过原题
            </label>
          </div>
        </div>

        {/* 限定模块（留空=全考纲智能匹配） */}
        <div className="space-y-1.5">
          <div className="text-xs text-onSurfaceVariant">
            限定重点模块（不选则自动全考纲按薄弱度智能调配）：
          </div>
          <div className="flex flex-wrap gap-1.5">
            {KNOWLEDGE_MODULES.map((m) => {
              const active = selectedModules.includes(m.id);
              return (
                <button
                  key={m.id}
                  type="button"
                  onClick={() => toggleModule(m.id)}
                  className={`px-2.5 py-1 rounded-full text-xs transition-colors ${
                    active
                      ? 'bg-primary text-onPrimary font-semibold'
                      : 'bg-surfaceContainer text-onSurfaceVariant hover:bg-surfaceContainerHigh'
                  }`}
                >
                  {m.id} {m.shortName}
                </button>
              );
            })}
          </div>
        </div>

        {queueToast && (
          <div className="rounded-2xl bg-emerald-500/15 border border-emerald-500/35 text-emerald-700 dark:text-emerald-300 px-3.5 py-2.5 text-xs font-medium flex items-center gap-2 animate-fade-in">
            <CheckCircle2 className="w-4 h-4 shrink-0" />
            <span>{queueToast}</span>
          </div>
        )}

        {adaptErr && (
          <div className="rounded-2xl bg-errorContainer text-onErrorContainer p-3 text-xs animate-fade-in">{adaptErr}</div>
        )}
      </div>

      {/* 历史练习卷切换条（FlClash group_tabs 胶囊风格） */}
      {practiceSets.length > 0 && (
        <PrismGroupTabs
          items={practiceSets.map((ps) => ({
            id: ps.id,
            label: ps.title,
            count: ps.items.length,
          }))}
          activeId={currentSet?.id ?? practiceSets[0].id}
          onSelect={(id) => {
            setActiveSetId(id);
          }}
        />
      )}

      {/* 当前练习卷详情与科学报告 */}
      {currentSet && (
        <div className="space-y-4">
          <div className="fl-dashboard-card bg-gradient-to-r from-primaryContainer/70 to-[rgb(var(--fl-card-bg))] text-onSurface p-4 sm:p-5 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
            <div className="space-y-1">
              <div className="text-sm font-bold flex items-center gap-1.5">
                <FileText className="w-4 h-4 text-primary" />
                <span>{currentSet.title}</span>
              </div>
              <p className="text-xs text-onSurfaceVariant">{currentSet.report.summaryText}</p>
              {currentSet.report.coveredWeakKpNames.length > 0 && (
                <div className="text-[11px] text-primary font-medium">
                  重点靶向考点：{currentSet.report.coveredWeakKpNames.join('、')}
                </div>
              )}
            </div>
            <div className="flex flex-wrap items-center gap-2 shrink-0">
              {onEnqueueVariantJobs && (
                <button
                  type="button"
                  disabled={unadaptedIdleItems.length === 0}
                  onClick={handleBatchEnqueueUnadapted}
                  className="px-4 py-2.5 rounded-full bg-secondaryContainer text-onSecondaryContainer hover:brightness-95 text-xs font-semibold inline-flex items-center gap-1.5 fl-pressable disabled:opacity-45"
                  title="将当前试卷全部尚未改编的题目一键加入后台改编队列"
                >
                  <ListPlus className="w-4 h-4" />
                  {unadaptedIdleItems.length > 0
                    ? `全卷未改题入队 (${unadaptedIdleItems.length})`
                    : '全卷均已改/在队'}
                </button>
              )}
              <button
                type="button"
                onClick={() => setPreviewPrintMode(true)}
                className="px-4 py-2.5 rounded-full bg-primary text-onPrimary text-xs font-semibold inline-flex items-center gap-1.5 fl-pressable"
              >
                <Printer className="w-4 h-4" /> A4 排版打印 / 导出 PDF
              </button>
              <button
                type="button"
                onClick={() => setPendingDeleteSet(currentSet)}
                className="px-3.5 py-2.5 rounded-full bg-errorContainer/85 hover:bg-errorContainer text-onErrorContainer text-xs font-semibold inline-flex items-center gap-1.5 fl-pressable"
                title="删除当前选中的练习卷"
              >
                <Trash2 className="w-4 h-4" /> 删除试卷
              </button>
            </div>
          </div>

          <div className="space-y-3">
            {currentSet.items.map((item) => {
              const kp = KP_MAP[item.question.primaryKpId];
              const activeEntry = activeJobByOrder.get(item.order);
              const activeJob = activeEntry?.job;
              const isRunning = activeJob?.status === 'running';
              const isQueued = activeJob?.status === 'queued';
              return (
                <div
                  key={`${item.order}_${item.question.id}`}
                  className="fl-card p-4 space-y-2.5"
                >
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="flex flex-wrap items-center gap-1.5">
                      <span className="px-2.5 py-0.5 rounded-full bg-primary text-onPrimary text-xs font-bold">
                        第 {item.order} 题
                      </span>
                      <span className="px-2.5 py-0.5 rounded-full bg-secondaryContainer text-onSecondaryContainer text-xs font-medium">
                        {item.roleLabel}
                      </span>
                      <span className="text-xs text-onSurfaceVariant">
                        {item.question.primaryKpId} {kp?.name} · 难度 {item.question.difficulty}/5
                      </span>
                      {item.isAiVariant && (
                        <span
                          className={`px-2 py-0.5 rounded-full text-[11px] inline-flex items-center gap-1 ${
                            item.verifiedStatus === 'verified'
                              ? 'bg-emerald-500/15 text-emerald-700 dark:text-emerald-300'
                              : 'bg-amber-500/15 text-amber-700 dark:text-amber-300'
                          }`}
                        >
                          {item.verifiedStatus === 'verified' ? (
                            <>
                              <ShieldCheck className="w-3 h-3" /> 同构变式·已双重验算
                            </>
                          ) : (
                            <>
                              <AlertTriangle className="w-3 h-3" /> 变式待人工复核
                            </>
                          )}
                        </span>
                      )}
                    </div>

                    {isRunning && activeJob ? (
                      <div className="inline-flex items-center gap-1.5">
                        <span className="px-3 py-1.5 rounded-xl bg-primaryContainer text-onPrimaryContainer text-xs font-semibold inline-flex items-center gap-1.5">
                          <Loader2 className="w-3.5 h-3.5 animate-spin" />
                          改编与验算中...
                        </span>
                        {onCancelVariantJob && (
                          <button
                            type="button"
                            onClick={() => onCancelVariantJob(activeJob.id)}
                            className="p-1.5 rounded-xl bg-errorContainer text-onErrorContainer hover:brightness-95 fl-pressable"
                            title="取消本题改编"
                          >
                            <X className="w-3.5 h-3.5" />
                          </button>
                        )}
                      </div>
                    ) : isQueued && activeJob ? (
                      <div className="inline-flex items-center gap-1.5">
                        <span className="px-3 py-1.5 rounded-xl bg-amber-500/15 text-amber-600 dark:text-amber-300 text-xs font-semibold inline-flex items-center gap-1.5">
                          <Clock className="w-3.5 h-3.5" />
                          排队中 #{activeEntry?.queuePosition ?? 1}
                        </span>
                        {onCancelVariantJob && (
                          <button
                            type="button"
                            onClick={() => onCancelVariantJob(activeJob.id)}
                            className="p-1.5 rounded-xl bg-errorContainer text-onErrorContainer hover:brightness-95 fl-pressable"
                            title="移出排队队列"
                          >
                            <X className="w-3.5 h-3.5" />
                          </button>
                        )}
                      </div>
                    ) : (
                      <button
                        type="button"
                        onClick={() => handleAdaptVariant(item)}
                        className="px-3 py-1.5 rounded-xl bg-surfaceContainerHigh hover:bg-primaryContainer text-xs font-semibold inline-flex items-center gap-1.5 fl-pressable"
                      >
                        <RefreshCw className="w-3.5 h-3.5" />
                        {item.isAiVariant ? '再次变式入队' : 'AI 同构变式改编'}
                      </button>
                    )}
                  </div>

                  {isRunning && activeJob?.progressText && (
                    <div className="rounded-xl bg-primaryContainer/40 px-3 py-1.5 text-[11px] text-primary font-medium flex items-center gap-1.5 animate-fade-in">
                      <Loader2 className="w-3 h-3 animate-spin shrink-0" />
                      <span className="truncate">{activeJob.progressText}</span>
                    </div>
                  )}

                  <MathContent text={item.question.stemLatex} />

                  {item.question.options.length > 0 && (
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-1 pl-1">
                      {item.question.options.map((opt, idx) => (
                        <MathContent key={idx} text={opt} className="text-xs" />
                      ))}
                    </div>
                  )}

                  {item.question.figures.map(
                    (fig, idx) =>
                      fig.dataUrl && (
                        <ZoomableImage
                          key={idx}
                          src={fig.dataUrl}
                          alt={fig.caption || '题图'}
                          className="max-h-44 rounded-xl bg-white border border-outlineVariant/40 block"
                        />
                      ),
                  )}

                  {item.question.diagram?.kind === '2d' && item.question.diagram.spec_2d && (
                    <MathDiagram2D spec={item.question.diagram.spec_2d} height={210} />
                  )}
                  {item.question.diagram?.kind === '3d' && item.question.diagram.spec_3d && (
                    <Geometry3DCanvas spec={item.question.diagram.spec_3d} height={220} />
                  )}

                  <div className="text-[11px] text-onSurfaceVariant">
                    科学选拔依据：{item.selectionReason}（IRT 预估答对率 {Math.round(item.expectedPassProb * 100)}%）
                  </div>

                  {(item.question.referenceAnswer || item.variantSolutionMd) && (() => {
                    const itemKey = `${currentSet.id}_${item.order}_${item.question.id}`;
                    const isOpen = Boolean(revealedItemKeys[itemKey]);
                    return (
                      <div className="rounded-2xl bg-surfaceContainerLowest/80 border border-outlineVariant/40 overflow-hidden">
                        <button
                          type="button"
                          onClick={() =>
                            setRevealedItemKeys((prev) => ({
                              ...prev,
                              [itemKey]: !prev[itemKey],
                            }))
                          }
                          aria-expanded={isOpen}
                          className="w-full px-3 py-2 flex items-center justify-between gap-2 text-xs hover:bg-[rgb(var(--fl-block-bg))] transition-colors duration-200 fl-pressable"
                        >
                          <span className="inline-flex items-center gap-1.5 font-semibold text-onSurface">
                            {isOpen ? (
                              <EyeOff className="w-3.5 h-3.5 text-primary shrink-0" />
                            ) : (
                              <Eye className="w-3.5 h-3.5 text-primary shrink-0" />
                            )}
                            <span>
                              {isOpen
                                ? item.variantSolutionMd
                                  ? '参考答案与变式解析'
                                  : '参考答案'
                                : item.variantSolutionMd
                                  ? '参考答案与变式解析已隐藏'
                                  : '参考答案已隐藏'}
                            </span>
                          </span>
                          <span className="inline-flex items-center gap-1 text-[11px] font-semibold text-primary">
                            <span>{isOpen ? '收起答案' : '展开答案'}</span>
                            {isOpen ? (
                              <ChevronUp className="w-3.5 h-3.5" />
                            ) : (
                              <ChevronDown className="w-3.5 h-3.5" />
                            )}
                          </span>
                        </button>
                        <div
                          className={`grid transition-[grid-template-rows,opacity] duration-220 ease-[cubic-bezier(0.22,1,0.36,1)] ${
                            isOpen ? 'grid-rows-[1fr] opacity-100' : 'grid-rows-[0fr] opacity-0'
                          }`}
                        >
                          <div className="overflow-hidden min-h-0">
                            {isOpen && (
                              <div className="px-3.5 pb-3 pt-2.5 border-t border-outlineVariant/35 space-y-2 text-xs animate-fade-in">
                                {item.question.referenceAnswer && (
                                  <div className="flex items-start gap-1.5 font-semibold text-primary">
                                    <CheckCircle2 className="w-3.5 h-3.5 text-emerald-400 shrink-0 mt-0.5" />
                                    <MathContent
                                      text={`参考答案：${item.question.referenceAnswer}`}
                                      className="text-xs"
                                    />
                                  </div>
                                )}
                                {item.variantSolutionMd && (
                                  <div className="pt-1 border-t border-outlineVariant/25">
                                    <MathContent text={item.variantSolutionMd} className="text-xs" />
                                  </div>
                                )}
                              </div>
                            )}
                          </div>
                        </div>
                      </div>
                    );
                  })()}
                </div>
              );
            })}
          </div>
        </div>
      )}

      <ClipboardBridgeSheet
        open={Boolean(clipboardPacket)}
        packet={clipboardPacket}
        onClose={() => {
          setClipboardPacket(null);
          setClipboardTargetOrder(null);
        }}
        onSubmitJsonText={async (raw) => {
          if (clipboardTargetOrder === null) return;
          const gen = extractAndRepairJson<VariantGenPayload>(raw);
          const localCheck = verifyEquationHint(gen.math_check_expr);
          await applyVariantToSet(
            clipboardTargetOrder,
            gen,
            localCheck.status === 'verified' ? 'verified' : 'pending',
            `剪贴板导入变式；${localCheck.detail}`,
          );
        }}
      />

      {deleteModalMounted &&
        cachedDeleteSet &&
        createPortal(
          <div
            className={`fixed inset-0 z-[105] bg-black/50 flex items-center justify-center p-4 transition-opacity duration-220 ease-out ${
              deleteModalVisible ? 'opacity-100' : 'opacity-0 pointer-events-none'
            }`}
            onClick={() => {
              if (!deletingSetBusy) setPendingDeleteSet(null);
            }}
          >
            <div
              className={`w-full max-w-sm rounded-3xl bg-surface text-onSurface p-5 shadow-2xl border border-outlineVariant/50 space-y-4 transition-[transform,opacity] duration-220 ease-[cubic-bezier(0.22,1,0.36,1)] ${
                deleteModalVisible ? 'translate-y-0 scale-100 opacity-100' : 'translate-y-3 scale-95 opacity-0'
              }`}
              onClick={(e) => e.stopPropagation()}
            >
              <div className="flex items-start gap-3">
                <div className="w-10 h-10 rounded-2xl bg-errorContainer text-onErrorContainer flex items-center justify-center shrink-0">
                  <Trash2 className="w-5 h-5" />
                </div>
                <div className="min-w-0 space-y-1">
                  <h3 className="text-sm font-bold">确认删除这份练习卷？</h3>
                  <p className="text-xs text-onSurfaceVariant leading-relaxed">
                    将永久删除「<span className="font-semibold text-onSurface">{cachedDeleteSet.title}</span>」
                    （共 {cachedDeleteSet.items.length} 题），此操作不会影响题库原题与错题本记录。
                  </p>
                  {(() => {
                    const activeCount = variantQueueJobs.filter(
                      (j) =>
                        j.variantMeta?.practiceSetId === cachedDeleteSet.id &&
                        (j.status === 'queued' || j.status === 'running'),
                    ).length;
                    if (activeCount <= 0) return null;
                    return (
                      <p className="text-[11px] text-amber-600 dark:text-amber-300 font-medium pt-0.5">
                        该试卷尚有 {activeCount} 个正在排队/改编中的变式任务，删除时将自动一并取消。
                      </p>
                    );
                  })()}
                </div>
              </div>

              <div className="flex items-center justify-end gap-2 pt-1">
                <button
                  type="button"
                  disabled={deletingSetBusy}
                  onClick={() => setPendingDeleteSet(null)}
                  className="px-4 py-2 rounded-full bg-[rgb(var(--fl-block-bg))] text-onSurface text-xs font-semibold fl-pressable disabled:opacity-50"
                >
                  取消
                </button>
                <button
                  type="button"
                  disabled={deletingSetBusy}
                  onClick={handleConfirmDeletePracticeSet}
                  className="px-4 py-2 rounded-full bg-error text-onError text-xs font-semibold inline-flex items-center gap-1.5 fl-pressable disabled:opacity-50"
                >
                  {deletingSetBusy && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
                  确认删除
                </button>
              </div>
            </div>
          </div>,
          document.body,
        )}
    </div>
  );
};

export const PracticePage = React.memo(PracticePageInner);
