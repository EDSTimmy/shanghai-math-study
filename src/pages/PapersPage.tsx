import React, { startTransition, useCallback, useDeferredValue, useEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import {
  FileUp,
  Search,
  Scissors,
  Trash2,
  Sparkles,
  CheckCircle2,
  AlertCircle,
  Loader2,
  Edit3,
  Save,
  Plus,
  Eye,
  EyeOff,
  ChevronDown,
  ChevronUp,
} from 'lucide-react';
import {
  KNOWLEDGE_MODULES,
  KNOWLEDGE_POINTS,
  KP_MAP,
} from '../data/shanghaiTaxonomy';
import { buildPaperSplitPrompt, SHANGHAI_EXAM_NORMS } from '../data/shanghaiRules';
import { MistakeDiagram, PaperRecord } from '../db/repository';
import { QuestionBankItem } from '../engine/irtPaperBuilder';
import {
  AiSettings,
  ClipboardTaskPacket,
  extractAndRepairJson,
  formatErrorMessage,
  getActiveModelLabel,
  normalizeKpId,
  runGeminiTask,
} from '../services/llmService';
import {
  cropFigureFromPageDataUrl,
  loadPdfMetaAndPreviews,
  RenderedPagePreview,
  uint8ArrayToBase64,
} from '../services/pdfService';
import type { GlobalTaskState } from '../App';
import { MathContent } from '../components/MathContent';
import { MathDiagram2D } from '../components/MathDiagram2D';
import { Geometry3DCanvas } from '../components/Geometry3DCanvas';
import { LazyMount } from '../components/LazyMount';
import { FlSelect } from '../components/FlSelect';
import { FigureDiagramEditor } from '../components/FigureDiagramEditor';
import { ClipboardBridgeSheet } from '../components/ClipboardBridgeSheet';
import { ZoomableImage } from '../components/ImageLightbox';
import { PrismGroupTabs } from '../components/PrismUI';

interface PapersPageProps {
  aiSettings: AiSettings;
  papers: PaperRecord[];
  questions: QuestionBankItem[];
  onSavePaper: (paper: PaperRecord, qs: QuestionBankItem[]) => Promise<void>;
  onDeletePaper: (paperId: string) => Promise<void>;
  onUpdateQuestion: (q: QuestionBankItem) => Promise<void>;
  onSwitchToClipboardMode: () => void;
  onTaskUpdate: (task: GlobalTaskState) => void;
}

interface ParsedPaperPayload {
  paper_summary?: string;
  questions: Array<{
    q_num?: string;
    q_type?: 'fill_blank' | 'single_choice' | 'solution';
    stem_latex: string;
    options?: string[];
    primary_kp_id?: string;
    secondary_kp_ids?: string[];
    thought_tags?: string[];
    difficulty?: number;
    figures?: Array<{ page?: number; bbox_norm?: [number, number, number, number]; caption?: string }>;
    diagram?: MistakeDiagram;
    reference_answer?: string;
  }>;
}

export const PAPER_PAGE_BATCH_SIZE = 16;

export function countQuestionsByPaper(
  questions: ReadonlyArray<Pick<QuestionBankItem, 'paperId'>>,
): Record<string, number> {
  const counts: Record<string, number> = {};
  for (const q of questions) {
    counts[q.paperId] = (counts[q.paperId] ?? 0) + 1;
  }
  return counts;
}

export function sliceVisibleQuestions<T>(
  items: readonly T[],
  visibleCount: number,
): { visible: T[]; remaining: number } {
  const safeCount = Math.max(0, visibleCount);
  const visible = items.slice(0, safeCount);
  return {
    visible,
    remaining: Math.max(0, items.length - visible.length),
  };
}

interface PaperQuestionCardProps {
  q: QuestionBankItem;
  onEdit: (q: QuestionBankItem) => void;
}

const PaperQuestionCard = React.memo<PaperQuestionCardProps>(({ q, onEdit }) => {
  const kp = KP_MAP[q.primaryKpId];
  const [showAnswer, setShowAnswer] = useState(false);

  useEffect(() => {
    setShowAnswer(false);
  }, [q.id]);

  return (
    <div className="fl-card fl-paper-card p-4 space-y-2.5">
      <div className="flex items-start justify-between gap-2">
        <div className="flex flex-wrap items-center gap-1.5">
          <span className="px-2.5 py-0.5 rounded-full bg-primaryContainer text-onPrimaryContainer text-xs font-bold border border-primary/40">
            第 {q.qNum} 题
          </span>
          <span className="px-2.5 py-0.5 rounded-full bg-secondaryContainer text-onSecondaryContainer text-xs font-medium">
            {q.primaryKpId} {kp?.name}
          </span>
          <span className="px-2 py-0.5 rounded-full bg-surfaceContainerHigh text-[11px] text-onSurfaceVariant">
            难度 {q.difficulty}/5
          </span>
        </div>
        <button
          type="button"
          onClick={() => onEdit(q)}
          className="px-2.5 py-1 rounded-xl bg-surfaceContainerHigh hover:bg-primaryContainer text-onSurfaceVariant hover:text-onPrimaryContainer text-xs inline-flex items-center gap-1"
          title="编辑题干 / 配图 / 矢量渲染"
        >
          <Edit3 className="w-3.5 h-3.5" /> 编辑/配图
        </button>
      </div>

      <MathContent text={q.stemLatex} />

      {q.options.length > 0 && (
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-1 pl-1">
          {q.options.map((opt, idx) => (
            <MathContent key={idx} text={opt} className="text-xs" />
          ))}
        </div>
      )}

      {q.figures.map(
        (fig, idx) =>
          fig.dataUrl && (
            <ZoomableImage
              key={idx}
              src={fig.dataUrl}
              alt={fig.caption || '原题插图'}
              className="max-h-48 rounded-2xl border border-outlineVariant/50 bg-white block"
            />
          ),
      )}

      {q.diagram?.kind === '2d' && q.diagram.spec_2d && (
        <LazyMount minHeight={260} placeholderLabel="正在按需渲染 2D 矢量图解...">
          <MathDiagram2D spec={q.diagram.spec_2d} height={220} />
        </LazyMount>
      )}
      {q.diagram?.kind === '3d' && q.diagram.spec_3d && (
        <LazyMount minHeight={280} placeholderLabel="正在按需渲染 3D 立体几何...">
          <Geometry3DCanvas spec={q.diagram.spec_3d} height={240} />
        </LazyMount>
      )}

      {q.referenceAnswer && (
        <div className="rounded-2xl bg-surfaceContainerLowest/80 border border-outlineVariant/40 overflow-hidden">
          <button
            type="button"
            onClick={() => setShowAnswer((v) => !v)}
            aria-expanded={showAnswer}
            className="w-full px-3 py-2 flex items-center justify-between gap-2 text-xs hover:bg-[rgb(var(--fl-block-bg))] transition-colors duration-200 fl-pressable"
          >
            <span className="inline-flex items-center gap-1.5 font-semibold text-onSurface">
              {showAnswer ? (
                <EyeOff className="w-3.5 h-3.5 text-primary shrink-0" />
              ) : (
                <Eye className="w-3.5 h-3.5 text-primary shrink-0" />
              )}
              <span>{showAnswer ? '参考答案' : '参考答案已隐藏'}</span>
            </span>
            <span className="inline-flex items-center gap-1 text-[11px] font-semibold text-primary">
              <span>{showAnswer ? '收起答案' : '展开答案'}</span>
              {showAnswer ? (
                <ChevronUp className="w-3.5 h-3.5" />
              ) : (
                <ChevronDown className="w-3.5 h-3.5" />
              )}
            </span>
          </button>
          <div
            className={`grid transition-[grid-template-rows,opacity] duration-220 ease-[cubic-bezier(0.22,1,0.36,1)] ${
              showAnswer ? 'grid-rows-[1fr] opacity-100' : 'grid-rows-[0fr] opacity-0'
            }`}
          >
            <div className="overflow-hidden min-h-0">
              {showAnswer && (
                <div className="px-3 pb-2.5 pt-2 border-t border-outlineVariant/35 text-xs flex items-start gap-1.5 animate-fade-in">
                  <CheckCircle2 className="w-3.5 h-3.5 text-emerald-400 shrink-0 mt-0.5" />
                  <MathContent text={`参考答案：${q.referenceAnswer}`} className="text-xs" />
                </div>
              )}
            </div>
          </div>
        </div>
      )}
    </div>
  );
});

const PapersPageInner: React.FC<PapersPageProps> = ({
  aiSettings,
  papers,
  questions,
  onSavePaper,
  onDeletePaper,
  onUpdateQuestion,
  onSwitchToClipboardMode,
  onTaskUpdate,
}) => {
  const [selectedModule, setSelectedModule] = useState<string>('ALL');
  const [searchText, setSearchText] = useState('');
  const deferredSearchText = useDeferredValue(searchText);
  const [selectedPaperId, setSelectedPaperId] = useState<string>('ALL');
  const [visibleCount, setVisibleCount] = useState<number>(PAPER_PAGE_BATCH_SIZE);
  const loadMoreRef = useRef<HTMLDivElement | null>(null);

  const [pendingTitle, setPendingTitle] = useState('');
  const [pendingDistrict, setPendingDistrict] = useState('上海区县模考');
  const [pendingPdfBytes, setPendingPdfBytes] = useState<Uint8Array | null>(null);
  const [pendingPages, setPendingPages] = useState<RenderedPagePreview[]>([]);
  const [pageCount, setPageCount] = useState(0);

  const [busyMsg, setBusyMsg] = useState('');
  const [errorMsg, setErrorMsg] = useState('');
  const [rateLimited, setRateLimited] = useState(false);

  const [clipboardPacket, setClipboardPacket] = useState<ClipboardTaskPacket | null>(null);
  const [editingQ, setEditingQ] = useState<QuestionBankItem | null>(null);

  const handleFileChange = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    setErrorMsg('');
    setRateLimited(false);
    setBusyMsg('正在解析 PDF 页面与生成轻量预览图...');
    try {
      const buf = new Uint8Array(await file.arrayBuffer());
      const { pageCount: count, pages } = await loadPdfMetaAndPreviews(buf, 8, 1.6);
      setPendingPdfBytes(buf);
      setPendingPages(pages);
      setPageCount(count);
      setPendingTitle(file.name.replace(/\.pdf$/i, ''));
      setBusyMsg('');
    } catch (err) {
      setBusyMsg('');
      setErrorMsg(`读取 PDF 失败: ${formatErrorMessage(err)}`);
    }
  };

  const ingestParsedResult = async (parsed: ParsedPaperPayload) => {
    const now = Date.now();
    const paperId = `paper_${now}`;
    const title = pendingTitle.trim() || '未命名上海数学试卷';

    const newPaper: PaperRecord = {
      id: paperId,
      title,
      sourceDistrict: pendingDistrict.trim() || '上海模拟',
      year: new Date().getFullYear(),
      pageCount: pageCount || pendingPages.length || 1,
      summary: parsed.paper_summary || '已完成整卷切分与上海考纲 64 考点归类',
      createdAt: now,
    };

    const builtQuestions: QuestionBankItem[] = [];
    for (let i = 0; i < (parsed.questions ?? []).length; i++) {
      const rawQ = parsed.questions[i];
      const crops: Array<{ page: number; dataUrl?: string; caption?: string }> = [];

      for (const fig of rawQ.figures ?? []) {
        const pNum = Math.max(1, fig.page ?? 1);
        const pageObj = pendingPages.find((p) => p.pageNumber === pNum);
        if (pageObj && Array.isArray(fig.bbox_norm) && fig.bbox_norm.length === 4) {
          const dataUrl = await cropFigureFromPageDataUrl(pageObj.dataUrl, fig.bbox_norm);
          crops.push({ page: pNum, dataUrl, caption: fig.caption || '原题插图' });
        }
      }

      builtQuestions.push({
        id: `q_${now}_${i + 1}`,
        paperId,
        paperTitle: title,
        qNum: String(rawQ.q_num || i + 1),
        qType: rawQ.q_type || 'solution',
        stemLatex: rawQ.stem_latex,
        options: Array.isArray(rawQ.options) ? rawQ.options : [],
        primaryKpId: normalizeKpId(rawQ.primary_kp_id),
        secondaryKpIds: (rawQ.secondary_kp_ids ?? []).map((id) => normalizeKpId(id)),
        thoughtTags: Array.isArray(rawQ.thought_tags) ? rawQ.thought_tags : [],
        difficulty: Math.min(5, Math.max(1, Number(rawQ.difficulty || 3))),
        figures: crops,
        diagram: rawQ.diagram ?? null,
        referenceAnswer: rawQ.reference_answer || '',
      });
    }

    if (builtQuestions.length === 0) {
      throw new Error('未能从返回结果中提取到任何题目，请检查 PDF 或 JSON 格式。');
    }

    await onSavePaper(newPaper, builtQuestions);
    setPendingPdfBytes(null);
    setPendingPages([]);
    setPendingTitle('');
    onTaskUpdate({
      status: 'success',
      title: `试卷切分入库完成（共 ${builtQuestions.length} 题）`,
      detail: `《${title}》已完成上海 64 考点归类与配图裁切，可在「试卷库」查看并用于科学组卷。`,
      actionTab: 'papers',
    });
  };

  const handleStartSplit = async (forceClipboard = false) => {
    if (!pendingPdfBytes) return;
    setErrorMsg('');
    setRateLimited(false);

    const promptText = buildPaperSplitPrompt(pendingTitle || '上海数学试卷', pageCount || 1);
    const useClipboard = forceClipboard || aiSettings.mode === 'clipboard';

    if (useClipboard) {
      setClipboardPacket({
        title: `切分试卷：《${pendingTitle || '未命名试卷'}》`,
        promptText,
        attachmentHint:
          '请先点「一键复制 Prompt」，再把刚才上传的 PDF 文件（或导出的试卷图片）一起拖入网页版/App 版 Gemini 发送。',
      });
      return;
    }

    const startMsg = `正在调用 ${getActiveModelLabel(aiSettings)} 整卷视觉切题与上海考点归类（仅需 1 次 API 请求）...`;
    setBusyMsg(startMsg);
    onTaskUpdate({
      status: 'running',
      title: `切分试卷：《${pendingTitle || '未命名试卷'}》`,
      detail: startMsg,
      startedAt: Date.now(),
    });
    try {
      const pdfB64 = uint8ArrayToBase64(pendingPdfBytes);
      const { data } = await runGeminiTask<ParsedPaperPayload>({
        settings: aiSettings,
        promptText,
        systemInstruction: SHANGHAI_EXAM_NORMS,
        mediaBlocks: [
          {
            type: 'document',
            data: pdfB64,
            mime_type: 'application/pdf',
          },
        ],
      });
      setBusyMsg('正在按高精度坐标自动裁切原题配图并写入 SQLite...');
      await ingestParsedResult(data);
      setBusyMsg('');
    } catch (err) {
      setBusyMsg('');
      const msg = formatErrorMessage(err);
      const isLimit = msg.startsWith('RATE_LIMITED:');
      if (isLimit) {
        setRateLimited(true);
      }
      setErrorMsg(msg);
      onTaskUpdate({
        status: 'error',
        title: '试卷切分未能完成',
        detail: msg,
        rateLimited: isLimit,
        onFallbackClipboard: () => void handleStartSplit(true),
      });
    }
  };

  const handleCreateManualQuestion = () => {
    const now = Date.now();
    const targetPaperId = selectedPaperId !== 'ALL' ? selectedPaperId : papers[0]?.id || 'manual_bank';
    setEditingQ({
      id: `q_manual_${now}`,
      paperId: targetPaperId,
      paperTitle: papers.find((p) => p.id === targetPaperId)?.title || '手动录入题库',
      qNum: String(questions.length + 1),
      qType: 'solution',
      stemLatex: '',
      options: [],
      primaryKpId: 'M03.02',
      secondaryKpIds: [],
      thoughtTags: ['数形结合'],
      difficulty: 3,
      figures: [],
      diagram: null,
      referenceAnswer: '',
    });
  };

  const paperCountMap = useMemo(() => countQuestionsByPaper(questions), [questions]);

  const paperTabItems = useMemo(
    () => [
      { id: 'ALL', label: '全部试卷', count: questions.length },
      ...papers.map((p) => ({
        id: p.id,
        label: p.title,
        count: paperCountMap[p.id] ?? 0,
      })),
    ],
    [papers, questions.length, paperCountMap],
  );

  const filteredQuestions = useMemo(() => {
    const kw = deferredSearchText.trim().toLowerCase();
    return questions.filter((q) => {
      if (selectedPaperId !== 'ALL' && q.paperId !== selectedPaperId) return false;
      const kp = KP_MAP[q.primaryKpId];
      if (selectedModule !== 'ALL' && kp?.moduleId !== selectedModule) return false;
      if (kw) {
        const hit =
          q.stemLatex.toLowerCase().includes(kw) ||
          (kp?.name.toLowerCase().includes(kw) ?? false) ||
          q.primaryKpId.toLowerCase().includes(kw);
        if (!hit) return false;
      }
      return true;
    });
  }, [questions, selectedPaperId, selectedModule, deferredSearchText]);

  // 切换试卷 / 模块 / 关键词时立刻回退首屏批次，保持 <30ms 响应
  useEffect(() => {
    setVisibleCount(PAPER_PAGE_BATCH_SIZE);
  }, [selectedPaperId, selectedModule, deferredSearchText]);

  const { visible: visibleQuestions, remaining: remainingCount } = useMemo(
    () => sliceVisibleQuestions(filteredQuestions, visibleCount),
    [filteredQuestions, visibleCount],
  );

  // 滚至列表底部缓冲区时自动追加下一批题目
  useEffect(() => {
    if (remainingCount <= 0) return;
    const sentinel = loadMoreRef.current;
    if (!sentinel || typeof IntersectionObserver === 'undefined') return;
    const io = new IntersectionObserver(
      (entries) => {
        if (entries.some((e) => e.isIntersecting)) {
          startTransition(() => {
            setVisibleCount((prev) => prev + PAPER_PAGE_BATCH_SIZE);
          });
        }
      },
      { rootMargin: '360px 0px' },
    );
    io.observe(sentinel);
    return () => io.disconnect();
  }, [remainingCount, visibleQuestions.length]);

  const handleEditQuestion = useCallback((q: QuestionBankItem) => {
    setEditingQ(structuredClone(q));
  }, []);

  const handleSelectPaper = useCallback((id: string) => {
    startTransition(() => setSelectedPaperId(id));
  }, []);

  const handleSelectModule = useCallback((val: string) => {
    startTransition(() => setSelectedModule(val));
  }, []);

  return (
    <div className="space-y-4 pb-6">
      {/* 导入区 */}
      <div className="fl-card p-5 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <h2 className="text-base font-bold flex items-center gap-2">
              <Scissors className="w-4 h-4 text-primary" />
              功能一：PDF 试卷智能切题与上海考纲归类
            </h2>
            <p className="text-xs text-onSurfaceVariant mt-0.5">
              整份 PDF 仅耗 1 次多模态请求（兼容 Free Tier），自动识别 LaTeX、裁切配图并支持 2D/3D 矢量渲染。
            </p>
          </div>
          <div className="flex flex-wrap gap-2">
            <button
              type="button"
              onClick={handleCreateManualQuestion}
              className="px-3.5 py-2 rounded-full bg-secondaryContainer text-onSecondaryContainer text-xs font-semibold inline-flex items-center gap-1.5 fl-pressable"
            >
              <Plus className="w-4 h-4" /> 手动录题
            </button>
            <label className="px-4 py-2 rounded-full bg-primary text-onPrimary text-xs sm:text-sm font-semibold inline-flex items-center gap-2 cursor-pointer fl-pressable">
              <FileUp className="w-4 h-4" /> 选择试卷 PDF
              <input type="file" accept="application/pdf" className="hidden" onChange={handleFileChange} />
            </label>
          </div>
        </div>

        {pendingPages.length > 0 && (
          <div className="rounded-2xl bg-surfaceContainer p-4 space-y-3 border border-outlineVariant/60">
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div>
                <label className="text-xs font-medium text-onSurfaceVariant">试卷名称</label>
                <input
                  value={pendingTitle}
                  onChange={(e) => setPendingTitle(e.target.value)}
                  className="mt-1 w-full rounded-xl bg-surfaceContainerLowest px-3 py-2 text-sm border border-outlineVariant/60 focus:outline-none focus:border-primary"
                />
              </div>
              <div>
                <label className="text-xs font-medium text-onSurfaceVariant">来源区县 / 考试性质</label>
                <input
                  value={pendingDistrict}
                  onChange={(e) => setPendingDistrict(e.target.value)}
                  className="mt-1 w-full rounded-xl bg-surfaceContainerLowest px-3 py-2 text-sm border border-outlineVariant/60 focus:outline-none focus:border-primary"
                />
              </div>
            </div>

            <div className="flex gap-2 overflow-x-auto pb-1">
              {pendingPages.map((p) => (
                <div key={p.pageNumber} className="shrink-0 w-24 rounded-xl overflow-hidden border border-outlineVariant/50 bg-white">
                  <img src={p.dataUrl} alt={`第${p.pageNumber}页`} className="w-full h-32 object-cover" />
                  <div className="text-[10px] text-center py-0.5 text-zinc-700">第 {p.pageNumber} 页</div>
                </div>
              ))}
            </div>

            <div className="flex flex-wrap items-center justify-between gap-2">
              <span className="text-xs text-onSurfaceVariant">
                共 {pageCount} 页 · 当前 AI 通道：
                <strong className="text-primary ml-1">
                  {getActiveModelLabel(aiSettings)}
                </strong>
              </span>
              <div className="flex gap-2">
                <button
                  type="button"
                  onClick={() => handleStartSplit(true)}
                  className="px-3.5 py-2 rounded-2xl bg-secondaryContainer text-onSecondaryContainer text-xs font-semibold"
                >
                  用剪贴板桥接切分
                </button>
                <button
                  type="button"
                  disabled={Boolean(busyMsg)}
                  onClick={() => handleStartSplit(false)}
                  className="px-4 py-2 rounded-2xl bg-primary text-onPrimary text-xs font-semibold inline-flex items-center gap-1.5 disabled:opacity-50"
                >
                  <Sparkles className="w-3.5 h-3.5" /> 开始智能切分入库
                </button>
              </div>
            </div>
          </div>
        )}

        {busyMsg && (
          <div className="rounded-2xl bg-primaryContainer text-onPrimaryContainer p-3 text-xs flex items-center gap-2 border border-primary/50">
            <Loader2 className="w-4 h-4 animate-spin shrink-0" />
            <span>{busyMsg}</span>
          </div>
        )}

        {errorMsg && (
          <div className="rounded-2xl bg-errorContainer text-onErrorContainer p-3 text-xs space-y-2 border border-error/50">
            <div className="flex items-start gap-2">
              <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" />
              <span>{errorMsg}</span>
            </div>
            {rateLimited && (
              <button
                type="button"
                onClick={() => {
                  onSwitchToClipboardMode();
                  handleStartSplit(true);
                }}
                className="px-3 py-1.5 rounded-xl bg-surface text-onSurface font-semibold"
              >
                立即转入剪贴板桥接模式继续此试卷
              </button>
            )}
          </div>
        )}
      </div>

      {/* 已收录试卷 Tabs（FlClash group_tabs 实心胶囊风格） */}
      {papers.length > 0 && (
        <div className="flex items-center gap-2 overflow-x-auto pb-1">
          <PrismGroupTabs
            items={paperTabItems}
            activeId={selectedPaperId}
            onSelect={handleSelectPaper}
          />
          {selectedPaperId !== 'ALL' && (
            <button
              type="button"
              onClick={() => {
                const delId = selectedPaperId;
                setSelectedPaperId('ALL');
                void onDeletePaper(delId);
              }}
              className="shrink-0 px-3 py-1.5 rounded-full bg-errorContainer text-onErrorContainer text-xs font-semibold inline-flex items-center gap-1 fl-pressable"
              title="删除当前选中试卷"
            >
              <Trash2 className="w-3.5 h-3.5" /> 删卷
            </button>
          )}
        </div>
      )}

      {/* 筛选检索栏 */}
      <div className="flex flex-col sm:flex-row gap-2.5">
        <div className="relative flex-1">
          <Search className="w-4 h-4 text-onSurfaceVariant absolute left-3.5 top-1/2 -translate-y-1/2" />
          <input
            value={searchText}
            onChange={(e) => setSearchText(e.target.value)}
            placeholder="按题干关键词、考点 ID（如 M09.07）或知识点名称检索..."
            className="w-full rounded-2xl bg-surfaceContainerLow border border-outlineVariant/60 pl-10 pr-4 py-2.5 text-sm focus:outline-none focus:border-primary"
          />
        </div>
        <FlSelect
          value={selectedModule}
          onChange={handleSelectModule}
          className="sm:w-64"
          options={[
            { value: 'ALL', label: '全部 14 大模块' },
            ...KNOWLEDGE_MODULES.map((m) => ({
              value: m.id,
              label: `${m.id} ${m.name}`,
              hint: m.textbook,
            })),
          ]}
        />
      </div>

      {/* 题目列表（分批增量渲染 + 自动触底续载 + 视口懒加载矢量图解） */}
      {filteredQuestions.length === 0 ? (
        <div className="fl-card p-8 text-center text-sm text-onSurfaceVariant">
          暂无匹配的试卷题目。请先上传试卷 PDF，或在「概览 / 设置」一键导入上海高考样例题库。
        </div>
      ) : (
        <div className="space-y-3.5">
          <div className="flex items-center justify-between text-xs text-onSurfaceVariant px-1">
            <span className="tabular-nums">
              已显示 {visibleQuestions.length} / {filteredQuestions.length} 题
            </span>
            {remainingCount > 0 && (
              <span className="text-[11px]">下滑自动续载，或点击下方一键展开</span>
            )}
          </div>
          <div className="grid grid-cols-1 xl:grid-cols-2 gap-3.5">
            {visibleQuestions.map((q) => (
              <PaperQuestionCard key={q.id} q={q} onEdit={handleEditQuestion} />
            ))}
          </div>

          {remainingCount > 0 && (
            <div ref={loadMoreRef} className="pt-2 pb-4 flex flex-wrap items-center justify-center gap-2.5">
              <button
                type="button"
                onClick={() =>
                  startTransition(() => setVisibleCount((prev) => prev + PAPER_PAGE_BATCH_SIZE))
                }
                className="px-4 py-2 rounded-full bg-primaryContainer text-onPrimaryContainer text-xs font-semibold fl-pressable"
              >
                继续加载 {Math.min(PAPER_PAGE_BATCH_SIZE, remainingCount)} 题（剩余 {remainingCount} 题）
              </button>
              <button
                type="button"
                onClick={() =>
                  startTransition(() => setVisibleCount(filteredQuestions.length))
                }
                className="px-4 py-2 rounded-full bg-[rgb(var(--fl-block-bg))] text-onSurfaceVariant hover:text-onSurface text-xs font-medium fl-pressable"
              >
                展开全部 {filteredQuestions.length} 题
              </button>
            </div>
          )}
        </div>
      )}

      {/* 校对/配图/矢量渲染宽屏弹窗 */}
      {editingQ &&
        typeof document !== 'undefined' &&
        createPortal(
          <div className="fixed inset-0 z-[100] flex items-center justify-center bg-black/65 p-3 sm:p-5">
            <div className="w-full max-w-4xl rounded-3xl bg-surfaceContainerLow border border-outlineVariant/70 p-5 space-y-4 max-h-[92vh] overflow-y-auto shadow-2xl">
            <div className="flex items-center justify-between">
              <h3 className="text-base font-bold">编辑题目 #{editingQ.qNum}（支持题干、图片与 2D/3D 矢量渲染）</h3>
              <span className="text-xs text-onSurfaceVariant">题号 / 难度微调</span>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-12 gap-3">
              <div className="sm:col-span-2">
                <label className="text-xs text-onSurfaceVariant">题号</label>
                <input
                  value={editingQ.qNum}
                  onChange={(e) => setEditingQ({ ...editingQ, qNum: e.target.value })}
                  className="mt-1 w-full rounded-2xl bg-surfaceContainerLowest px-3 py-2.5 text-sm border border-outlineVariant/60"
                />
              </div>
              <div className="sm:col-span-7">
                <label className="text-xs text-onSurfaceVariant">主考察知识点（上海 64 考点字典 · 支持搜索）</label>
                <div className="mt-1">
                  <FlSelect
                    searchable
                    value={editingQ.primaryKpId}
                    onChange={(val) => setEditingQ({ ...editingQ, primaryKpId: val })}
                    options={KNOWLEDGE_POINTS.map((kp) => ({
                      value: kp.id,
                      label: `${kp.id} ${kp.name}`,
                      hint: kp.description,
                    }))}
                  />
                </div>
              </div>
              <div className="sm:col-span-3">
                <label className="text-xs text-onSurfaceVariant">难度 (1-5)</label>
                <div className="mt-1">
                  <FlSelect
                    value={String(editingQ.difficulty)}
                    onChange={(val) => setEditingQ({ ...editingQ, difficulty: Number(val) })}
                    options={[1, 2, 3, 4, 5].map((d) => ({
                      value: String(d),
                      label: `难度 ${d} / 5`,
                    }))}
                  />
                </div>
              </div>
            </div>

            <div>
              <label className="text-xs text-onSurfaceVariant">题干内容（支持 Markdown + LaTeX）</label>
              <textarea
                rows={4}
                value={editingQ.stemLatex}
                onChange={(e) => setEditingQ({ ...editingQ, stemLatex: e.target.value })}
                className="mt-1 w-full rounded-2xl bg-surfaceContainerLowest p-3 text-xs font-mono border border-outlineVariant/60 focus:outline-none focus:border-primary"
              />
            </div>

            <div>
              <label className="text-xs font-medium text-primary block mb-1.5">
                配图与精确矢量渲染编辑器（图片上传 / 剪贴板粘贴 / 2D SVG / 3D 立体几何 / AI 自动出图）
              </label>
              <FigureDiagramEditor
                stemLatex={editingQ.stemLatex}
                aiSettings={aiSettings}
                figures={editingQ.figures}
                diagram={editingQ.diagram ?? null}
                onChangeFigures={(next) => setEditingQ({ ...editingQ, figures: next })}
                onChangeDiagram={(next) => setEditingQ({ ...editingQ, diagram: next })}
              />
            </div>

            <div>
              <label className="text-xs text-onSurfaceVariant">参考答案</label>
              <input
                value={editingQ.referenceAnswer || ''}
                onChange={(e) => setEditingQ({ ...editingQ, referenceAnswer: e.target.value })}
                className="mt-1 w-full rounded-2xl bg-surfaceContainerLowest px-3 py-2.5 text-xs font-mono border border-outlineVariant/60"
              />
            </div>

            <div className="flex justify-end gap-2 pt-2">
              <button
                type="button"
                onClick={() => setEditingQ(null)}
                className="px-4 py-2 rounded-2xl bg-surfaceContainerHigh text-sm"
              >
                取消
              </button>
              <button
                type="button"
                onClick={async () => {
                  await onUpdateQuestion(editingQ);
                  setEditingQ(null);
                }}
                className="px-5 py-2 rounded-2xl bg-primary text-onPrimary text-sm font-semibold inline-flex items-center gap-1.5"
              >
                <Save className="w-4 h-4" /> 保存修改
              </button>
            </div>
          </div>
        </div>,
          document.body,
        )}

      <ClipboardBridgeSheet
        open={Boolean(clipboardPacket)}
        packet={clipboardPacket}
        onClose={() => setClipboardPacket(null)}
        onSubmitJsonText={async (raw) => {
          const parsed = extractAndRepairJson<ParsedPaperPayload>(raw);
          await ingestParsedResult(parsed);
        }}
      />
    </div>
  );
};

export const PapersPage = React.memo(PapersPageInner);
