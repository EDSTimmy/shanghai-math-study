import React, { useEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import {
  AlertTriangle,
  ArrowUpToLine,
  Ban,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  ClipboardCopy,
  Clock,
  ExternalLink,
  GripVertical,
  Layers,
  Loader2,
  PauseCircle,
  RotateCcw,
  Send,
  Trash2,
  X,
} from 'lucide-react';
import type { GlobalTaskState } from '../App';
import {
  AnalysisQueueJob,
  formatDurationSec,
  summarizeQueue,
} from '../services/analysisQueue';
import { MistakeProviderId } from '../services/llmService';
import { registerBackHandler } from '../utils/backNavigation';

export interface AnalysisQueueBarProps {
  jobs: AnalysisQueueJob[];
  fallbackTask?: GlobalTaskState | null;
  onCancelJob: (jobId: string) => void;
  onMoveJob: (jobId: string, action: 'up' | 'down' | 'top') => void;
  onReorderQueued: (fromQueuedIdx: number, toQueuedIdx: number) => void;
  onStartWaitingJobs?: (jobIds?: string[]) => void;
  onMoveWaitingJob?: (jobId: string, action: 'up' | 'down' | 'top') => void;
  onReorderWaiting?: (fromWaitingIdx: number, toWaitingIdx: number) => void;
  onRetryJob: (job: AnalysisQueueJob) => void;
  onFallbackClipboardJob: (job: AnalysisQueueJob) => void;
  onOpenMistake: (mistakeId: string) => void;
  onOpenPracticeSet?: (practiceSetId: string) => void;
  onClearFinished: () => void;
  onDismissFallbackTask: () => void;
  onNavigateTab?: (tab: 'dashboard' | 'papers' | 'mistakes' | 'chat' | 'practice' | 'settings') => void;
}

const PROVIDER_BADGE: Record<MistakeProviderId, string> = {
  api: 'Gemini API',
  deepseek: 'DeepSeek',
  antigravity: 'Antigravity',
  clipboard: '剪贴板',
};

function getJobDurationLabel(job: AnalysisQueueJob, now: number): string {
  if (job.status === 'running') {
    return `耗时 ${formatDurationSec(now - (job.startedAt ?? job.createdAt))}`;
  }
  if (job.status === 'queued' || job.status === 'waiting') {
    return `已等待 ${formatDurationSec(now - job.createdAt)}`;
  }
  const end = job.finishedAt ?? now;
  const start = job.startedAt ?? job.createdAt;
  return `耗时 ${formatDurationSec(end - start)}`;
}

function getJobStemSubtitle(job: AnalysisQueueJob): string {
  if (job.stemPreview && job.stemPreview.trim()) return job.stemPreview.trim();
  if (job.confirmedStemLatex && job.confirmedStemLatex.trim()) {
    return job.confirmedStemLatex.replace(/\s+/g, ' ').trim().slice(0, 72);
  }
  if (job.userNote && job.userNote.trim()) {
    return job.userNote.replace(/\s+/g, ' ').trim().slice(0, 72);
  }
  if (job.images.length > 0) {
    return `已附带 ${job.images.length} 张错题图片等待解析`;
  }
  return '未提供题干摘要';
}

export function AnalysisQueueBar({
  jobs,
  fallbackTask,
  onCancelJob,
  onMoveJob,
  onReorderQueued,
  onStartWaitingJobs,
  onMoveWaitingJob,
  onReorderWaiting,
  onRetryJob,
  onFallbackClipboardJob,
  onOpenMistake,
  onOpenPracticeSet,
  onClearFinished,
  onDismissFallbackTask,
  onNavigateTab,
}: AnalysisQueueBarProps) {
  const [drawerOpen, setDrawerOpen] = useState(false);
  const [drawerMounted, setDrawerMounted] = useState(false);
  const [drawerVisible, setDrawerVisible] = useState(false);
  const [now, setNow] = useState(() => Date.now());

  useEffect(() => {
    if (drawerOpen) {
      setDrawerMounted(true);
      let raf2 = 0;
      const raf1 = requestAnimationFrame(() => {
        raf2 = requestAnimationFrame(() => setDrawerVisible(true));
      });
      return () => {
        cancelAnimationFrame(raf1);
        cancelAnimationFrame(raf2);
      };
    }
    setDrawerVisible(false);
    const t = window.setTimeout(() => setDrawerMounted(false), 260);
    return () => window.clearTimeout(t);
  }, [drawerOpen]);
  const [draggingKind, setDraggingKind] = useState<'waiting' | 'queued' | null>(null);
  const [draggingIdx, setDraggingIdx] = useState<number | null>(null);
  const [hoverIdx, setHoverIdx] = useState<number | null>(null);
  const draggingKindRef = useRef<'waiting' | 'queued' | null>(null);
  const hoverIdxRef = useRef<number | null>(null);
  const dragStartIdxRef = useRef<number | null>(null);

  const summary = useMemo(() => summarizeQueue(jobs), [jobs]);
  const fallbackRunning = Boolean(fallbackTask && fallbackTask.status === 'running');

  useEffect(() => {
    if (summary.activeCount === 0 && summary.waitingCount === 0 && !fallbackRunning) return;
    setNow(Date.now());
    const timer = window.setInterval(() => setNow(Date.now()), 1000);
    return () => window.clearInterval(timer);
  }, [summary.activeCount, summary.waitingCount, fallbackRunning]);

  useEffect(() => {
    if (!drawerOpen) return;
    return registerBackHandler(102, () => {
      setDrawerOpen(false);
      return true;
    });
  }, [drawerOpen]);

  const waitingJobs = useMemo(
    () => jobs.filter((j) => j.status === 'waiting'),
    [jobs],
  );
  const runningJobs = useMemo(
    () => jobs.filter((j) => j.status === 'running'),
    [jobs],
  );
  const queuedJobs = useMemo(
    () => jobs.filter((j) => j.status === 'queued'),
    [jobs],
  );
  const finishedJobs = useMemo(
    () =>
      jobs
        .filter((j) => j.status === 'completed' || j.status === 'failed' || j.status === 'cancelled')
        .sort((a, b) => (b.finishedAt ?? b.createdAt) - (a.finishedAt ?? a.createdAt)),
    [jobs],
  );

  // 分区隔离指针拖拽排序（同时兼容桌面鼠标与手机端 WebView 触摸手势，杜绝跨列表索引串扰）
  useEffect(() => {
    if (draggingKind === null || draggingIdx === null) return;
    const attrName = draggingKind === 'waiting' ? 'data-waiting-index' : 'data-queued-index';
    const handleMove = (ev: PointerEvent) => {
      const el = document.elementFromPoint(ev.clientX, ev.clientY);
      const target = el?.closest<HTMLElement>(`[${attrName}]`);
      if (target) {
        const raw = target.getAttribute(attrName);
        if (raw !== null) {
          const idx = Number(raw);
          if (Number.isFinite(idx)) {
            hoverIdxRef.current = idx;
            setHoverIdx(idx);
          }
        }
      }
    };
    const handleUp = () => {
      const kind = draggingKindRef.current;
      const from = dragStartIdxRef.current;
      const to = hoverIdxRef.current;
      if (kind && from !== null && to !== null && from !== to) {
        if (kind === 'waiting') {
          onReorderWaiting?.(from, to);
        } else {
          onReorderQueued(from, to);
        }
      }
      draggingKindRef.current = null;
      dragStartIdxRef.current = null;
      hoverIdxRef.current = null;
      setDraggingKind(null);
      setDraggingIdx(null);
      setHoverIdx(null);
    };
    window.addEventListener('pointermove', handleMove);
    window.addEventListener('pointerup', handleUp);
    window.addEventListener('pointercancel', handleUp);
    return () => {
      window.removeEventListener('pointermove', handleMove);
      window.removeEventListener('pointerup', handleUp);
      window.removeEventListener('pointercancel', handleUp);
    };
  }, [draggingKind, draggingIdx, onReorderQueued, onReorderWaiting]);

  const startDrag = (kind: 'waiting' | 'queued', idx: number, e: React.PointerEvent) => {
    e.preventDefault();
    e.stopPropagation();
    draggingKindRef.current = kind;
    dragStartIdxRef.current = idx;
    hoverIdxRef.current = idx;
    setDraggingKind(kind);
    setDraggingIdx(idx);
    setHoverIdx(idx);
  };

  const leadActiveJob = runningJobs[0] ?? queuedJobs[0] ?? null;
  const latestCompletedJob =
    finishedJobs.find(
      (j) =>
        j.status === 'completed' &&
        (Boolean(j.resultMistakeId) ||
          (j.taskKind === 'variant' && Boolean(j.variantMeta?.practiceSetId))),
    ) ?? null;

  const hasMistakeJobs = jobs.some((j) => (j.taskKind ?? 'mistake') === 'mistake');
  const hasVariantJobs = jobs.some((j) => j.taskKind === 'variant');
  const queueTitlePrefix =
    hasVariantJobs && !hasMistakeJobs
      ? '变式改编队列'
      : hasVariantJobs && hasMistakeJobs
        ? 'AI 任务队列'
        : '解析队列';
  const drawerHeading =
    hasVariantJobs && !hasMistakeJobs
      ? '组卷变式改编队列'
      : hasVariantJobs && hasMistakeJobs
        ? '错题解析与变式改编队列'
        : '错题解析队列';

  const hasFallbackBanner = Boolean(fallbackTask && fallbackTask.status !== 'idle');
  if (jobs.length === 0 && !hasFallbackBanner) {
    return null;
  }

  const renderCompactSummaryBar = () => {
    if (jobs.length === 0) return null;

    let containerCls =
      'bg-slate-50/95 dark:bg-slate-900/80 border-slate-200 dark:border-slate-800 text-slate-900 dark:text-slate-100';
    let iconEl: React.ReactNode = <Layers size={17} className="text-sky-600 dark:text-sky-400 shrink-0" />;
    let headline = '';
    let subline = '';

    if (summary.activeCount > 0) {
      containerCls =
        'bg-sky-50/95 dark:bg-sky-950/40 border-sky-200 dark:border-sky-800/80 text-sky-950 dark:text-sky-100';
      iconEl = <Loader2 size={17} className="text-sky-600 dark:text-sky-400 animate-spin shrink-0" />;
      const parts = [
        summary.runningCount > 0 ? `进行中 ${summary.runningCount}` : null,
        summary.queuedCount > 0 ? `排队 ${summary.queuedCount}` : null,
        summary.waitingCount > 0 ? `待发送 ${summary.waitingCount}` : null,
        summary.completedCount > 0 ? `已完成 ${summary.completedCount}` : null,
      ].filter(Boolean);
      headline = `${queueTitlePrefix} · ${parts.join(' · ')}`;
      if (leadActiveJob) {
        const eff = leadActiveJob.effortLabel ? `(${leadActiveJob.effortLabel})` : '';
        subline = `${leadActiveJob.modelLabel}${eff} · ${getJobDurationLabel(leadActiveJob, now)} · ${getJobStemSubtitle(leadActiveJob)}`;
      }
    } else if (summary.waitingCount > 0) {
      containerCls =
        'bg-indigo-50/95 dark:bg-indigo-950/40 border-indigo-200 dark:border-indigo-800/80 text-indigo-950 dark:text-indigo-100';
      iconEl = <PauseCircle size={17} className="text-indigo-600 dark:text-indigo-400 shrink-0" />;
      headline = `待发送队列 · ${summary.waitingCount} 题已暂存`;
      const firstWaiting = waitingJobs[0];
      if (firstWaiting) {
        const eff = firstWaiting.effortLabel ? `(${firstWaiting.effortLabel})` : '';
        subline = firstWaiting.errorMsg
          ? `${firstWaiting.modelLabel}${eff} · ${firstWaiting.errorMsg}`
          : `${firstWaiting.modelLabel}${eff} · ${getJobDurationLabel(firstWaiting, now)} · ${getJobStemSubtitle(firstWaiting)}`;
      }
    } else if (summary.failedCount > 0) {
      containerCls =
        'bg-amber-50/95 dark:bg-amber-950/35 border-amber-200 dark:border-amber-800/80 text-amber-950 dark:text-amber-100';
      iconEl = <AlertTriangle size={17} className="text-amber-600 dark:text-amber-400 shrink-0" />;
      headline = `${queueTitlePrefix} · ${summary.completedCount} 完成 · ${summary.failedCount} 失败`;
      const firstFailed = finishedJobs.find((j) => j.status === 'failed');
      subline = firstFailed
        ? `${firstFailed.modelLabel} · ${firstFailed.errorMsg || getJobStemSubtitle(firstFailed)}`
        : '点击查看失败详情并一键重试';
    } else {
      containerCls =
        'bg-emerald-50/95 dark:bg-emerald-950/35 border-emerald-200 dark:border-emerald-800/80 text-emerald-950 dark:text-emerald-100';
      iconEl = <CheckCircle2 size={17} className="text-emerald-600 dark:text-emerald-400 shrink-0" />;
      headline = `${queueTitlePrefix} · ${summary.completedCount} 题已完成${summary.cancelledCount > 0 ? ` · ${summary.cancelledCount} 已取消` : ''}`;
      subline = latestCompletedJob
        ? `${latestCompletedJob.modelLabel} · ${getJobDurationLabel(latestCompletedJob, now)} · ${getJobStemSubtitle(latestCompletedJob)}`
        : '所有排队任务已结束';
    }

    return (
      <div
        role="button"
        tabIndex={0}
        onClick={() => setDrawerOpen(true)}
        onKeyDown={(e) => {
          if (e.key === 'Enter' || e.key === ' ') {
            e.preventDefault();
            setDrawerOpen(true);
          }
        }}
        className={`mt-2 w-full rounded-2xl border px-3.5 py-2.5 flex items-center justify-between gap-3 cursor-pointer transition-[transform,filter,background-color,border-color] hover:brightness-95 active:scale-[0.995] shadow-sm ${containerCls}`}
      >
        <div className="flex items-center gap-2.5 min-w-0 flex-1">
          {iconEl}
          <div className="min-w-0 flex-1">
            <div className="text-xs sm:text-[13px] font-bold truncate">{headline}</div>
            {subline && (
              <div className="text-[11px] opacity-80 truncate mt-0.5">{subline}</div>
            )}
          </div>
        </div>
        <div className="flex items-center gap-1.5 shrink-0">
          {summary.waitingCount > 0 && summary.activeCount === 0 && (
            <button
              type="button"
              onClick={(e) => {
                e.stopPropagation();
                onStartWaitingJobs?.();
              }}
              className="inline-flex items-center gap-1 px-2.5 py-1 rounded-full bg-indigo-600 text-white text-[11px] font-semibold hover:bg-indigo-700 transition shadow-sm"
            >
              <Send size={11} />
              开始发送解析
            </button>
          )}
          {summary.activeCount === 0 && summary.waitingCount === 0 && latestCompletedJob && (
            <button
              type="button"
              onClick={(e) => {
                e.stopPropagation();
                if (
                  latestCompletedJob.taskKind === 'variant' &&
                  latestCompletedJob.variantMeta?.practiceSetId &&
                  onOpenPracticeSet
                ) {
                  onOpenPracticeSet(latestCompletedJob.variantMeta.practiceSetId);
                } else if (latestCompletedJob.resultMistakeId) {
                  onOpenMistake(latestCompletedJob.resultMistakeId);
                }
              }}
              className="px-2.5 py-1 rounded-full bg-emerald-600 text-white text-[11px] font-semibold hover:bg-emerald-700 transition"
            >
              {latestCompletedJob.taskKind === 'variant' ? '查看试卷' : '去查看'}
            </button>
          )}
          <span className="inline-flex items-center gap-1 px-2.5 py-1 rounded-full bg-black/5 dark:bg-white/10 text-[11px] font-semibold">
            队列 ({summary.total})
            <ChevronDown size={13} />
          </span>
          {summary.activeCount === 0 && summary.waitingCount === 0 && (
            <button
              type="button"
              title="清空已结束队列"
              onClick={(e) => {
                e.stopPropagation();
                onClearFinished();
              }}
              className="p-1.5 rounded-full hover:bg-black/10 dark:hover:bg-white/15 transition opacity-70 hover:opacity-100"
            >
              <X size={14} />
            </button>
          )}
        </div>
      </div>
    );
  };

  const renderFallbackTaskBanner = () => {
    if (!fallbackTask || fallbackTask.status === 'idle') return null;
    const toneCls =
      fallbackTask.status === 'running'
        ? 'bg-sky-50 dark:bg-sky-950/40 border-sky-200 dark:border-sky-800 text-sky-900 dark:text-sky-100'
        : fallbackTask.status === 'success'
        ? 'bg-emerald-50 dark:bg-emerald-950/40 border-emerald-200 dark:border-emerald-800 text-emerald-900 dark:text-emerald-100'
        : 'bg-rose-50 dark:bg-rose-950/40 border-rose-200 dark:border-rose-800 text-rose-900 dark:text-rose-100';

    const elapsedSec =
      fallbackTask.status === 'running' && fallbackTask.startedAt
        ? Math.max(0, Math.floor((now - fallbackTask.startedAt) / 1000))
        : null;

    return (
      <div className={`mt-2 rounded-2xl border px-3.5 py-2.5 flex items-start justify-between gap-3 ${toneCls}`}>
        <div className="flex items-start gap-2.5 min-w-0">
          {fallbackTask.status === 'running' && <Loader2 size={16} className="animate-spin mt-0.5 shrink-0" />}
          {fallbackTask.status === 'success' && <CheckCircle2 size={16} className="mt-0.5 shrink-0" />}
          {fallbackTask.status === 'error' && <AlertTriangle size={16} className="mt-0.5 shrink-0" />}
          <div className="min-w-0">
            <div className="flex items-center gap-2 flex-wrap">
              <span className="text-xs font-bold">{fallbackTask.title}</span>
              {elapsedSec !== null && (
                <span className="text-[11px] font-mono opacity-80">已耗时 {elapsedSec}s</span>
              )}
            </div>
            <div className="text-[11px] opacity-85 mt-0.5 break-words">{fallbackTask.detail}</div>
          </div>
        </div>
        <div className="flex items-center gap-1.5 shrink-0">
          {fallbackTask.status === 'success' && fallbackTask.actionTab && onNavigateTab && (
            <button
              type="button"
              onClick={() => onNavigateTab(fallbackTask.actionTab!)}
              className="px-2.5 py-1 rounded-full bg-emerald-600 text-white text-[11px] font-semibold"
            >
              去查看
            </button>
          )}
          {fallbackTask.status !== 'running' && (
            <button
              type="button"
              onClick={onDismissFallbackTask}
              className="p-1 rounded-full hover:bg-black/10 dark:hover:bg-white/10"
            >
              <X size={14} />
            </button>
          )}
        </div>
      </div>
    );
  };

  const renderJobCard = (
    job: AnalysisQueueJob,
    opts?: { queuedIdx?: number; waitingIdx?: number },
  ) => {
    const isVariant = job.taskKind === 'variant';
    const waitingIdx = opts?.waitingIdx;
    const queuedIdx = opts?.queuedIdx;
    const isWaiting = job.status === 'waiting' && typeof waitingIdx === 'number';
    const isQueued = job.status === 'queued' && typeof queuedIdx === 'number';
    const isRunning = job.status === 'running';
    const isReorderable = isWaiting || isQueued;
    const activeIndex = isWaiting ? waitingIdx : isQueued ? queuedIdx : undefined;
    const totalInSection = isWaiting ? waitingJobs.length : queuedJobs.length;
    const isDraggingThis =
      (isWaiting && draggingKind === 'waiting' && draggingIdx === waitingIdx) ||
      (isQueued && draggingKind === 'queued' && draggingIdx === queuedIdx);
    const isHoverTarget =
      ((isWaiting && draggingKind === 'waiting' && hoverIdx === waitingIdx) ||
        (isQueued && draggingKind === 'queued' && hoverIdx === queuedIdx)) &&
      draggingIdx !== null &&
      draggingIdx !== activeIndex;

    const statusBadge =
      job.status === 'running'
        ? {
            text: isVariant ? '改编中' : '解析中',
            cls: 'bg-sky-100 text-sky-700 dark:bg-sky-900/60 dark:text-sky-300',
          }
        : job.status === 'waiting'
        ? {
            text: `待发送 #${(waitingIdx ?? 0) + 1}`,
            cls: 'bg-indigo-100 text-indigo-700 dark:bg-indigo-900/55 dark:text-indigo-300',
          }
        : job.status === 'queued'
        ? { text: `排队 #${(queuedIdx ?? 0) + 1}`, cls: 'bg-amber-100 text-amber-800 dark:bg-amber-900/50 dark:text-amber-300' }
        : job.status === 'completed'
        ? { text: '已完成', cls: 'bg-emerald-100 text-emerald-700 dark:bg-emerald-900/50 dark:text-emerald-300' }
        : job.status === 'cancelled'
        ? { text: '已取消', cls: 'bg-slate-200 text-slate-600 dark:bg-slate-800 dark:text-slate-400' }
        : {
            text: isVariant ? '改编失败' : '解析失败',
            cls: 'bg-rose-100 text-rose-700 dark:bg-rose-900/50 dark:text-rose-300',
          };

    const headlineParts = [
      job.modelLabel,
      job.effortLabel ? `${job.effortLabel}` : null,
      getJobDurationLabel(job, now),
    ].filter(Boolean);

    return (
      <div
        key={job.id}
        data-waiting-index={isWaiting ? waitingIdx : undefined}
        data-queued-index={isQueued ? queuedIdx : undefined}
        className={`rounded-2xl border p-3.5 transition-[transform,opacity,border-color,background-color] ${
          isDraggingThis
            ? 'opacity-60 scale-[0.99] border-sky-400 dark:border-sky-500 bg-sky-50/70 dark:bg-sky-950/30 shadow-md'
            : isHoverTarget
            ? 'border-sky-500 ring-2 ring-sky-400/50 bg-sky-50/40 dark:bg-sky-950/20'
            : 'border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900/80'
        }`}
      >
        <div className="flex items-start justify-between gap-2.5">
          <div className="flex items-start gap-2 min-w-0 flex-1">
            {isReorderable && (
              <button
                type="button"
                title={isWaiting ? '按住拖拽调整待发送顺序' : '按住拖拽调整排队顺序'}
                onPointerDown={(e) => startDrag(isWaiting ? 'waiting' : 'queued', activeIndex!, e)}
                className="mt-0.5 p-1 rounded-lg text-slate-400 hover:text-slate-700 dark:hover:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 cursor-grab active:cursor-grabbing touch-none shrink-0"
              >
                <GripVertical size={16} />
              </button>
            )}
            <div className="min-w-0 flex-1">
              {/* 大标题：使用模型 + 思考等级 + 耗时 */}
              <div className="flex items-center gap-1.5 flex-wrap">
                <span className="text-sm sm:text-[15px] font-bold text-slate-900 dark:text-slate-100 leading-snug">
                  {headlineParts.join(' · ')}
                </span>
              </div>
              <div className="flex items-center gap-1.5 flex-wrap mt-1">
                <span className={`px-2 py-0.5 rounded-full text-[10px] font-bold ${statusBadge.cls}`}>
                  {statusBadge.text}
                </span>
                {isVariant && (
                  <span className="px-2 py-0.5 rounded-full text-[10px] font-bold bg-violet-100 text-violet-700 dark:bg-violet-950/60 dark:text-violet-300">
                    组卷变式{job.variantMeta?.itemOrder ? ` · 第 ${job.variantMeta.itemOrder} 题` : ''}
                  </span>
                )}
                <span className="px-2 py-0.5 rounded-full text-[10px] font-medium bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-300">
                  {PROVIDER_BADGE[job.provider]}
                </span>
                {job.provider === 'antigravity' && (
                  <span className="px-2 py-0.5 rounded-full text-[10px] font-medium bg-indigo-50 dark:bg-indigo-950/50 text-indigo-600 dark:text-indigo-300">
                    消息队列 FIFO
                  </span>
                )}
              </div>
              {/* 小标题：错题题干 */}
              <div className="text-xs text-slate-600 dark:text-slate-300 mt-2 line-clamp-2 leading-relaxed">
                {getJobStemSubtitle(job)}
              </div>
              {isRunning && job.progressText && (
                <div className="flex items-center gap-1.5 text-[11px] text-sky-600 dark:text-sky-400 mt-1.5">
                  <Loader2 size={12} className="animate-spin shrink-0" />
                  <span className="truncate">{job.progressText}</span>
                </div>
              )}
              {(job.status === 'failed' || job.status === 'waiting') && job.errorMsg && (
                <div className="text-[11px] text-rose-600 dark:text-rose-400 mt-1.5 break-words bg-rose-50 dark:bg-rose-950/30 rounded-xl px-2.5 py-1.5">
                  {job.errorMsg}
                </div>
              )}
            </div>
          </div>

          {job.images[0]?.dataUrl && (
            <img
              src={job.images[0].dataUrl}
              alt="错题缩略图"
              className="w-12 h-12 rounded-xl object-cover border border-slate-200 dark:border-slate-700 shrink-0"
            />
          )}
        </div>

        {/* 操作区 */}
        <div className="flex items-center justify-between gap-2 flex-wrap mt-3 pt-2.5 border-t border-slate-100 dark:border-slate-800/80">
          {isReorderable ? (
            <div className="flex items-center gap-1">
              <button
                type="button"
                disabled={activeIndex === 0}
                onClick={() =>
                  isWaiting
                    ? onMoveWaitingJob?.(job.id, 'top')
                    : onMoveJob(job.id, 'top')
                }
                className="inline-flex items-center gap-1 px-2 py-1 rounded-xl text-[11px] font-medium bg-slate-100 dark:bg-slate-800 text-slate-700 dark:text-slate-200 disabled:opacity-35 hover:bg-slate-200 dark:hover:bg-slate-700 transition"
              >
                <ArrowUpToLine size={12} />
                置顶
              </button>
              <button
                type="button"
                disabled={activeIndex === 0}
                onClick={() =>
                  isWaiting
                    ? onMoveWaitingJob?.(job.id, 'up')
                    : onMoveJob(job.id, 'up')
                }
                className="inline-flex items-center gap-1 px-2 py-1 rounded-xl text-[11px] font-medium bg-slate-100 dark:bg-slate-800 text-slate-700 dark:text-slate-200 disabled:opacity-35 hover:bg-slate-200 dark:hover:bg-slate-700 transition"
              >
                <ChevronUp size={13} />
                上移
              </button>
              <button
                type="button"
                disabled={activeIndex === totalInSection - 1}
                onClick={() =>
                  isWaiting
                    ? onMoveWaitingJob?.(job.id, 'down')
                    : onMoveJob(job.id, 'down')
                }
                className="inline-flex items-center gap-1 px-2 py-1 rounded-xl text-[11px] font-medium bg-slate-100 dark:bg-slate-800 text-slate-700 dark:text-slate-200 disabled:opacity-35 hover:bg-slate-200 dark:hover:bg-slate-700 transition"
              >
                <ChevronDown size={13} />
                下移
              </button>
            </div>
          ) : (
            <div className="flex items-center gap-1.5 text-[11px] text-slate-400">
              <Clock size={12} />
              <span>{new Date(job.createdAt).toLocaleTimeString('zh-CN', { hour12: false })}</span>
            </div>
          )}

          <div className="flex items-center gap-1.5">
            {isWaiting && (
              <>
                <button
                  type="button"
                  onClick={() => onStartWaitingJobs?.([job.id])}
                  className="inline-flex items-center gap-1 px-2.5 py-1 rounded-xl text-[11px] font-semibold bg-indigo-600 text-white hover:bg-indigo-700 transition"
                >
                  <Send size={12} />
                  发送此题
                </button>
                <button
                  type="button"
                  onClick={() => onCancelJob(job.id)}
                  className="inline-flex items-center gap-1 px-2.5 py-1 rounded-xl text-[11px] font-semibold bg-rose-50 dark:bg-rose-950/50 text-rose-600 dark:text-rose-400 hover:bg-rose-100 dark:hover:bg-rose-900/50 transition"
                >
                  <Trash2 size={12} />
                  移除
                </button>
              </>
            )}
            {(isRunning || isQueued) && (
              <button
                type="button"
                onClick={() => onCancelJob(job.id)}
                className="inline-flex items-center gap-1 px-2.5 py-1 rounded-xl text-[11px] font-semibold bg-rose-50 dark:bg-rose-950/50 text-rose-600 dark:text-rose-400 hover:bg-rose-100 dark:hover:bg-rose-900/50 transition"
              >
                <Ban size={12} />
                {isVariant ? '取消改编' : '取消解析'}
              </button>
            )}
            {job.status === 'completed' && isVariant && job.variantMeta?.practiceSetId && onOpenPracticeSet && (
              <button
                type="button"
                onClick={() => {
                  setDrawerOpen(false);
                  onOpenPracticeSet(job.variantMeta!.practiceSetId);
                }}
                className="inline-flex items-center gap-1 px-3 py-1 rounded-xl text-[11px] font-semibold bg-emerald-600 text-white hover:bg-emerald-700 transition"
              >
                <ExternalLink size={12} />
                去查看试卷
              </button>
            )}
            {job.status === 'completed' && !isVariant && job.resultMistakeId && (
              <button
                type="button"
                onClick={() => {
                  setDrawerOpen(false);
                  onOpenMistake(job.resultMistakeId!);
                }}
                className="inline-flex items-center gap-1 px-3 py-1 rounded-xl text-[11px] font-semibold bg-emerald-600 text-white hover:bg-emerald-700 transition"
              >
                <ExternalLink size={12} />
                去查看错题
              </button>
            )}
            {(job.status === 'failed' || job.status === 'cancelled') && (
              <>
                <button
                  type="button"
                  onClick={() => onRetryJob(job)}
                  className="inline-flex items-center gap-1 px-2.5 py-1 rounded-xl text-[11px] font-semibold bg-sky-600 text-white hover:bg-sky-700 transition"
                >
                  <RotateCcw size={12} />
                  重新入队
                </button>
                {job.status === 'failed' && job.provider !== 'clipboard' && (
                  <button
                    type="button"
                    onClick={() => {
                      setDrawerOpen(false);
                      onFallbackClipboardJob(job);
                    }}
                    className="inline-flex items-center gap-1 px-2.5 py-1 rounded-xl text-[11px] font-semibold bg-slate-100 dark:bg-slate-800 text-slate-700 dark:text-slate-200 hover:bg-slate-200 dark:hover:bg-slate-700 transition"
                  >
                    <ClipboardCopy size={12} />
                    改用剪贴板
                  </button>
                )}
              </>
            )}
          </div>
        </div>
      </div>
    );
  };

  const drawerModal =
    drawerMounted && typeof document !== 'undefined'
      ? createPortal(
          <div
            className={`fixed inset-0 z-[95] flex items-end sm:items-center justify-center transition-colors duration-240 ease-out ${
              drawerVisible ? 'bg-black/55' : 'bg-black/0 pointer-events-none'
            }`}
            onClick={() => setDrawerOpen(false)}
          >
            <div
              onClick={(e) => e.stopPropagation()}
              className={`w-full sm:max-w-2xl bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 rounded-t-3xl sm:rounded-3xl shadow-2xl max-h-[86vh] flex flex-col overflow-hidden safe-pb transform-gpu will-change-transform transition-[transform,opacity] duration-280 ease-[cubic-bezier(0.22,1,0.36,1)] ${
                drawerVisible
                  ? 'translate-y-0 sm:scale-100 opacity-100'
                  : 'translate-y-full sm:translate-y-4 sm:scale-95 opacity-0'
              }`}
            >
              {/* 移动端底部抽屉拖拽把手 */}
              <div className="sm:hidden pt-2.5 bg-white dark:bg-slate-900 flex justify-center">
                <div className="w-10 h-1 rounded-full bg-slate-300 dark:bg-slate-700" />
              </div>
              {/* Header */}
              <div className="px-4 sm:px-5 pt-4 pb-3 bg-white dark:bg-slate-900 border-b border-slate-200 dark:border-slate-800 flex items-center justify-between gap-3">
                <div>
                  <div className="flex items-center gap-2">
                    <h3 className="text-base font-bold text-slate-900 dark:text-slate-100">
                      {drawerHeading}
                    </h3>
                    <span className="px-2 py-0.5 rounded-full text-[11px] font-semibold bg-sky-100 dark:bg-sky-900/50 text-sky-700 dark:text-sky-300">
                      共 {summary.total} 项
                    </span>
                  </div>
                  <div className="flex items-center gap-2 flex-wrap text-[11px] text-slate-500 dark:text-slate-400 mt-1">
                    {summary.waitingCount > 0 && (
                      <>
                        <span className="text-indigo-600 dark:text-indigo-400 font-semibold">
                          待发送 {summary.waitingCount}
                        </span>
                        <span>·</span>
                      </>
                    )}
                    <span>解析中 {summary.runningCount}</span>
                    <span>·</span>
                    <span>排队 {summary.queuedCount}</span>
                    <span>·</span>
                    <span>已完成 {summary.completedCount}</span>
                    {summary.failedCount > 0 && (
                      <>
                        <span>·</span>
                        <span className="text-rose-500">失败 {summary.failedCount}</span>
                      </>
                    )}
                    {summary.cancelledCount > 0 && (
                      <>
                        <span>·</span>
                        <span>已取消 {summary.cancelledCount}</span>
                      </>
                    )}
                  </div>
                </div>
                <div className="flex items-center gap-1.5">
                  {finishedJobs.length > 0 && (
                    <button
                      type="button"
                      onClick={onClearFinished}
                      className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-xl text-xs font-medium bg-slate-100 dark:bg-slate-800 text-slate-700 dark:text-slate-200 hover:bg-slate-200 dark:hover:bg-slate-700 transition"
                    >
                      <Trash2 size={13} />
                      清空已结束
                    </button>
                  )}
                  <button
                    type="button"
                    onClick={() => setDrawerOpen(false)}
                    className="p-2 rounded-full bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-300 hover:bg-slate-200 dark:hover:bg-slate-700 transition"
                  >
                    <X size={16} />
                  </button>
                </div>
              </div>

              {/* Scrollable List */}
              <div className="flex-1 overflow-y-auto px-4 sm:px-5 py-4 space-y-4 pb-[calc(1.25rem+env(safe-area-inset-bottom,0px))]">
                {jobs.length === 0 ? (
                  <div className="py-12 text-center text-sm text-slate-400">
                    当前解析队列为空
                  </div>
                ) : (
                  <>
                    {runningJobs.length > 0 && (
                      <section className="space-y-2">
                        <div className="text-xs font-bold text-sky-600 dark:text-sky-400 px-1">
                          正在解析（{runningJobs.length}）
                        </div>
                        <div className="space-y-2.5">
                          {runningJobs.map((job) => renderJobCard(job))}
                        </div>
                      </section>
                    )}

                    {waitingJobs.length > 0 && (
                      <section className="space-y-2">
                        <div className="flex items-center justify-between gap-2 px-1 flex-wrap">
                          <span className="text-xs font-bold text-indigo-600 dark:text-indigo-400">
                            待发送暂存队列（{waitingJobs.length} · 支持拖拽或按钮调序）
                          </span>
                          <button
                            type="button"
                            onClick={() => onStartWaitingJobs?.()}
                            className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-full text-xs font-bold bg-indigo-600 text-white hover:bg-indigo-700 transition shadow-sm"
                          >
                            <Send size={13} />
                            开始发送解析 ({waitingJobs.length} 题)
                          </button>
                        </div>
                        <div className="space-y-2.5">
                          {waitingJobs.map((job, idx) => renderJobCard(job, { waitingIdx: idx }))}
                        </div>
                      </section>
                    )}

                    {queuedJobs.length > 0 && (
                      <section className="space-y-2">
                        <div className="flex items-center justify-between px-1">
                          <span className="text-xs font-bold text-amber-600 dark:text-amber-400">
                            等待解析队列（{queuedJobs.length} · 支持拖拽或按钮调序）
                          </span>
                        </div>
                        <div className="space-y-2.5">
                          {queuedJobs.map((job, idx) => renderJobCard(job, { queuedIdx: idx }))}
                        </div>
                      </section>
                    )}

                    {finishedJobs.length > 0 && (
                      <section className="space-y-2">
                        <div className="text-xs font-bold text-slate-500 dark:text-slate-400 px-1">
                          已结束记录（{finishedJobs.length}）
                        </div>
                        <div className="space-y-2.5">
                          {finishedJobs.map((job) => renderJobCard(job))}
                        </div>
                      </section>
                    )}
                  </>
                )}
              </div>
            </div>
          </div>,
          document.body,
        )
      : null;

  return (
    <>
      {renderCompactSummaryBar()}
      {renderFallbackTaskBanner()}
      {drawerModal}
    </>
  );
}
