import React, { useEffect, useMemo, useRef, useState } from 'react';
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
} from 'lucide-react';
import {
  ERROR_CAUSES,
  KNOWLEDGE_MODULES,
  KP_MAP,
} from '../data/shanghaiTaxonomy';
import {
  buildVariantGeneratePrompt,
  buildVariantVerifyPrompt,
  SHANGHAI_EXAM_NORMS,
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
  formatErrorMessage,
  formatSelectionSummary,
  resolveVariantAdaptConfig,
  runVariantAdaptTask,
} from '../services/llmService';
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
  onSavePracticeSet: (ps: PracticeSetRecord) => Promise<void>;
  onOpenSettings?: () => void;
}

interface VariantGenPayload {
  variant_stem_latex: string;
  q_type?: 'fill_blank' | 'single_choice' | 'solution';
  options?: string[];
  solution_md: string;
  final_answer: string;
  math_check_expr?: string;
}

interface VariantVerifyPayload {
  is_well_posed: boolean;
  independent_answer: string;
  matches_claimed: boolean;
  issues?: string;
}

const PracticePageInner: React.FC<PracticePageProps> = ({
  aiSettings,
  profile,
  questions,
  mistakes,
  practiceSets,
  onSavePracticeSet,
  onOpenSettings,
}) => {
  const variantCfg = useMemo(() => resolveVariantAdaptConfig(aiSettings), [aiSettings]);
  const variantSummary = useMemo(() => formatSelectionSummary(variantCfg), [variantCfg]);
  const [totalCount, setTotalCount] = useState(8);
  const [includeChallenge, setIncludeChallenge] = useState(true);
  const [preferUnpracticed, setPreferUnpracticed] = useState(true);
  const [selectedModules, setSelectedModules] = useState<string[]>([]);
  const [customTitle, setCustomTitle] = useState('');

  const [currentSet, setCurrentSet] = useState<PracticeSetRecord | null>(practiceSets[0] ?? null);
  const [previewPrintMode, setPreviewPrintMode] = useState(false);
  const previewPrintRef = useRef(false);
  previewPrintRef.current = previewPrintMode;

  useEffect(() => {
    return registerBackHandler(80, () => {
      if (previewPrintRef.current) {
        setPreviewPrintMode(false);
        return true;
      }
      return false;
    });
  }, []);

  const [adaptingOrder, setAdaptingOrder] = useState<number | null>(null);
  const [adaptMsg, setAdaptMsg] = useState('');
  const [adaptErr, setAdaptErr] = useState('');
  const [clipboardPacket, setClipboardPacket] = useState<ClipboardTaskPacket | null>(null);
  const [clipboardTargetOrder, setClipboardTargetOrder] = useState<number | null>(null);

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
    setCurrentSet(ps);
  };

  const applyVariantToSet = async (
    targetOrder: number,
    variant: VariantGenPayload,
    verifiedStatus: 'verified' | 'pending' | 'unverified',
    verifyIssues?: string,
  ) => {
    if (!currentSet) return;
    const updatedItems: SelectedPaperItem[] = currentSet.items.map((item) => {
      if (item.order !== targetOrder) return item;
      return {
        ...item,
        isAiVariant: true,
        verifiedStatus,
        variantSolutionMd: `${variant.solution_md}\n\n${verifyIssues ? `> 独立核验日志：${verifyIssues}` : ''}`,
        question: {
          ...item.question,
          id: `${item.question.id}_var_${Date.now()}`,
          stemLatex: variant.variant_stem_latex,
          qType: variant.q_type || item.question.qType,
          options: variant.options ?? item.question.options,
          referenceAnswer: variant.final_answer,
          figures: [], // 变式题数值改变时自动解绑旧图，防图文错位
        },
      };
    });

    const updatedSet: PracticeSetRecord = {
      ...currentSet,
      items: updatedItems,
    };
    await onSavePracticeSet(updatedSet);
    setCurrentSet(updatedSet);
  };

  const handleAdaptVariant = async (item: SelectedPaperItem) => {
    if (!currentSet) return;
    setAdaptErr('');
    const kpName = KP_MAP[item.question.primaryKpId]?.name ?? item.question.primaryKpId;
    const relatedMistake = mistakes.find((m) => m.primaryKpId === item.question.primaryKpId);
    const errorFocus = relatedMistake
      ? ERROR_CAUSES[relatedMistake.errorCause].label
      : '薄弱环节综合巩固';

    const genPrompt = buildVariantGeneratePrompt(
      item.question.stemLatex,
      kpName,
      item.question.difficulty,
      errorFocus,
    );

    if (variantCfg.provider === 'clipboard') {
      setClipboardTargetOrder(item.order);
      setClipboardPacket({
        title: `第 ${item.order} 题 · 生成同构变式`,
        promptText: genPrompt,
        attachmentHint: '纯文本任务：直接复制发给 AI 即可，无需附图。',
      });
      return;
    }

    setAdaptingOrder(item.order);
    try {
      const totalSteps = variantCfg.enableIndependentVerify ? 2 : 1;
      setAdaptMsg(
        `第 ${item.order} 题 [1/${totalSteps}] 正在调用 ${variantSummary.fullText} 生成同构变式题...`,
      );
      const { data: genData } = await runVariantAdaptTask<VariantGenPayload>({
        settings: aiSettings,
        config: variantCfg,
        promptText: genPrompt,
        systemInstruction: SHANGHAI_EXAM_NORMS,
      });

      const localCheck = verifyEquationHint(genData.math_check_expr);
      if (variantCfg.enableIndependentVerify) {
        setAdaptMsg(
          `第 ${item.order} 题 [2/2] 启动独立上下文重做（${variantSummary.modelLabel}）与端侧双重验算...`,
        );
        const verifyPrompt = buildVariantVerifyPrompt(
          genData.variant_stem_latex,
          genData.final_answer,
        );
        const { data: verifyData } = await runVariantAdaptTask<VariantVerifyPayload>({
          settings: aiSettings,
          config: variantCfg,
          promptText: verifyPrompt,
        });

        const passed =
          verifyData.is_well_posed &&
          verifyData.matches_claimed &&
          localCheck.status !== 'mismatch';

        await applyVariantToSet(
          item.order,
          genData,
          passed ? 'verified' : 'unverified',
          passed
            ? `独立重做答案一致 (${verifyData.independent_answer})；${localCheck.detail}`
            : `核验发现疑问：${verifyData.issues || localCheck.detail}`,
        );
      } else {
        const passed = localCheck.status === 'verified';
        await applyVariantToSet(
          item.order,
          genData,
          passed ? 'verified' : 'pending',
          `已按设置跳过独立重做（${variantSummary.fullText}）；${localCheck.detail}`,
        );
      }
      setAdaptMsg('');
    } catch (err) {
      setAdaptMsg('');
      setAdaptErr(formatErrorMessage(err));
    } finally {
      setAdaptingOrder(null);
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

        {adaptMsg && (
          <div className="rounded-2xl bg-primaryContainer text-onPrimaryContainer p-3 text-xs flex items-center gap-2">
            <Loader2 className="w-4 h-4 animate-spin shrink-0" />
            <span>{adaptMsg}</span>
          </div>
        )}

        {adaptErr && (
          <div className="rounded-2xl bg-errorContainer text-onErrorContainer p-3 text-xs">{adaptErr}</div>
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
            const found = practiceSets.find((x) => x.id === id);
            if (found) setCurrentSet(found);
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
            <button
              type="button"
              onClick={() => setPreviewPrintMode(true)}
              className="shrink-0 px-4 py-2.5 rounded-full bg-primary text-onPrimary text-xs font-semibold inline-flex items-center gap-1.5 fl-pressable"
            >
              <Printer className="w-4 h-4" /> A4 排版打印 / 导出 PDF
            </button>
          </div>

          <div className="space-y-3">
            {currentSet.items.map((item) => {
              const kp = KP_MAP[item.question.primaryKpId];
              const isAdapting = adaptingOrder === item.order;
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

                    <button
                      type="button"
                      disabled={isAdapting}
                      onClick={() => handleAdaptVariant(item)}
                      className="px-3 py-1.5 rounded-xl bg-surfaceContainerHigh hover:bg-primaryContainer text-xs font-semibold inline-flex items-center gap-1.5 disabled:opacity-50"
                    >
                      <RefreshCw className={`w-3.5 h-3.5 ${isAdapting ? 'animate-spin' : ''}`} />
                      {isAdapting ? '改编与验算中...' : 'AI 同构变式改编'}
                    </button>
                  </div>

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
    </div>
  );
};

export const PracticePage = React.memo(PracticePageInner);
