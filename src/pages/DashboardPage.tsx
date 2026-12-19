import React, { useEffect, useMemo, useState } from 'react';
import { createPortal } from 'react-dom';
import {
  Activity,
  AlertTriangle,
  ArrowRight,
  BookOpenCheck,
  Brain,
  CheckCircle2,
  ChevronRight,
  Clock,
  FilePlus2,
  FileWarning,
  Flame,
  X,
} from 'lucide-react';
import { MistakeRecord, PaperRecord } from '../db/repository';
import { ScientificProfile } from '../engine/bktDag';
import { computeFsrsPriorityScore } from '../engine/fsrs';
import { QuestionBankItem } from '../engine/irtPaperBuilder';
import { KNOWLEDGE_POINTS } from '../data/shanghaiTaxonomy';
import type { MistakeNavIntent } from './MistakesPage';
import { registerBackHandler } from '../utils/backNavigation';
import { M3RippleLayer, useM3Ripple } from '../components/M3Ripple';
import {
  ExpressiveScallopBadge,
  M3ModalBottomSheet,
  M3SegmentedList,
  M3SegmentedListItem,
  PrismCapsuleBar,
} from '../components/PrismUI';
import appIconUrl from '../assets/app-icon.png';

const M3RippleTile: React.FC<{
  onClick: () => void;
  className?: string;
  children: React.ReactNode;
}> = ({ onClick, className = '', children }) => {
  const { ripples, onPointerDown } = useM3Ripple();
  return (
    <button
      type="button"
      onPointerDown={onPointerDown}
      onClick={onClick}
      className={`text-left m3-state ${className}`}
    >
      <M3RippleLayer ripples={ripples} />
      <div className="relative z-10">{children}</div>
    </button>
  );
};

const M3RippleButton: React.FC<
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
      className={`m3-state ${className}`}
    >
      <M3RippleLayer ripples={ripples} />
      <span className="relative z-10 inline-flex items-center justify-center gap-1.5">
        {children}
      </span>
    </button>
  );
};

interface DashboardPageProps {
  profile: ScientificProfile;
  papers: PaperRecord[];
  questions: QuestionBankItem[];
  mistakes: MistakeRecord[];
  isMobileApp?: boolean;
  isTabActive?: boolean;
  onNavigate: (tab: 'dashboard' | 'papers' | 'mistakes' | 'practice' | 'settings') => void;
  onNavigateMistakes: (intent: Omit<MistakeNavIntent, 'nonce'>) => void;
  onImportDemo: () => void;
}

const DashboardPageInner: React.FC<DashboardPageProps> = ({
  profile,
  papers,
  questions,
  mistakes,
  isMobileApp = false,
  isTabActive = true,
  onNavigate,
  onNavigateMistakes,
  onImportDemo,
}) => {
  const [alertModalOpen, setAlertModalOpen] = useState(false);
  const [modalMounted, setModalMounted] = useState(false);
  const [modalVisible, setModalVisible] = useState(false);

  useEffect(() => {
    if (alertModalOpen) {
      setModalMounted(true);
      let raf2 = 0;
      const raf1 = requestAnimationFrame(() => {
        raf2 = requestAnimationFrame(() => setModalVisible(true));
      });
      return () => {
        cancelAnimationFrame(raf1);
        cancelAnimationFrame(raf2);
      };
    }
    setModalVisible(false);
    const timer = window.setTimeout(() => setModalMounted(false), 240);
    return () => window.clearTimeout(timer);
  }, [alertModalOpen]);

  useEffect(() => {
    if (!alertModalOpen || !isTabActive) return;
    return registerBackHandler(96, () => {
      setAlertModalOpen(false);
      return true;
    });
  }, [alertModalOpen, isTabActive]);

  const { dueMistakes, masteredCount } = useMemo(() => {
    const now = Date.now();
    let mastered = 0;
    const due: MistakeRecord[] = [];
    for (const m of mistakes) {
      if (m.mastered) {
        mastered += 1;
        continue;
      }
      const info = computeFsrsPriorityScore(m.fsrs, now);
      if (m.fsrs.nextReviewAt <= now || info.inCriticalWindow) {
        due.push(m);
      }
    }
    return { dueMistakes: due, masteredCount: mastered };
  }, [mistakes]);

  const sortedModules = useMemo(
    () => [...profile.moduleDiagnoses].sort((a, b) => b.weaknessScore - a.weaknessScore),
    [profile.moduleDiagnoses],
  );

  // 为「最急需攻坚」定位该模块中最需要优先跳转的具体知识点
  const topFocusKpId = useMemo(() => {
    const topMod = sortedModules[0];
    if (!topMod) return undefined;
    const candidateKpIds = KNOWLEDGE_POINTS.filter((k) => k.moduleId === topMod.moduleId).map(
      (k) => k.id,
    );
    const mistakeKps = candidateKpIds.filter((kpId) =>
      mistakes.some((m) => m.primaryKpId === kpId || m.secondaryKpIds.includes(kpId)),
    );
    if (mistakeKps.length === 0) return undefined;
    return mistakeKps.sort(
      (a, b) => (profile.kpWeaknessMap[b] ?? 0) - (profile.kpWeaknessMap[a] ?? 0),
    )[0];
  }, [sortedModules, mistakes, profile.kpWeaknessMap]);

  const isEmpty = isMobileApp ? mistakes.length === 0 : questions.length === 0 && mistakes.length === 0;

  const jumpToAlertKp = (rootKpId: string, triggeredByKpId: string) => {
    setAlertModalOpen(false);
    onNavigateMistakes({
      kpId: rootKpId,
      fallbackKpId: triggeredByKpId,
      moduleId: rootKpId.slice(0, 3),
      statusFilter: 'all',
    });
  };

  if (isMobileApp) {
    const learningCount = Math.max(0, mistakes.length - masteredCount - dueMistakes.length);
    const topMod = sortedModules[0];
    const topWeaknessPct = Math.round((topMod?.weaknessScore ?? 0) * 100);

    return (
      <div className="space-y-4">
        {/* 顶部备考指数 Hero 卡（纯 Tonal Elevation，零边框零阴影） */}
        <section className="m3-hero-card p-5 space-y-4">
          <div className="flex items-center justify-between gap-4">
            <div className="min-w-0 flex-1 space-y-1.5">
              <div className="text-[12px] font-semibold text-primary tracking-wide">
                沪教版新教材 · 学情总览
              </div>
              <div className="flex items-baseline gap-1.5">
                <span className="text-[36px] font-extrabold leading-none tracking-tight text-onSurface tabular-nums">
                  {profile.overallReadiness}
                </span>
                <span className="text-[14px] font-semibold text-onSurfaceVariant">/ 100</span>
              </div>
              <p className="text-[13px] text-onSurfaceVariant tabular-nums leading-snug">
                错题 {mistakes.length} 道 · 待巩固 {dueMistakes.length} 道 · 已掌握 {masteredCount} 道
              </p>
            </div>

            <ExpressiveScallopBadge
              variant="scallop12"
              size={64}
              fillClassName="text-primaryContainer"
            >
              <img
                src={appIconUrl}
                alt="沪数研习"
                className="w-10 h-10 rounded-[12px] object-cover"
              />
            </ExpressiveScallopBadge>
          </div>

          <PrismCapsuleBar
            segments={[
              {
                id: 'mastered',
                value: masteredCount,
                colorClass: 'bg-primary',
                label: '已掌握',
                displayValue: `${masteredCount} 道`,
              },
              {
                id: 'due',
                value: dueMistakes.length,
                colorClass: 'bg-tertiary',
                label: '待复习',
                displayValue: `${dueMistakes.length} 道`,
              },
              {
                id: 'learning',
                value: learningCount,
                colorClass: 'bg-secondary',
                label: '攻坚中',
                displayValue: `${learningCount} 道`,
              },
            ]}
          />

          <div className="flex items-center gap-2.5 flex-wrap pt-0.5">
            <M3RippleButton
              onClick={() => onNavigate('mistakes')}
              className="flex-1 min-w-[140px] min-h-[48px] px-5 rounded-full bg-primary text-onPrimary text-[14px] font-semibold inline-flex items-center justify-center"
            >
              进入错题本 <ArrowRight className="w-4 h-4" />
            </M3RippleButton>
            {isEmpty && (
              <M3RippleButton
                onClick={onImportDemo}
                className="min-h-[48px] px-4 rounded-full bg-secondaryContainer text-onSecondaryContainer text-[13px] font-semibold inline-flex items-center justify-center"
              >
                导入样例体验
              </M3RippleButton>
            )}
          </div>
        </section>

        {/* 4 枚状态磁贴（2x2 纯 Tonal，零边框零阴影） */}
        <div className="grid grid-cols-2 gap-3">
          <M3RippleTile
            onClick={() => onNavigateMistakes({ statusFilter: 'due', moduleId: 'ALL' })}
            className="bg-surfaceContainerLow rounded-[20px] p-4 min-h-[112px]"
          >
            <div className="flex items-center justify-between gap-2">
              <span className="w-10 h-10 rounded-[14px] fl-badge-amber inline-flex items-center justify-center shrink-0">
                <Clock className="w-5 h-5" />
              </span>
              <ChevronRight className="w-4 h-4 text-onSurfaceVariant shrink-0" />
            </div>
            <div className="mt-3 text-[20px] font-extrabold text-onSurface tabular-nums leading-tight">
              {dueMistakes.length} 道
            </div>
            <div className="text-[12px] text-onSurfaceVariant mt-0.5">待复习 · 临界抗遗忘</div>
          </M3RippleTile>

          <M3RippleTile
            onClick={() => onNavigateMistakes({ statusFilter: 'all', moduleId: 'ALL' })}
            className="bg-surfaceContainerLow rounded-[20px] p-4 min-h-[112px]"
          >
            <div className="flex items-center justify-between gap-2">
              <span className="w-10 h-10 rounded-[14px] fl-badge-sage inline-flex items-center justify-center shrink-0">
                {masteredCount > 0 ? (
                  <CheckCircle2 className="w-5 h-5" />
                ) : (
                  <FileWarning className="w-5 h-5" />
                )}
              </span>
              <ChevronRight className="w-4 h-4 text-onSurfaceVariant shrink-0" />
            </div>
            <div className="mt-3 text-[20px] font-extrabold text-onSurface tabular-nums leading-tight">
              {mistakes.length} 道
            </div>
            <div className="text-[12px] text-onSurfaceVariant mt-0.5 tabular-nums">
              全部错题 · 已掌握 {masteredCount}
            </div>
          </M3RippleTile>

          <M3RippleTile
            onClick={() => {
              if (topMod) {
                onNavigateMistakes({
                  moduleId: topMod.moduleId,
                  kpId: topFocusKpId,
                  statusFilter: 'all',
                });
              } else {
                onNavigateMistakes({ statusFilter: 'all', moduleId: 'ALL' });
              }
            }}
            className="bg-surfaceContainerLow rounded-[20px] p-4 min-h-[112px]"
          >
            <div className="flex items-center justify-between gap-2">
              <span className="w-10 h-10 rounded-[14px] fl-badge-rose inline-flex items-center justify-center shrink-0">
                <Flame className="w-5 h-5" />
              </span>
              <ChevronRight className="w-4 h-4 text-onSurfaceVariant shrink-0" />
            </div>
            <div className="mt-3 text-[17px] font-extrabold text-onSurface truncate leading-tight">
              {topMod?.shortName ?? '导数应用'}
            </div>
            <div className="text-[12px] text-onSurfaceVariant mt-0.5 tabular-nums">
              最急需攻坚 · 薄弱 {topWeaknessPct}%
            </div>
          </M3RippleTile>

          <M3RippleTile
            onClick={() => setAlertModalOpen(true)}
            className="bg-surfaceContainerLow rounded-[20px] p-4 min-h-[112px]"
          >
            <div className="flex items-center justify-between gap-2">
              <span className="w-10 h-10 rounded-[14px] fl-badge-sky inline-flex items-center justify-center shrink-0">
                <AlertTriangle className="w-5 h-5" />
              </span>
              <ChevronRight className="w-4 h-4 text-onSurfaceVariant shrink-0" />
            </div>
            <div className="mt-3 text-[20px] font-extrabold text-onSurface tabular-nums leading-tight">
              {profile.prerequisiteAlerts.length} 项
            </div>
            <div className="text-[12px] text-onSurfaceVariant mt-0.5">前置溯源预警</div>
          </M3RippleTile>
        </div>

        {/* 掌握度画像模块列表（零白线 SegmentedList） */}
        <M3SegmentedList
          title="掌握度画像"
          trailing={<span className="text-[12px] text-onSurfaceVariant">按薄弱度排序</span>}
        >
          {sortedModules.map((mod) => {
            const pct = Math.round(mod.avgMastery * 100);
            const weaknessPct = Math.round(mod.weaknessScore * 100);
            const badgeCls =
              pct < 45 ? 'fl-badge-rose' : pct < 68 ? 'fl-badge-amber' : 'fl-badge-sage';
            const barCls =
              pct < 45
                ? 'bg-[rgb(var(--sem-rose-fg))]'
                : pct < 68
                  ? 'bg-[rgb(var(--sem-amber-fg))]'
                  : 'bg-[rgb(var(--sem-sage-fg))]';
            return (
              <M3SegmentedListItem
                key={mod.moduleId}
                title={
                  <span className="truncate block">
                    {mod.moduleId} {mod.moduleName}
                  </span>
                }
                subtitle={
                  <div className="space-y-1.5 mt-1">
                    <div className="h-2 w-full rounded-full bg-surfaceContainerHighest overflow-hidden">
                      <div
                        className={`h-full rounded-full transition-[width] duration-300 ease-m3 ${barCls}`}
                        style={{ width: `${pct}%` }}
                      />
                    </div>
                    <div className="text-[11px] text-onSurfaceVariant tabular-nums">
                      错题 {mod.mistakeCount} 道 · 考纲权重 ~{mod.examWeight}分 · 掌握 {pct}%
                    </div>
                  </div>
                }
                trailing={
                  <span
                    className={`px-2.5 py-0.5 rounded-full text-[11px] font-semibold tabular-nums ${badgeCls}`}
                  >
                    薄弱 {weaknessPct}%
                  </span>
                }
                showChevron
                onClick={() =>
                  onNavigateMistakes({ moduleId: mod.moduleId, statusFilter: 'all' })
                }
              />
            );
          })}
        </M3SegmentedList>

        {/* 前置溯源预警弹窗（M3ModalBottomSheet） */}
        <M3ModalBottomSheet
          open={alertModalOpen}
          onClose={() => setAlertModalOpen(false)}
          title="前置知识溯源隐患"
          disableBackHandler
        >
          <div className="space-y-3">
            <p className="text-[13px] text-onSurfaceVariant px-1 leading-relaxed">
              共检测到 {profile.prerequisiteAlerts.length} 项基础前置薄弱隐患，点击条目可直接跳转对应知识点错题。
            </p>
            {profile.prerequisiteAlerts.length === 0 ? (
              <div className="m3-block p-6 text-center text-[13px] text-onSurfaceVariant leading-relaxed">
                暂无显著前置知识隐患。随着错题积累，系统会自动沿考纲前置依赖图谱排查隐患根源。
              </div>
            ) : (
              <M3SegmentedList>
                {profile.prerequisiteAlerts.map((al) => (
                  <M3SegmentedListItem
                    key={`mobile_alert_${al.rootKpId}_${al.triggeredByKpId}`}
                    title={
                      <span className="text-onSurface">
                        {al.rootKpId} {al.rootKpName}
                      </span>
                    }
                    subtitle={
                      <div className="space-y-1 mt-0.5">
                        <div className="text-[12px] text-onSurfaceVariant">
                          关联错因源：{al.triggeredByKpId} {al.triggeredByKpName}
                        </div>
                        <div className="text-[12px] text-onSurfaceVariant leading-relaxed">
                          {al.reason}
                        </div>
                      </div>
                    }
                    trailing={
                      <span className="px-2.5 py-0.5 rounded-full fl-badge-rose text-[11px] font-semibold tabular-nums shrink-0">
                        风险 {Math.round(al.riskScore * 100)}%
                      </span>
                    }
                    showChevron
                    onClick={() => jumpToAlertKp(al.rootKpId, al.triggeredByKpId)}
                  />
                ))}
              </M3SegmentedList>
            )}
          </div>
        </M3ModalBottomSheet>
      </div>
    );
  }

  return (
    <div className="space-y-4">
      {/* 顶部状态 Bento 主卡 */}
      <div className="fl-dashboard-card bg-gradient-to-br from-primaryContainer/90 via-primaryContainer/70 to-[rgb(var(--fl-card-bg))] text-onPrimaryContainer p-5 sm:p-6 flex flex-col sm:flex-row sm:items-center justify-between gap-4 border-primary/35">
        <div className="space-y-1.5">
          <div className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full bg-surface/65 text-xs font-semibold">
            <img src={appIconUrl} alt="沪数研习" className="w-4 h-4 object-contain" />
            沪教版新教材 · 学情引擎已就绪
          </div>
          <h2 className="text-2xl sm:text-3xl font-extrabold tracking-tight tabular-nums">
            备考指数 {profile.overallReadiness}
            <span className="text-sm font-medium opacity-75 ml-1">/ 100</span>
          </h2>
          <p className="text-xs sm:text-sm opacity-85 tabular-nums">
            {isMobileApp
              ? `错题 ${mistakes.length} 道 · 今日待巩固 ${dueMistakes.length} 道 · 已掌握 ${masteredCount} 道`
              : `已收录试卷 ${papers.length} 份（${questions.length} 题） · 错题 ${mistakes.length} 道 · 今日待巩固 ${dueMistakes.length} 道`}
          </p>
        </div>

        <div className="flex flex-wrap gap-2">
          {isEmpty && (
            <button
              type="button"
              onClick={onImportDemo}
              className="px-4 py-2.5 rounded-full bg-surface text-onSurface text-sm font-semibold shadow-sm fl-pressable"
            >
              导入上海高考样例体验
            </button>
          )}
          <button
            type="button"
            onClick={() => onNavigate(isMobileApp ? 'mistakes' : 'practice')}
            className="px-5 py-2.5 rounded-full bg-primary text-onPrimary text-sm font-semibold inline-flex items-center gap-1.5 shadow-sm fl-pressable"
          >
            {isMobileApp ? '进入错题本' : '一键科学组卷'} <ArrowRight className="w-4 h-4" />
          </button>
        </div>
      </div>

      {/* 4 枚关键状态 Bento 磁贴（全部可点击联动） */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
        <button
          type="button"
          onClick={() => onNavigateMistakes({ statusFilter: 'due', moduleId: 'ALL' })}
          className="text-left fl-dashboard-card hover:bg-[rgb(var(--fl-block-bg))] p-4 transition-colors fl-pressable"
        >
          <div className="flex items-center justify-between">
            <span className="p-2 rounded-[14px] bg-secondaryContainer text-onSecondaryContainer">
              <Clock className="w-4 h-4" />
            </span>
            <span className="text-[11px] font-medium text-onSurfaceVariant inline-flex items-center gap-0.5">
              抗遗忘 <ChevronRight className="w-3 h-3 opacity-60" />
            </span>
          </div>
          <div className="mt-3 text-xl font-extrabold tabular-nums">{dueMistakes.length} 道</div>
          <div className="text-xs text-onSurfaceVariant mt-0.5">处于遗忘临界待复习</div>
        </button>

        {isMobileApp ? (
          <button
            type="button"
            onClick={() => onNavigateMistakes({ statusFilter: 'all', moduleId: 'ALL' })}
            className="text-left fl-dashboard-card hover:bg-[rgb(var(--fl-block-bg))] p-4 transition-colors fl-pressable"
          >
            <div className="flex items-center justify-between">
              <span className="p-2 rounded-[14px] bg-primaryContainer text-onPrimaryContainer">
                {masteredCount > 0 ? <CheckCircle2 className="w-4 h-4" /> : <FileWarning className="w-4 h-4" />}
              </span>
              <span className="text-[11px] font-medium text-onSurfaceVariant inline-flex items-center gap-0.5">
                错题档案 <ChevronRight className="w-3 h-3 opacity-60" />
              </span>
            </div>
            <div className="mt-3 text-xl font-extrabold tabular-nums">{mistakes.length} 道</div>
            <div className="text-xs text-onSurfaceVariant mt-0.5">已巩固掌握 {masteredCount} 道</div>
          </button>
        ) : (
          <button
            type="button"
            onClick={() => onNavigate('papers')}
            className="text-left fl-dashboard-card hover:bg-[rgb(var(--fl-block-bg))] p-4 transition-colors fl-pressable"
          >
            <div className="flex items-center justify-between">
              <span className="p-2 rounded-[14px] bg-primaryContainer text-onPrimaryContainer">
                <FilePlus2 className="w-4 h-4" />
              </span>
              <span className="text-[11px] font-medium text-onSurfaceVariant inline-flex items-center gap-0.5">
                试卷题库 <ChevronRight className="w-3 h-3 opacity-60" />
              </span>
            </div>
            <div className="mt-3 text-xl font-extrabold tabular-nums">{questions.length} 题</div>
            <div className="text-xs text-onSurfaceVariant mt-0.5">来自 {papers.length} 套导入试卷</div>
          </button>
        )}

        <button
          type="button"
          onClick={() => {
            const topMod = sortedModules[0];
            if (topMod) {
              onNavigateMistakes({
                moduleId: topMod.moduleId,
                kpId: topFocusKpId,
                statusFilter: 'all',
              });
            } else {
              onNavigateMistakes({ statusFilter: 'all', moduleId: 'ALL' });
            }
          }}
          className="text-left fl-dashboard-card hover:bg-[rgb(var(--fl-block-bg))] p-4 transition-colors fl-pressable"
        >
          <div className="flex items-center justify-between">
            <span className="p-2 rounded-[14px] bg-tertiaryContainer text-onSurface">
              <Flame className="w-4 h-4" />
            </span>
            <span className="text-[11px] font-medium text-onSurfaceVariant inline-flex items-center gap-0.5">
              最急需攻坚 <ChevronRight className="w-3 h-3 opacity-60" />
            </span>
          </div>
          <div className="mt-3 text-base font-extrabold truncate">
            {sortedModules[0]?.shortName ?? '导数应用'}
          </div>
          <div className="text-xs text-onSurfaceVariant mt-0.5 tabular-nums">
            薄弱度 {Math.round((sortedModules[0]?.weaknessScore ?? 0) * 100)}% · 点击直达错题
          </div>
        </button>

        <button
          type="button"
          onClick={() => setAlertModalOpen(true)}
          className="text-left fl-dashboard-card hover:bg-[rgb(var(--fl-block-bg))] p-4 transition-colors fl-pressable"
        >
          <div className="flex items-center justify-between">
            <span className="p-2 rounded-[14px] bg-errorContainer text-onErrorContainer">
              <AlertTriangle className="w-4 h-4" />
            </span>
            <span className="text-[11px] font-medium text-onSurfaceVariant inline-flex items-center gap-0.5">
              前置溯源 <ChevronRight className="w-3 h-3 opacity-60" />
            </span>
          </div>
          <div className="mt-3 text-xl font-extrabold tabular-nums">{profile.prerequisiteAlerts.length} 项</div>
          <div className="text-xs text-onSurfaceVariant mt-0.5">点击查看隐患与薄弱溯源</div>
        </button>
      </div>

      {/* 主诊断双栏区 */}
      <div className="grid grid-cols-1 lg:grid-cols-3 gap-4">
        <div className="lg:col-span-2 fl-dashboard-card p-5 space-y-3">
          <div className="flex items-center justify-between">
            <div className="flex items-center gap-2">
              <Activity className="w-4 h-4 text-primary" />
              <h3 className="text-sm font-bold">上海高考 14 大模块掌握度画像</h3>
            </div>
            <span className="text-xs text-onSurfaceVariant">按薄弱度排序 · 点击跳转错题</span>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
            {sortedModules.map((mod) => {
              const pct = Math.round(mod.avgMastery * 100);
              const barColor =
                pct < 45 ? 'bg-error' : pct < 68 ? 'bg-amber-500' : 'bg-primary';
              return (
                <button
                  key={mod.moduleId}
                  type="button"
                  onClick={() =>
                    onNavigateMistakes({ moduleId: mod.moduleId, statusFilter: 'all' })
                  }
                  className="text-left w-full fl-block hover:bg-[rgb(var(--fl-inset-bg))] p-3 space-y-1.5 transition-colors fl-pressable"
                >
                  <div className="flex items-center justify-between text-xs gap-1">
                    <span className="font-semibold truncate pr-1">
                      {mod.moduleId} {mod.moduleName}
                    </span>
                    <span className="font-mono font-bold shrink-0 tabular-nums inline-flex items-center gap-0.5">
                      {pct}%
                      <ChevronRight className="w-3.5 h-3.5 text-onSurfaceVariant/70" />
                    </span>
                  </div>
                  <div className="h-2 rounded-full bg-[rgb(var(--fl-inset-bg))] overflow-hidden">
                    <div
                      className={`h-full rounded-full ${barColor} transition-[width] duration-300`}
                      style={{ width: `${pct}%` }}
                    />
                  </div>
                  <div className="flex items-center justify-between text-[11px] text-onSurfaceVariant tabular-nums">
                    <span>错题 {mod.mistakeCount}</span>
                    <span>考纲权重 ~{mod.examWeight}分</span>
                  </div>
                </button>
              );
            })}
          </div>
        </div>

        <div className="space-y-4">
          <div className="fl-dashboard-card p-5 space-y-3">
            <div className="flex items-center gap-2">
              <Brain className="w-4 h-4 text-primary" />
              <h3 className="text-sm font-bold">五维科学错因诊断</h3>
            </div>
            <div className="space-y-2.5">
              {profile.causeDistribution.map((c) => (
                <div key={c.cause} className="space-y-1">
                  <div className="flex justify-between text-xs">
                    <span>{c.label}</span>
                    <span className="text-onSurfaceVariant font-mono tabular-nums">
                      {c.count} 题 ({Math.round(c.ratio * 100)}%)
                    </span>
                  </div>
                  <div className="h-1.5 rounded-full bg-[rgb(var(--fl-inset-bg))] overflow-hidden">
                    <div
                      className="h-full rounded-full bg-primary transition-[width] duration-300"
                      style={{ width: `${Math.round(c.ratio * 100)}%` }}
                    />
                  </div>
                </div>
              ))}
            </div>
          </div>

          <div className="fl-dashboard-card p-5 space-y-3">
            <div className="flex items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <BookOpenCheck className="w-4 h-4 text-primary" />
                <h3 className="text-sm font-bold">前置知识溯源预警</h3>
              </div>
              {profile.prerequisiteAlerts.length > 0 && (
                <button
                  type="button"
                  onClick={() => setAlertModalOpen(true)}
                  className="text-[11px] text-primary font-semibold shrink-0"
                >
                  查看全部 ({profile.prerequisiteAlerts.length})
                </button>
              )}
            </div>
            {profile.prerequisiteAlerts.length === 0 ? (
              <p className="text-xs text-onSurfaceVariant leading-relaxed">
                暂无显著前置知识隐患。继续录入错题后，系统将沿上海数学知识图谱自动溯源基础薄弱点。
              </p>
            ) : (
              <div className="space-y-2">
                {profile.prerequisiteAlerts.slice(0, 4).map((al) => (
                  <button
                    key={`${al.rootKpId}_${al.triggeredByKpId}`}
                    type="button"
                    onClick={() => jumpToAlertKp(al.rootKpId, al.triggeredByKpId)}
                    className="w-full text-left fl-block hover:bg-[rgb(var(--fl-inset-bg))] p-3 text-xs space-y-1 transition-colors fl-pressable"
                  >
                    <div className="flex items-center justify-between gap-2">
                      <span className="font-semibold text-primary truncate">
                        建议补强前置：{al.rootKpId} {al.rootKpName}
                      </span>
                      <ChevronRight className="w-3.5 h-3.5 text-onSurfaceVariant shrink-0" />
                    </div>
                    <div className="text-[11px] text-onSurfaceVariant">
                      关联高频错因源：{al.triggeredByKpId} {al.triggeredByKpName}
                    </div>
                    <p className="text-[11px] text-onSurfaceVariant/90">{al.reason}</p>
                  </button>
                ))}
              </div>
            )}
          </div>
        </div>
      </div>

      {/* 前置溯源隐患详情弹窗（支持查看全部隐患及点击跳转对应知识点） */}
      {modalMounted &&
        typeof document !== 'undefined' &&
        createPortal(
          <div
            role="dialog"
            aria-modal="true"
            onClick={(e) => {
              if (e.target === e.currentTarget) setAlertModalOpen(false);
            }}
            className={`fixed inset-0 z-[100] flex items-end sm:items-center justify-center p-0 sm:p-4 transition-colors duration-250 ease-out ${
              modalVisible ? 'bg-black/55' : 'bg-black/0 pointer-events-none'
            }`}
          >
            <div
              onClick={(e) => e.stopPropagation()}
              className={`w-full sm:max-w-xl max-h-[85vh] overflow-y-auto rounded-t-[28px] sm:rounded-[28px] bg-[rgb(var(--fl-card-bg))] text-onSurface border border-outlineVariant/45 px-5 pt-3 pb-6 safe-pb shadow-2xl transform-gpu will-change-transform transition-[transform,opacity] duration-280 [transition-timing-function:cubic-bezier(0.22,1,0.36,1)] ${
                modalVisible
                  ? 'translate-y-0 sm:scale-100 opacity-100'
                  : 'translate-y-full sm:translate-y-4 sm:scale-95 opacity-0'
              }`}
            >
              <div className="sm:hidden w-10 h-1 rounded-full bg-outlineVariant/70 mx-auto mb-3" />
              <div className="flex items-center justify-between mb-3">
                <div className="flex items-center gap-2.5">
                  <span className="p-2 rounded-2xl bg-errorContainer text-onErrorContainer">
                    <AlertTriangle className="w-4 h-4" />
                  </span>
                  <div>
                    <h3 className="text-base font-bold">前置知识溯源隐患</h3>
                    <p className="text-xs text-onSurfaceVariant">
                      共检测到 {profile.prerequisiteAlerts.length} 项基础前置薄弱隐患，点击卡片可跳转错题本
                    </p>
                  </div>
                </div>
                <button
                  type="button"
                  onClick={() => setAlertModalOpen(false)}
                  className="p-2 rounded-2xl hover:bg-[rgb(var(--fl-block-bg))] text-onSurfaceVariant fl-pressable"
                >
                  <X className="w-5 h-5" />
                </button>
              </div>

              {profile.prerequisiteAlerts.length === 0 ? (
                <div className="fl-block p-6 text-center text-xs text-onSurfaceVariant leading-relaxed">
                  暂无显著前置知识隐患。随着错题积累，系统会自动沿考纲前置依赖图谱排查隐患根源。
                </div>
              ) : (
                <div className="space-y-2.5">
                  {profile.prerequisiteAlerts.map((al) => (
                    <button
                      key={`modal_${al.rootKpId}_${al.triggeredByKpId}`}
                      type="button"
                      onClick={() => jumpToAlertKp(al.rootKpId, al.triggeredByKpId)}
                      className="w-full text-left fl-block hover:bg-[rgb(var(--fl-inset-bg))] p-3.5 text-xs space-y-1.5 transition-colors fl-pressable"
                    >
                      <div className="flex items-center justify-between gap-2">
                        <span className="font-bold text-primary">
                          前置隐患：{al.rootKpId} {al.rootKpName}
                        </span>
                        <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-errorContainer text-onErrorContainer text-[10px] font-bold tabular-nums shrink-0">
                          风险 {Math.round(al.riskScore * 100)}%
                          <ChevronRight className="w-3 h-3" />
                        </span>
                      </div>
                      <div className="text-[11px] text-onSurfaceVariant">
                        关联错因来源：{al.triggeredByKpId} {al.triggeredByKpName}
                      </div>
                      <p className="text-[11px] text-onSurface/90 leading-relaxed">{al.reason}</p>
                    </button>
                  ))}
                </div>
              )}
            </div>
          </div>,
          document.body,
        )}
    </div>
  );
};

export const DashboardPage = React.memo(DashboardPageInner);
