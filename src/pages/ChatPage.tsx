import React, { useEffect, useId, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import {
  ArrowRight,
  BookOpen,
  Camera,
  ChevronDown,
  ChevronUp,
  ImagePlus,
  LayoutGrid,
  Loader2,
  Menu,
  MessageSquare,
  Plus,
  Search,
  Square,
  SquarePen,
  Trash2,
  X,
} from 'lucide-react';
import appIconUrl from '../assets/app-icon.png';
import { ChatMessageRecord, ChatSession } from '../db/repository';
import {
  AiSettings,
  antigravityBridgeApi,
  ChatMistakePayload,
  formatErrorMessage,
  formatSelectionSummary,
  normalizeSelection,
  runChatTurnStream,
  UnifiedModelSelection,
} from '../services/llmService';
import { compressImageFile } from '../services/pdfService';
import { MathContent } from '../components/MathContent';
import { ZoomableImage } from '../components/ImageLightbox';
import { ModelCascadePicker } from '../components/ModelCascadePicker';
import { registerBackHandler } from '../utils/backNavigation';
import { M3RippleLayer, useM3Ripple } from '../components/M3Ripple';
import {
  ExpressiveScallopBadge,
  M3ModalBottomSheet,
  M3SegmentedList,
  M3SegmentedListItem,
} from '../components/PrismUI';

const M3ChatIconButton: React.FC<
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

const M3ChatRippleChip: React.FC<
  React.ButtonHTMLAttributes<HTMLButtonElement> & { className?: string; innerClassName?: string }
> = ({ className = '', innerClassName = 'block w-full text-left', children, onPointerDown, ...rest }) => {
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

const M3ChatRippleLabel: React.FC<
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

interface ChatPageProps {
  aiSettings: AiSettings;
  sessions: ChatSession[];
  isTabActive: boolean;
  isMobilePortrait?: boolean;
  isMobileApp?: boolean;
  mobileNavVisible?: boolean;
  externalTopBar?: boolean;
  externalActionRef?: React.MutableRefObject<{ openDrawer: () => void; newChat: () => void } | null>;
  onActiveTitleChange?: (title: string | null) => void;
  topBarHandlesSafeArea?: boolean;
  onToggleMobileNav?: (showNav: boolean) => void;
  pendingMistakeContext?: ChatMistakePayload | null;
  onConsumePendingMistake?: () => void;
  onSaveSession: (session: ChatSession) => Promise<void>;
  onDeleteSession: (sessionId: string) => Promise<void>;
  onUpdateAiSettings: (patch: Partial<AiSettings>) => void;
}

interface DraftChatImage {
  id: string;
  dataUrl: string;
  data: string;
  mimeType: string;
}

const WELCOME_SUGGESTIONS = [
  '帮我拆解上海高考导数零点压轴题的常见切入点',
  '总结空间向量建系求二面角最容易漏掉的细节',
  '梳理数列放缩证明不等式的核心套路与模板',
];

function formatRelativeTime(ts: number): string {
  const diffSec = Math.max(0, Math.floor((Date.now() - ts) / 1000));
  if (diffSec < 60) return '刚刚';
  const mins = Math.floor(diffSec / 60);
  if (mins < 60) return `${mins}m`;
  const hrs = Math.floor(mins / 60);
  if (hrs < 24) return `${hrs}h`;
  const days = Math.floor(hrs / 24);
  return `${days}d`;
}

/**
 * 过滤掉从未发出过有效消息的空白会话，并按更新时间降序排列。
 */
export function filterVisibleChatSessions(sessions: ChatSession[]): ChatSession[] {
  return [...sessions]
    .filter((s) => Array.isArray(s.messages) && s.messages.length > 0)
    .sort((a, b) => (b.updatedAt || b.createdAt || 0) - (a.updatedAt || a.createdAt || 0));
}

/**
 * 仿 Gemini App 侧滑抽屉按时间分段（今天 / 昨天 / 7 天内 / 更早），自动跳过空分组。
 */
export function groupSessionsByRecency(
  sessions: ChatSession[],
  now = Date.now(),
): Array<{ label: string; items: ChatSession[] }> {
  const dNow = new Date(now);
  const startOfToday = new Date(dNow.getFullYear(), dNow.getMonth(), dNow.getDate()).getTime();
  const startOfYesterday = startOfToday - 24 * 60 * 60 * 1000;
  const startOf7Days = startOfToday - 7 * 24 * 60 * 60 * 1000;

  const today: ChatSession[] = [];
  const yesterday: ChatSession[] = [];
  const week: ChatSession[] = [];
  const earlier: ChatSession[] = [];

  for (const s of sessions) {
    const ts = s.updatedAt || s.createdAt || 0;
    if (ts >= startOfToday) today.push(s);
    else if (ts >= startOfYesterday) yesterday.push(s);
    else if (ts >= startOf7Days) week.push(s);
    else earlier.push(s);
  }

  return [
    { label: '今天', items: today },
    { label: '昨天', items: yesterday },
    { label: '7 天内', items: week },
    { label: '更早', items: earlier },
  ].filter((g) => g.items.length > 0);
}

/**
 * 极简对话板块（参考 Gemini App 左侧滑出抽屉 + 居中新对话欢迎态 + 悬浮输入区，不含 @ 和 / 命令提示）：
 * - 延迟落库：点击新建对话不再生成空记录，仅当实际发出第一条消息时才存入数据库；
 * - 手机竖屏底部支持「隐藏对话框 <-> 显示主菜单」一键互斥切换，彻底告别底部拥挤。
 */
const ChatPageInner: React.FC<ChatPageProps> = ({
  aiSettings,
  sessions,
  isTabActive,
  isMobilePortrait = false,
  isMobileApp = false,
  mobileNavVisible = true,
  externalTopBar = false,
  externalActionRef,
  onActiveTitleChange,
  topBarHandlesSafeArea = false,
  onToggleMobileNav,
  pendingMistakeContext = null,
  onConsumePendingMistake,
  onSaveSession,
  onDeleteSession,
  onUpdateAiSettings,
}) => {
  const visibleSessions = useMemo(() => filterVisibleChatSessions(sessions), [sessions]);

  const [activeSessionId, setActiveSessionId] = useState<string | null>(null);
  const [drawerOpen, setDrawerOpen] = useState(false);
  const [drawerMounted, setDrawerMounted] = useState(false);
  const [drawerVisible, setDrawerVisible] = useState(false);
  const [drawerSearch, setDrawerSearch] = useState('');
  const [pickerOpen, setPickerOpen] = useState(false);
  const [attachSheetOpen, setAttachSheetOpen] = useState(false);
  const cameraInputId = useId();
  const galleryInputId = useId();
  const useMobileAttachSheet = isMobilePortrait || isMobileApp;

  const [inputText, setInputText] = useState('');
  const [draftImages, setDraftImages] = useState<DraftChatImage[]>([]);
  const [draftMistakeCtx, setDraftMistakeCtx] = useState<ChatMistakePayload | null>(null);
  const [chatToast, setChatToast] = useState('');
  const [welcomePulseKey, setWelcomePulseKey] = useState(0);

  const [sending, setSending] = useState(false);
  const [streamingText, setStreamingText] = useState('');
  const [toolStatus, setToolStatus] = useState('');
  const [errorMsg, setErrorMsg] = useState('');

  const activeAgySidRef = useRef<string | null>(null);
  const abortedRef = useRef(false);
  const scrollEndRef = useRef<HTMLDivElement | null>(null);
  const inputRef = useRef<HTMLTextAreaElement | null>(null);
  const toastTimerRef = useRef<number | null>(null);
  const cleanedEmptyIdsRef = useRef<Set<string>>(new Set());

  const currentSelection: UnifiedModelSelection = useMemo(
    () => normalizeSelection(aiSettings.lastChatSelection, aiSettings, false),
    [aiSettings],
  );
  const selSummary = useMemo(
    () => formatSelectionSummary(currentSelection),
    [currentSelection],
  );

  const activeSession = useMemo(
    () => visibleSessions.find((s) => s.id === activeSessionId) ?? null,
    [visibleSessions, activeSessionId],
  );
  const activeSessionTitle = activeSession?.title ?? null;

  useEffect(() => {
    onActiveTitleChange?.(activeSessionTitle);
  }, [activeSessionTitle, onActiveTitleChange]);

  const filteredDrawerSessions = useMemo(() => {
    const q = drawerSearch.trim().toLowerCase();
    if (!q) return visibleSessions;
    return visibleSessions.filter(
      (s) =>
        (s.title || '').toLowerCase().includes(q) ||
        s.messages.some((m) => (m.text || '').toLowerCase().includes(q)),
    );
  }, [visibleSessions, drawerSearch]);

  const groupedDrawerSessions = useMemo(
    () => groupSessionsByRecency(filteredDrawerSessions),
    [filteredDrawerSessions],
  );

  const showToast = (msg: string) => {
    if (toastTimerRef.current) window.clearTimeout(toastTimerRef.current);
    setChatToast(msg);
    toastTimerRef.current = window.setTimeout(() => setChatToast(''), 1800);
  };

  useEffect(() => {
    return () => {
      if (toastTimerRef.current) window.clearTimeout(toastTimerRef.current);
    };
  }, []);

  // 静默清理历史遗留的空白「新对话」记录，确保数据库与抽屉列表整洁
  useEffect(() => {
    const empties = sessions.filter(
      (s) => (!s.messages || s.messages.length === 0) && !cleanedEmptyIdsRef.current.has(s.id),
    );
    if (empties.length === 0) return;
    for (const empty of empties) {
      cleanedEmptyIdsRef.current.add(empty.id);
      void onDeleteSession(empty.id);
    }
  }, [sessions, onDeleteSession]);

  // 控制 Gemini 风格左侧抽屉挂载与 60fps 滑入动画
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
    const timer = window.setTimeout(() => setDrawerMounted(false), 240);
    return () => window.clearTimeout(timer);
  }, [drawerOpen]);

  // 响应从错题详情页「添加到对话」跳入（延迟落库，仅准备上下文与切回输入框）
  useEffect(() => {
    if (!pendingMistakeContext) return;
    setActiveSessionId(null);
    setDrawerOpen(false);
    setDraftMistakeCtx(pendingMistakeContext);
    setErrorMsg('');
    onToggleMobileNav?.(false);
    onConsumePendingMistake?.();
    showToast(`已附加 ${pendingMistakeContext.primaryKpId} 错题上下文`);
    window.setTimeout(() => inputRef.current?.focus(), 80);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [pendingMistakeContext]);

  // 系统返回键：先关抽屉，再视情况恢复底部主菜单，最后交由全局回到概览
  const navRef = useRef({
    drawerOpen,
    pickerOpen,
    attachSheetOpen,
    isMobilePortrait,
    mobileNavVisible,
  });
  navRef.current = {
    drawerOpen,
    pickerOpen,
    attachSheetOpen,
    isMobilePortrait,
    mobileNavVisible,
  };
  useEffect(() => {
    if (!isTabActive) return;
    const unregDrawer = registerBackHandler(104, () => {
      if (navRef.current.drawerOpen) {
        setDrawerOpen(false);
        return true;
      }
      return false;
    });
    const unregChat = registerBackHandler(65, () => {
      if (
        navRef.current.pickerOpen ||
        navRef.current.drawerOpen ||
        navRef.current.attachSheetOpen
      ) {
        return false;
      }
      if (navRef.current.isMobilePortrait && !navRef.current.mobileNavVisible) {
        onToggleMobileNav?.(true);
        return true;
      }
      return false;
    });
    return () => {
      unregDrawer();
      unregChat();
    };
  }, [isTabActive, onToggleMobileNav]);

  useEffect(() => {
    if (!drawerOpen) {
      scrollEndRef.current?.scrollIntoView({ behavior: 'smooth', block: 'end' });
    }
  }, [activeSession?.messages.length, streamingText, drawerOpen]);

  const handleStopGenerating = async () => {
    abortedRef.current = true;
    const sid = activeAgySidRef.current || activeSession?.agySessionId;
    if (currentSelection.provider === 'antigravity' && sid) {
      try {
        await antigravityBridgeApi.cancelChat(aiSettings, sid);
      } catch {
        // ignore
      }
    }
    setSending(false);
    setToolStatus('');
  };

  const handleNewChat = () => {
    if (sending) {
      void handleStopGenerating();
    }
    const alreadyBlank =
      !activeSessionId &&
      !inputText.trim() &&
      draftImages.length === 0 &&
      !draftMistakeCtx &&
      !errorMsg;
    setDrawerOpen(false);
    onToggleMobileNav?.(false);
    setWelcomePulseKey((k) => k + 1);
    if (alreadyBlank) {
      showToast('当前已是新对话，直接输入即可提问');
    } else {
      setActiveSessionId(null);
      setDraftMistakeCtx(null);
      setDraftImages([]);
      setInputText('');
      setErrorMsg('');
      showToast('已开启新对话');
    }
    window.setTimeout(() => inputRef.current?.focus(), 60);
  };

  const handleNewChatRef = useRef<() => void>(() => {});
  handleNewChatRef.current = handleNewChat;

  useEffect(() => {
    if (!externalActionRef) return;
    externalActionRef.current = {
      openDrawer: () => setDrawerOpen(true),
      newChat: () => handleNewChatRef.current(),
    };
    return () => {
      externalActionRef.current = null;
    };
  }, [externalActionRef]);

  const handlePickImages = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const files = Array.from(e.target.files ?? []);
    e.target.value = '';
    setAttachSheetOpen(false);
    if (files.length === 0) return;
    const remaining = Math.max(0, 12 - draftImages.length);
    if (remaining === 0) {
      showToast('单条消息最多附带 12 张图片');
      return;
    }
    setErrorMsg('');
    try {
      const added: DraftChatImage[] = [];
      for (const file of files.slice(0, remaining)) {
        const res = await compressImageFile(file, 1600, 0.88);
        added.push({
          id: `cimg_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
          dataUrl: res.dataUrl,
          data: res.base64,
          mimeType: res.mimeType,
        });
      }
      if (added.length > 0) {
        setDraftImages((prev) => [...prev, ...added].slice(0, 12));
        showToast(`已添加 ${added.length} 张图片`);
      }
    } catch (err) {
      setErrorMsg(`添加图片失败: ${formatErrorMessage(err)}`);
    }
  };

  const handleSend = async () => {
    const trimmed = inputText.trim();
    if (!trimmed && draftImages.length === 0 && !draftMistakeCtx) return;
    if (sending) return;

    setErrorMsg('');
    abortedRef.current = false;

    const effectivePrompt =
      trimmed ||
      (draftMistakeCtx
        ? '请结合这道错题的题干、图片和已有解析，帮我梳理易错点并详细讲解核心突破步骤。'
        : '请查看附带图片并解答这道上海高考数学题。');

    const now = Date.now();
    const targetSession: ChatSession = activeSession ?? {
      id: `chat_${now}_${Math.random().toString(36).slice(2, 6)}`,
      title: draftMistakeCtx
        ? `${draftMistakeCtx.primaryKpId} ${draftMistakeCtx.kpName} 追问`
        : effectivePrompt.slice(0, 28) || '新对话',
      messages: [],
      createdAt: now,
      updatedAt: now,
    };

    const userMsg: ChatMessageRecord = {
      id: `msg_${now}_u`,
      role: 'user',
      text: effectivePrompt,
      images:
        draftImages.length > 0
          ? draftImages.map((img) => ({
              dataUrl: img.dataUrl,
              data: img.data,
              mimeType: img.mimeType,
            }))
          : undefined,
      mistakeContext: draftMistakeCtx ?? undefined,
      createdAt: now,
    };

    const nextTitle =
      targetSession.messages.length === 0 && (targetSession.title === '新对话' || !targetSession.title)
        ? draftMistakeCtx
          ? `${draftMistakeCtx.primaryKpId} ${effectivePrompt.slice(0, 20)}`
          : effectivePrompt.slice(0, 32)
        : targetSession.title;

    const historyForModel = targetSession.messages.map((m) => ({
      role: m.role,
      text: m.mistakeContext
        ? `【关联错题：${m.mistakeContext.primaryKpId}】${m.mistakeContext.stemLatex}\n【解析】${m.mistakeContext.shanghaiSolutionMd}\n\n${m.text}`
        : m.text,
      images: (m.images ?? []).map((i) => ({ data: i.data, mimeType: i.mimeType })),
    }));

    const sessionWithUser: ChatSession = {
      ...targetSession,
      title: nextTitle,
      messages: [...targetSession.messages, userMsg],
      updatedAt: now,
    };

    setActiveSessionId(sessionWithUser.id);
    setDrawerOpen(false);
    await onSaveSession(sessionWithUser);

    const sendingImages = draftImages.map((img) => ({
      data: img.data,
      mimeType: img.mimeType,
    }));
    const sendingMistake = draftMistakeCtx ?? undefined;

    setInputText('');
    setDraftImages([]);
    setDraftMistakeCtx(null);
    setSending(true);
    setStreamingText('');
    setToolStatus('');

    try {
      const resp = await runChatTurnStream({
        settings: aiSettings,
        selection: currentSelection,
        history: historyForModel,
        latestPrompt: effectivePrompt,
        latestImages: sendingImages,
        mistakeContext: sendingMistake,
        agySessionId: sessionWithUser.agySessionId,
        onChunk: (_delta, acc) => {
          if (!abortedRef.current) setStreamingText(acc);
        },
        onToolStatus: (st) => {
          if (!abortedRef.current) setToolStatus(st);
        },
      });

      if (abortedRef.current && !resp.text) {
        return;
      }

      if (resp.agySessionId) {
        activeAgySidRef.current = resp.agySessionId;
      }

      const aiMsg: ChatMessageRecord = {
        id: `msg_${Date.now()}_a`,
        role: 'assistant',
        text: resp.text || streamingText || '（未收到文本输出）',
        modelLabel: `${selSummary.modelLabel} · ${selSummary.effortLabel}`,
        createdAt: Date.now(),
      };

      const completedSession: ChatSession = {
        ...sessionWithUser,
        agySessionId: resp.agySessionId || sessionWithUser.agySessionId,
        messages: [...sessionWithUser.messages, aiMsg],
        updatedAt: Date.now(),
      };
      await onSaveSession(completedSession);
    } catch (err) {
      if (!abortedRef.current) {
        setErrorMsg(formatErrorMessage(err));
      }
    } finally {
      setSending(false);
      setStreamingText('');
      setToolStatus('');
    }
  };

  const hideComposerOnMobile = Boolean(isMobilePortrait && mobileNavVisible);

  const geminiDrawer =
    drawerMounted && typeof document !== 'undefined'
      ? createPortal(
          <div className="fixed inset-0 z-[110] flex">
            <div
              onClick={() => setDrawerOpen(false)}
              className={`fixed inset-0 bg-black/50 transition-opacity duration-200 ${
                drawerVisible ? 'opacity-100' : 'opacity-0'
              }`}
            />
            <aside
              className={
                isMobilePortrait
                  ? `relative z-10 w-[84vw] max-w-[320px] h-full bg-surfaceContainerLow flex flex-col safe-pt safe-pb transition-transform duration-250 ease-m3 will-change-transform ${
                      drawerVisible ? 'translate-x-0' : '-translate-x-full'
                    }`
                  : `relative z-10 w-[82vw] max-w-[320px] h-full bg-[rgb(var(--fl-page-bg))] border-r border-outlineVariant/40 shadow-2xl flex flex-col safe-pt safe-pb transition-transform duration-250 ease-out will-change-transform ${
                      drawerVisible ? 'translate-x-0' : '-translate-x-full'
                    }`
              }
            >
              {isMobilePortrait ? (
                <>
                  {/* 手机端纯 Tonal 搜索栏 + 48×48 关闭按钮 */}
                  <div className="px-3.5 pt-3 pb-2.5 flex items-center gap-2">
                    <div className="flex-1 min-w-0 relative">
                      <Search className="w-5 h-5 text-onSurfaceVariant absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none" />
                      <input
                        value={drawerSearch}
                        onChange={(e) => setDrawerSearch(e.target.value)}
                        placeholder="搜索历史对话..."
                        className="w-full h-12 rounded-full bg-surfaceContainerHigh pl-10 pr-10 text-[14px] text-onSurface placeholder:text-onSurfaceVariant focus:outline-none focus:ring-2 focus:ring-primary/40"
                      />
                      {drawerSearch && (
                        <button
                          type="button"
                          aria-label="清除搜索"
                          onClick={() => setDrawerSearch('')}
                          className="w-10 h-10 rounded-full text-onSurfaceVariant flex items-center justify-center absolute right-1 top-1/2 -translate-y-1/2"
                        >
                          <X className="w-4 h-4" />
                        </button>
                      )}
                    </div>
                    <M3ChatIconButton
                      onClick={() => setDrawerOpen(false)}
                      aria-label="关闭历史抽屉"
                      className="m3-icon-btn text-onSurfaceVariant shrink-0"
                    >
                      <X className="w-5 h-5" />
                    </M3ChatIconButton>
                  </div>

                  {/* 新对话胶囊按钮 */}
                  <div className="px-3.5 pb-3">
                    <M3ChatRippleChip
                      onClick={handleNewChat}
                      innerClassName="inline-flex items-center justify-center gap-2"
                      className="w-full min-h-[48px] flex items-center justify-center px-4 rounded-full bg-primaryContainer text-onPrimaryContainer text-[14px] font-semibold"
                    >
                      <SquarePen className="w-4 h-4" />
                      <span>发起新对话</span>
                    </M3ChatRippleChip>
                  </div>

                  {/* 零白线 M3SegmentedList 会话分组 */}
                  <div className="flex-1 min-h-0 overflow-y-auto px-3 pb-4 space-y-4">
                    {groupedDrawerSessions.length === 0 ? (
                      <div className="py-12 px-4 text-center space-y-2.5">
                        <MessageSquare className="w-8 h-8 text-onSurfaceVariant mx-auto opacity-50" />
                        <div className="text-[13px] font-medium text-onSurfaceVariant">
                          {drawerSearch.trim() ? '未找到匹配的对话记录' : '暂无历史对话'}
                        </div>
                      </div>
                    ) : (
                      groupedDrawerSessions.map((grp) => (
                        <M3SegmentedList key={grp.label} title={grp.label}>
                          {grp.items.map((s) => {
                            const isCur = s.id === activeSessionId;
                            return (
                              <M3SegmentedListItem
                                key={s.id}
                                active={isCur}
                                leadingIcon={MessageSquare}
                                title={
                                  <span className="text-[14px] truncate block">
                                    {s.title || '历史对话'}
                                  </span>
                                }
                                subtitle={
                                  <span className="text-[11px] tabular-nums">
                                    {formatRelativeTime(s.updatedAt)}
                                  </span>
                                }
                                onClick={() => {
                                  setActiveSessionId(s.id);
                                  setDrawerOpen(false);
                                  setErrorMsg('');
                                  onToggleMobileNav?.(false);
                                }}
                                trailing={
                                  <button
                                    type="button"
                                    onClick={(e) => {
                                      e.stopPropagation();
                                      void onDeleteSession(s.id);
                                      if (activeSessionId === s.id) {
                                        setActiveSessionId(null);
                                      }
                                    }}
                                    aria-label="删除对话"
                                    title="删除对话"
                                    className="w-11 h-11 rounded-full flex items-center justify-center text-onSurfaceVariant hover:text-error shrink-0"
                                  >
                                    <Trash2 className="w-4 h-4" />
                                  </button>
                                }
                                className="min-h-[56px] py-2 pr-2"
                              />
                            );
                          })}
                        </M3SegmentedList>
                      ))
                    )}
                  </div>
                </>
              ) : (
                <>
                  {/* 抽屉顶部搜索 + 关闭 */}
                  <div className="px-3.5 pt-3 pb-2.5 flex items-center gap-2">
                    <div className="flex-1 min-w-0 relative">
                      <Search className="w-4 h-4 text-onSurfaceVariant absolute left-3 top-1/2 -translate-y-1/2" />
                      <input
                        value={drawerSearch}
                        onChange={(e) => setDrawerSearch(e.target.value)}
                        placeholder="搜索历史对话..."
                        className="w-full rounded-full bg-[rgb(var(--fl-card-bg))] border border-outlineVariant/40 pl-9 pr-8 py-2 text-xs text-onSurface placeholder:text-onSurfaceVariant/75 focus:outline-none focus:border-primary"
                      />
                      {drawerSearch && (
                        <button
                          type="button"
                          onClick={() => setDrawerSearch('')}
                          className="p-1 rounded-full text-onSurfaceVariant hover:text-onSurface absolute right-1.5 top-1/2 -translate-y-1/2"
                        >
                          <X className="w-3.5 h-3.5" />
                        </button>
                      )}
                    </div>
                    <button
                      type="button"
                      onClick={() => setDrawerOpen(false)}
                      className="w-9 h-9 rounded-full hover:bg-[rgb(var(--fl-card-bg))] text-onSurfaceVariant flex items-center justify-center shrink-0"
                      title="关闭"
                    >
                      <X className="w-4 h-4" />
                    </button>
                  </div>

                  {/* Gemini 标志性醒目新对话胶囊按钮 */}
                  <div className="px-3.5 pb-3">
                    <button
                      type="button"
                      onClick={handleNewChat}
                      className="w-full flex items-center justify-center gap-2 px-4 py-2.5 rounded-full bg-primaryContainer text-onPrimaryContainer text-sm font-semibold hover:brightness-95 active:scale-[0.99] transition fl-pressable"
                    >
                      <SquarePen className="w-4 h-4" />
                      <span>发起新对话</span>
                    </button>
                  </div>

                  {/* 按时间分段的历史对话流 */}
                  <div className="flex-1 min-h-0 overflow-y-auto px-2.5 pb-4 space-y-3">
                    {groupedDrawerSessions.length === 0 ? (
                      <div className="py-12 px-4 text-center space-y-2">
                        <MessageSquare className="w-8 h-8 text-onSurfaceVariant/45 mx-auto" />
                        <div className="text-xs font-medium text-onSurfaceVariant">
                          {drawerSearch.trim() ? '未找到匹配的对话记录' : '暂无历史对话'}
                        </div>
                      </div>
                    ) : (
                      groupedDrawerSessions.map((grp) => (
                        <div key={grp.label} className="space-y-0.5">
                          <div className="px-3 pt-1 pb-1 text-[11px] font-bold text-onSurfaceVariant">
                            {grp.label}
                          </div>
                          {grp.items.map((s) => {
                            const isCur = s.id === activeSessionId;
                            return (
                              <div
                                key={s.id}
                                onClick={() => {
                                  setActiveSessionId(s.id);
                                  setDrawerOpen(false);
                                  setErrorMsg('');
                                  onToggleMobileNav?.(false);
                                }}
                                className={`group flex items-center justify-between gap-2 px-3 py-2.5 rounded-full cursor-pointer transition-colors ${
                                  isCur
                                    ? 'bg-primaryContainer/75 text-onPrimaryContainer font-semibold'
                                    : 'hover:bg-[rgb(var(--fl-card-bg))] text-onSurface'
                                }`}
                              >
                                <div className="flex items-center gap-2.5 min-w-0 flex-1">
                                  <MessageSquare className="w-4 h-4 shrink-0 opacity-75" />
                                  <span className="text-[13.5px] truncate">{s.title || '历史对话'}</span>
                                </div>
                                <div className="flex items-center gap-1 shrink-0">
                                  <span className="text-[10.5px] opacity-65 tabular-nums">
                                    {formatRelativeTime(s.updatedAt)}
                                  </span>
                                  <button
                                    type="button"
                                    onClick={(e) => {
                                      e.stopPropagation();
                                      void onDeleteSession(s.id);
                                      if (activeSessionId === s.id) {
                                        setActiveSessionId(null);
                                      }
                                    }}
                                    className="p-1 rounded-full opacity-70 hover:opacity-100 hover:text-error hover:bg-errorContainer/40"
                                    title="删除对话"
                                  >
                                    <Trash2 className="w-3.5 h-3.5" />
                                  </button>
                                </div>
                              </div>
                            );
                          })}
                        </div>
                      ))
                    )}
                  </div>
                </>
              )}
            </aside>
          </div>,
          document.body,
        )
      : null;

  return (
    <div className="h-full w-full flex flex-col max-w-4xl mx-auto">
      {/* Gemini App 风格极简顶栏：当手机端交由外层 M3TopAppBar 统一承接时跳过渲染 */}
      {!externalTopBar && (
      <div className={`shrink-0 ${topBarHandlesSafeArea ? 'safe-pt' : ''} ${isMobilePortrait ? 'bg-surface' : ''}`}>
      {isMobilePortrait ? (
        <div className="flex items-center justify-between gap-2 min-h-[60px] py-1.5">
          <M3ChatIconButton
            onClick={() => setDrawerOpen(true)}
            aria-label="打开历史对话抽屉"
            title="打开历史对话抽屉"
            className="m3-icon-btn text-onSurface shrink-0"
          >
            <Menu className="w-6 h-6" />
          </M3ChatIconButton>

          <div className="min-w-0 flex-1 flex items-center justify-center">
            {activeSession ? (
              <span className="text-[16px] font-bold text-onSurface truncate max-w-[60vw]">
                {activeSession.title}
              </span>
            ) : (
              <div className="inline-flex items-center gap-2 min-w-0">
                <img
                  src={appIconUrl}
                  alt="沪数研习"
                  className="w-6 h-6 rounded-[7px] object-cover shrink-0"
                />
                <span className="text-[16px] font-bold text-onSurface truncate">
                  沪数研习 · 对话
                </span>
              </div>
            )}
          </div>

          <M3ChatIconButton
            onClick={handleNewChat}
            aria-label="新建对话"
            title="新建对话"
            className="m3-icon-btn text-onSurface shrink-0"
          >
            <SquarePen className="w-5 h-5" />
          </M3ChatIconButton>
        </div>
      ) : (
      <div className="flex items-center justify-between gap-2 py-2 px-0.5">
        <button
          type="button"
          onClick={() => setDrawerOpen(true)}
          className="w-10 h-10 rounded-full hover:bg-[rgb(var(--fl-card-bg))] text-onSurface flex items-center justify-center shrink-0 fl-pressable"
          title="打开历史对话抽屉"
        >
          <Menu className="w-5 h-5" />
        </button>

        <div className="min-w-0 flex-1 flex items-center justify-center">
          {activeSession ? (
            <span className="text-[15px] font-bold text-onSurface truncate max-w-[58vw] sm:max-w-[380px]">
              {activeSession.title}
            </span>
          ) : (
            <div className="inline-flex items-center gap-2 min-w-0">
              <img
                src={appIconUrl}
                alt="沪数研习"
                className="w-5 h-5 rounded-md bg-white p-0.5 object-contain shrink-0 border border-outlineVariant/30"
              />
              <span className="text-[15px] font-bold text-onSurface truncate">沪数研习 · 对话</span>
            </div>
          )}
        </div>

        <button
          type="button"
          onClick={handleNewChat}
          className="w-10 h-10 rounded-full hover:bg-[rgb(var(--fl-card-bg))] text-onSurface flex items-center justify-center shrink-0 fl-pressable"
          title="新建对话"
        >
          <SquarePen className="w-5 h-5" />
        </button>
      </div>
      )}
      </div>
      )}

      {chatToast && (
        <div className="shrink-0 flex justify-center pb-1">
          <span className="px-3 py-1 rounded-full bg-primaryContainer text-onPrimaryContainer text-[11px] font-semibold shadow-sm animate-fade-in">
            {chatToast}
          </span>
        </div>
      )}

      {/* 对话消息流 / Gemini 居中新对话欢迎态 */}
      <div className="flex-1 min-h-0 overflow-y-auto py-2 px-1 space-y-4">
        {!activeSession && !sending ? (
          isMobilePortrait ? (
            <div
              key={welcomePulseKey}
              className="min-h-full flex flex-col items-center justify-center py-6 px-2 text-center space-y-5 animate-fade-in"
            >
              <div className="space-y-3 flex flex-col items-center">
                <ExpressiveScallopBadge
                  variant="scallop12"
                  size={72}
                  fillClassName="text-primaryContainer"
                >
                  <img
                    src={appIconUrl}
                    alt="沪数研习"
                    className="w-11 h-11 rounded-[12px] object-cover"
                  />
                </ExpressiveScallopBadge>
                <div className="text-[20px] font-extrabold text-onSurface tracking-tight">
                  有什么数学问题想一起探讨？
                </div>
                <p className="text-[13px] text-onSurfaceVariant max-w-sm mx-auto leading-relaxed">
                  支持随时切换模型与思考深度；从错题详情点击「对话」即可带原题、图片与解析直接追问。
                </p>
              </div>

              <div className="w-full max-w-md flex flex-col gap-2.5">
                {WELCOME_SUGGESTIONS.map((prompt) => (
                  <M3ChatRippleChip
                    key={prompt}
                    onClick={() => {
                      setInputText(prompt);
                      onToggleMobileNav?.(false);
                      window.setTimeout(() => inputRef.current?.focus(), 60);
                    }}
                    className="w-full min-h-[48px] px-4 py-3 rounded-[20px] bg-surfaceContainerLow text-[13px] text-onSurface leading-relaxed"
                  >
                    {prompt}
                  </M3ChatRippleChip>
                ))}
              </div>
            </div>
          ) : (
            <div
              key={welcomePulseKey}
              className="min-h-full flex flex-col items-center justify-center py-6 px-2 text-center space-y-5 animate-fade-in"
            >
              <div className="space-y-2.5">
                <img
                  src={appIconUrl}
                  alt="沪数研习"
                  className="w-12 h-12 rounded-2xl bg-white p-1.5 mx-auto object-contain shadow-sm border border-outlineVariant/30"
                />
                <div className="text-lg sm:text-xl font-extrabold text-onSurface tracking-tight">
                  有什么数学问题想一起探讨？
                </div>
                <p className="text-xs text-onSurfaceVariant max-w-sm mx-auto leading-relaxed">
                  支持随时切换模型与思考深度；从错题详情点击「添加到对话」即可带原题、图片与解析直接追问。
                </p>
              </div>

              <div className="w-full max-w-md flex flex-col gap-2">
                {WELCOME_SUGGESTIONS.map((prompt) => (
                  <button
                    key={prompt}
                    type="button"
                    onClick={() => {
                      setInputText(prompt);
                      onToggleMobileNav?.(false);
                      window.setTimeout(() => inputRef.current?.focus(), 60);
                    }}
                    className="text-left px-4 py-2.5 rounded-2xl bg-[rgb(var(--fl-card-bg))] hover:bg-[rgb(var(--fl-block-bg))] border border-outlineVariant/45 text-xs text-onSurface leading-relaxed transition fl-pressable"
                  >
                    {prompt}
                  </button>
                ))}
              </div>
            </div>
          )
        ) : (
          (activeSession?.messages ?? []).map((msg) => {
            const isUser = msg.role === 'user';
            if (isMobilePortrait) {
              return (
                <div
                  key={msg.id}
                  className={`flex flex-col ${isUser ? 'items-end' : 'items-start'} space-y-1.5 animate-msg-in`}
                >
                  {isUser ? (
                    <div className="max-w-[88%] rounded-[20px] bg-primaryContainer text-onPrimaryContainer px-4 py-3 space-y-2">
                      {msg.mistakeContext && (
                        <details className="rounded-[14px] bg-surfaceContainerLow text-onSurface p-3 text-[12px]">
                          <summary className="cursor-pointer font-semibold text-primary flex items-center gap-1.5 min-h-[36px] select-none">
                            <BookOpen className="w-4 h-4 shrink-0" />
                            <span>
                              已附带错题：{msg.mistakeContext.primaryKpId} {msg.mistakeContext.kpName}
                            </span>
                          </summary>
                          <div className="mt-2 space-y-2">
                            {msg.mistakeContext.images.length > 0 && (
                              <div className="flex flex-wrap gap-1.5">
                                {msg.mistakeContext.images.map((u, idx) => (
                                  <ZoomableImage
                                    key={idx}
                                    src={u}
                                    alt={`关联错题图 ${idx + 1}`}
                                    badgeText=""
                                    className="w-16 h-16 object-cover rounded-[10px] bg-white"
                                  />
                                ))}
                              </div>
                            )}
                            <div className="m3-selectable">
                              <MathContent text={msg.mistakeContext.stemLatex} className="text-[12px]" />
                            </div>
                            <div className="text-[11px] text-onSurfaceVariant">
                              （已同步附带规范解析与参考答案）
                            </div>
                          </div>
                        </details>
                      )}

                      {msg.images && msg.images.length > 0 && (
                        <div className="flex flex-wrap gap-2">
                          {msg.images.map((im, idx) => (
                            <ZoomableImage
                              key={idx}
                              src={im.dataUrl}
                              alt={`提问附图 ${idx + 1}`}
                              badgeText=""
                              className="max-h-36 rounded-[12px] bg-white"
                            />
                          ))}
                        </div>
                      )}

                      <div className="m3-selectable">
                        <MathContent text={msg.text} className="text-[14px]" />
                      </div>
                    </div>
                  ) : (
                    <div className="w-full max-w-[96%] rounded-[20px] bg-surfaceContainerLow text-onSurface px-4 py-3.5 space-y-2">
                      {msg.modelLabel && (
                        <div className="text-[11px] font-medium text-onSurfaceVariant flex items-center gap-1.5">
                          <img
                            src={appIconUrl}
                            alt=""
                            className="w-4 h-4 rounded-[5px] object-cover"
                          />
                          <span>{msg.modelLabel}</span>
                        </div>
                      )}
                      <div className="m3-selectable">
                        <MathContent text={msg.text} className="text-[14px]" />
                      </div>
                    </div>
                  )}
                </div>
              );
            }
            return (
              <div
                key={msg.id}
                className={`flex flex-col ${isUser ? 'items-end' : 'items-start'} space-y-1.5 animate-msg-in`}
              >
                {isUser ? (
                  <div className="max-w-[88%] rounded-[22px] bg-primaryContainer/75 text-onSurface px-4 py-3 space-y-2 border border-primary/25">
                    {msg.mistakeContext && (
                      <details className="rounded-xl bg-[rgb(var(--fl-card-bg))]/90 border border-outlineVariant/40 p-2.5 text-xs">
                        <summary className="cursor-pointer font-semibold text-primary flex items-center gap-1.5 select-none">
                          <BookOpen className="w-3.5 h-3.5 shrink-0" />
                          <span>
                            已附带错题：{msg.mistakeContext.primaryKpId} {msg.mistakeContext.kpName}
                          </span>
                        </summary>
                        <div className="mt-2 space-y-2 pt-2 border-t border-outlineVariant/30">
                          {msg.mistakeContext.images.length > 0 && (
                            <div className="flex flex-wrap gap-1.5">
                              {msg.mistakeContext.images.map((u, idx) => (
                                <ZoomableImage
                                  key={idx}
                                  src={u}
                                  alt={`关联错题图 ${idx + 1}`}
                                  badgeText=""
                                  className="w-16 h-16 object-cover rounded-lg bg-white border border-outlineVariant/40"
                                />
                              ))}
                            </div>
                          )}
                          <MathContent text={msg.mistakeContext.stemLatex} className="text-xs" />
                          <div className="text-[11px] text-onSurfaceVariant">
                            （已同步附带规范解析与参考答案）
                          </div>
                        </div>
                      </details>
                    )}

                    {msg.images && msg.images.length > 0 && (
                      <div className="flex flex-wrap gap-2">
                        {msg.images.map((im, idx) => (
                          <ZoomableImage
                            key={idx}
                            src={im.dataUrl}
                            alt={`提问附图 ${idx + 1}`}
                            badgeText=""
                            className="max-h-36 rounded-xl bg-white border border-outlineVariant/40"
                          />
                        ))}
                      </div>
                    )}

                    <MathContent text={msg.text} className="text-sm" />
                  </div>
                ) : (
                  <div className="w-full max-w-[96%] rounded-[22px] bg-[rgb(var(--fl-card-bg))] border border-outlineVariant/40 px-4 py-3.5 space-y-2">
                    {msg.modelLabel && (
                      <div className="text-[10.5px] font-medium text-onSurfaceVariant flex items-center gap-1.5">
                        <img
                          src={appIconUrl}
                          alt=""
                          className="w-3.5 h-3.5 rounded object-contain bg-white p-0.5"
                        />
                        <span>{msg.modelLabel}</span>
                      </div>
                    )}
                    <MathContent text={msg.text} className="text-sm" />
                  </div>
                )}
              </div>
            );
          })
        )}

        {sending && (
          <div
            className={
              isMobilePortrait
                ? 'w-full max-w-[96%] rounded-[20px] bg-surfaceContainerLow px-4 py-3.5 space-y-2 animate-msg-in'
                : 'w-full max-w-[96%] rounded-[22px] bg-[rgb(var(--fl-card-bg))] border border-primary/40 px-4 py-3.5 space-y-2 animate-msg-in'
            }
          >
            <div className="text-[12px] font-semibold text-primary flex items-center gap-2">
              <Loader2 className="w-4 h-4 animate-spin shrink-0" />
              <span>
                {toolStatus ||
                  `${selSummary.modelLabel} (${selSummary.effortLabel}) 正在思考与推导...`}
              </span>
            </div>
            {streamingText && (
              <div className={isMobilePortrait ? 'm3-selectable' : ''}>
                <MathContent
                  text={streamingText}
                  className={isMobilePortrait ? 'text-[14px]' : 'text-sm'}
                />
              </div>
            )}
          </div>
        )}

        {errorMsg && (
          <div
            className={
              isMobilePortrait
                ? 'rounded-[16px] bg-errorContainer text-onErrorContainer px-4 py-3 text-[13px]'
                : 'rounded-2xl bg-errorContainer text-onErrorContainer px-3.5 py-2.5 text-xs border border-error/50'
            }
          >
            {errorMsg}
          </div>
        )}

        <div ref={scrollEndRef} />
      </div>

      {/* 底部互斥切换区（无硬切双层 GPU 弹簧收展）：隐藏主菜单时输入框丝滑上浮；显示主菜单时输入框柔和折叠并浮现「展开对话框」 */}
      <div className="shrink-0">
        {isMobilePortrait && (
          <div
            aria-hidden={!hideComposerOnMobile}
            className={`grid transition-[grid-template-rows,opacity,transform] duration-260 ease-m3 ${
              hideComposerOnMobile
                ? 'grid-rows-[1fr] opacity-100 translate-y-0'
                : 'grid-rows-[0fr] opacity-0 translate-y-2 pointer-events-none'
            }`}
          >
            <div className="overflow-hidden">
              <div className="pt-2 pb-1.5 flex justify-center">
                <M3ChatRippleChip
                  onClick={() => {
                    onToggleMobileNav?.(false);
                    window.setTimeout(() => inputRef.current?.focus(), 140);
                  }}
                  innerClassName="inline-flex items-center gap-2"
                  className="inline-flex items-center min-h-[48px] px-5 rounded-full bg-primary text-onPrimary text-[14px] font-semibold"
                >
                  <MessageSquare className="w-4 h-4" />
                  <span>展开对话框</span>
                  <ChevronUp className="w-4 h-4" />
                </M3ChatRippleChip>
              </div>
            </div>
          </div>
        )}

        <div
          aria-hidden={hideComposerOnMobile}
          className={`grid transition-[grid-template-rows,opacity,transform] duration-260 ease-[cubic-bezier(0.22,1,0.36,1)] ${
            hideComposerOnMobile
              ? 'grid-rows-[0fr] opacity-0 translate-y-3 pointer-events-none'
              : 'grid-rows-[1fr] opacity-100 translate-y-0'
          }`}
        >
          <div className="overflow-hidden">
            <div className="pt-2 pb-2.5">
              {isMobilePortrait ? (
                <div className="rounded-[24px] bg-surfaceContainerHigh p-3 space-y-2">
                  {draftMistakeCtx && (
                    <div className="rounded-[16px] bg-secondaryContainer text-onSecondaryContainer px-3.5 py-2 flex items-center justify-between gap-2 text-[12px] animate-fade-in">
                      <div className="min-w-0 flex-1">
                        <div className="font-bold truncate">
                          待发送错题：{draftMistakeCtx.primaryKpId} {draftMistakeCtx.kpName}
                        </div>
                        <div className="text-[11px] opacity-80 truncate">
                          发送时自动携带题干、{draftMistakeCtx.images.length} 张原图及解析
                        </div>
                      </div>
                      <button
                        type="button"
                        onClick={() => setDraftMistakeCtx(null)}
                        aria-label="移除错题附带"
                        className="w-10 h-10 rounded-full flex items-center justify-center shrink-0"
                        title="移除错题附带"
                      >
                        <X className="w-4 h-4" />
                      </button>
                    </div>
                  )}

                  {draftImages.length > 0 && (
                    <div className="flex flex-wrap gap-2 animate-fade-in">
                      {draftImages.map((img) => (
                        <div
                          key={img.id}
                          className="relative w-14 h-14 rounded-[12px] overflow-hidden bg-white"
                        >
                          <img src={img.dataUrl} alt="附图" className="w-full h-full object-cover" />
                          <button
                            type="button"
                            aria-label="移除附图"
                            onClick={() =>
                              setDraftImages((prev) => prev.filter((item) => item.id !== img.id))
                            }
                            className="absolute right-0.5 top-0.5 w-6 h-6 rounded-full bg-black/70 text-white flex items-center justify-center"
                          >
                            <X className="w-3.5 h-3.5" />
                          </button>
                        </div>
                      ))}
                    </div>
                  )}

                  <textarea
                    ref={inputRef}
                    rows={2}
                    value={inputText}
                    onChange={(e) => setInputText(e.target.value)}
                    placeholder="输入数学问题，或上传图片与错题继续追问..."
                    className="m3-selectable w-full resize-none bg-transparent text-[15px] text-onSurface placeholder:text-onSurfaceVariant focus:outline-none px-1.5 leading-relaxed"
                  />

                  <div className="flex items-center justify-between gap-1">
                    <div className="flex items-center gap-0.5 min-w-0 flex-1">
                      <M3ChatIconButton
                        onClick={() => onToggleMobileNav?.(true)}
                        title="隐藏对话框并显示主菜单"
                        aria-label="隐藏对话框并显示主菜单"
                        className="w-12 h-12 rounded-full bg-surfaceContainer text-onSurfaceVariant flex items-center justify-center shrink-0"
                      >
                        <LayoutGrid className="w-5 h-5" />
                      </M3ChatIconButton>

                      <M3ChatIconButton
                        onClick={() => setAttachSheetOpen(true)}
                        aria-label="添加图片"
                        title="添加图片"
                        className="w-12 h-12 rounded-full text-onSurfaceVariant flex items-center justify-center shrink-0"
                      >
                        <Plus className="w-5 h-5" />
                      </M3ChatIconButton>

                      <M3ChatRippleChip
                        onClick={() => setPickerOpen(true)}
                        innerClassName="inline-flex items-center gap-1.5 min-w-0"
                        className="min-h-[48px] inline-flex items-center px-3 rounded-full bg-surfaceContainer text-[12px] font-medium text-onSurface min-w-0 max-w-full"
                      >
                        <img
                          src={appIconUrl}
                          alt=""
                          className="w-4 h-4 rounded-[5px] object-cover shrink-0"
                        />
                        <span className="truncate font-semibold">{selSummary.modelLabel}</span>
                        <span className="text-onSurfaceVariant shrink-0">
                          {selSummary.effortLabel}
                        </span>
                        <ChevronDown className="w-3.5 h-3.5 text-onSurfaceVariant shrink-0" />
                      </M3ChatRippleChip>
                    </div>

                    {sending ? (
                      <M3ChatIconButton
                        onClick={handleStopGenerating}
                        aria-label="停止生成"
                        title="停止生成"
                        className="w-12 h-12 rounded-full bg-error text-onError flex items-center justify-center shrink-0"
                      >
                        <Square className="w-4 h-4 fill-current" />
                      </M3ChatIconButton>
                    ) : (
                      <M3ChatIconButton
                        disabled={!inputText.trim() && draftImages.length === 0 && !draftMistakeCtx}
                        onClick={() => void handleSend()}
                        aria-label="发送"
                        title="发送"
                        className="w-12 h-12 rounded-full bg-primary text-onPrimary disabled:bg-surfaceContainer disabled:text-onSurfaceVariant flex items-center justify-center shrink-0 transition-colors"
                      >
                        <ArrowRight className="w-5 h-5" />
                      </M3ChatIconButton>
                    )}
                  </div>
                </div>
              ) : (
              <div className="rounded-[26px] bg-[rgb(var(--fl-card-bg))] border border-outlineVariant/60 p-3 space-y-2 shadow-sm">
                {draftMistakeCtx && (
                  <div className="rounded-2xl bg-primaryContainer/45 border border-primary/40 px-3 py-2 flex items-center justify-between gap-2 text-xs animate-fade-in">
                    <div className="min-w-0 flex-1">
                      <div className="font-bold text-primary truncate">
                        待发送错题：{draftMistakeCtx.primaryKpId} {draftMistakeCtx.kpName}
                      </div>
                      <div className="text-[11px] text-onSurfaceVariant truncate">
                        发送时将自动携带题干、{draftMistakeCtx.images.length} 张原图及完整解析
                      </div>
                    </div>
                    <button
                      type="button"
                      onClick={() => setDraftMistakeCtx(null)}
                      className="p-1 rounded-full hover:bg-surface/40 text-onSurfaceVariant shrink-0"
                      title="移除错题附带"
                    >
                      <X className="w-3.5 h-3.5" />
                    </button>
                  </div>
                )}

                {draftImages.length > 0 && (
                  <div className="flex flex-wrap gap-2 animate-fade-in">
                    {draftImages.map((img) => (
                      <div
                        key={img.id}
                        className="relative w-14 h-14 rounded-xl overflow-hidden bg-white border border-outlineVariant/50"
                      >
                        <img src={img.dataUrl} alt="附图" className="w-full h-full object-cover" />
                        <button
                          type="button"
                          onClick={() =>
                            setDraftImages((prev) => prev.filter((item) => item.id !== img.id))
                          }
                          className="absolute right-0.5 top-0.5 w-5 h-5 rounded-full bg-black/70 text-white flex items-center justify-center"
                        >
                          <X className="w-3 h-3" />
                        </button>
                      </div>
                    ))}
                  </div>
                )}

                <textarea
                  ref={inputRef}
                  rows={2}
                  value={inputText}
                  onChange={(e) => setInputText(e.target.value)}
                  onKeyDown={(e) => {
                    if (
                      e.key === 'Enter' &&
                      !e.shiftKey &&
                      typeof window !== 'undefined' &&
                      window.innerWidth >= 768
                    ) {
                      e.preventDefault();
                      void handleSend();
                    }
                  }}
                  placeholder="输入数学问题，或上传图片与错题继续追问..."
                  className="w-full resize-none bg-transparent text-sm text-onSurface placeholder:text-onSurfaceVariant/75 focus:outline-none px-1 leading-relaxed"
                />

                <div className="flex items-center justify-between gap-2 pt-0.5">
                  <div className="flex items-center gap-1 min-w-0">
                    {isMobilePortrait && (
                      <button
                        type="button"
                        onClick={() => onToggleMobileNav?.(true)}
                        className="w-8 h-8 rounded-full bg-[rgb(var(--fl-block-bg))] hover:bg-primaryContainer text-onSurfaceVariant hover:text-onPrimaryContainer flex items-center justify-center shrink-0 transition-colors fl-pressable"
                        title="隐藏对话框并显示主菜单"
                        aria-label="隐藏对话框并显示主菜单"
                      >
                        <LayoutGrid className="w-4 h-4" />
                      </button>
                    )}

                    {useMobileAttachSheet ? (
                      <button
                        type="button"
                        onClick={() => setAttachSheetOpen(true)}
                        aria-label="添加图片"
                        className="w-8 h-8 rounded-full hover:bg-[rgb(var(--fl-block-bg))] text-onSurfaceVariant flex items-center justify-center cursor-pointer fl-pressable shrink-0"
                        title="添加图片"
                      >
                        <Plus className="w-5 h-5" />
                      </button>
                    ) : (
                      <label
                        htmlFor={galleryInputId}
                        className="w-8 h-8 rounded-full hover:bg-[rgb(var(--fl-block-bg))] text-onSurfaceVariant flex items-center justify-center cursor-pointer fl-pressable shrink-0"
                        title="添加图片"
                      >
                        <Plus className="w-5 h-5" />
                      </label>
                    )}

                    <button
                      type="button"
                      onClick={() => setPickerOpen(true)}
                      className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-full hover:bg-[rgb(var(--fl-block-bg))] text-xs font-medium text-onSurface transition-colors min-w-0 fl-pressable"
                    >
                      <img
                        src={appIconUrl}
                        alt=""
                        className="w-4 h-4 rounded-[5px] bg-white p-0.5 object-contain shrink-0"
                      />
                      <span className="truncate font-semibold">{selSummary.modelLabel}</span>
                      <span className="text-onSurfaceVariant shrink-0">{selSummary.effortLabel}</span>
                      <ChevronDown className="w-3.5 h-3.5 text-onSurfaceVariant shrink-0" />
                    </button>
                  </div>

                  {sending ? (
                    <button
                      type="button"
                      onClick={handleStopGenerating}
                      className="w-9 h-9 rounded-full bg-error text-white flex items-center justify-center shrink-0 fl-pressable"
                      title="停止生成"
                    >
                      <Square className="w-3.5 h-3.5 fill-current" />
                    </button>
                  ) : (
                    <button
                      type="button"
                      disabled={!inputText.trim() && draftImages.length === 0 && !draftMistakeCtx}
                      onClick={() => void handleSend()}
                      className="w-9 h-9 rounded-full bg-primary text-onPrimary disabled:bg-[rgb(var(--fl-block-bg))] disabled:text-onSurfaceVariant flex items-center justify-center shrink-0 transition-colors fl-pressable"
                      title="发送"
                    >
                      <ArrowRight className="w-4 h-4" />
                    </button>
                  )}
                </div>
              </div>
              )}
            </div>
          </div>
        </div>
      </div>

      {geminiDrawer}

      <input
        id={cameraInputId}
        type="file"
        accept="image/*"
        capture="environment"
        className="hidden"
        onChange={handlePickImages}
      />
      <input
        id={galleryInputId}
        type="file"
        accept="image/*"
        multiple
        className="hidden"
        onChange={handlePickImages}
      />

      <M3ModalBottomSheet
        open={attachSheetOpen}
        onClose={() => setAttachSheetOpen(false)}
        title="添加图片"
        zIndexClass="z-[115]"
      >
        <div className="space-y-4 pb-2">
          <div className="grid grid-cols-2 gap-3">
            <M3ChatRippleLabel
              htmlFor={cameraInputId}
              onClick={() => setAttachSheetOpen(false)}
              innerClassName="flex flex-col items-center justify-center gap-1.5 text-center"
              className="min-h-[108px] py-4 px-3 rounded-[24px] bg-primaryContainer text-onPrimaryContainer flex flex-col items-center justify-center cursor-pointer"
            >
              <Camera className="w-6 h-6" />
              <span className="text-[14px] font-bold">
                {draftImages.length > 0 ? '继续拍照' : '拍照上传'}
              </span>
              <span className="text-[11px] opacity-80">调用相机即拍即问</span>
            </M3ChatRippleLabel>

            <M3ChatRippleLabel
              htmlFor={galleryInputId}
              onClick={() => setAttachSheetOpen(false)}
              innerClassName="flex flex-col items-center justify-center gap-1.5 text-center"
              className="min-h-[108px] py-4 px-3 rounded-[24px] bg-secondaryContainer text-onSecondaryContainer flex flex-col items-center justify-center cursor-pointer"
            >
              <ImagePlus className="w-6 h-6" />
              <span className="text-[14px] font-bold">相册选图</span>
              <span className="text-[11px] opacity-80">支持多张同时选择</span>
            </M3ChatRippleLabel>
          </div>

          <p className="text-[12px] text-onSurfaceVariant text-center">
            已添加 {draftImages.length} / 12 张图片，将随本条消息一并发送
          </p>
        </div>
      </M3ModalBottomSheet>

      <ModelCascadePicker
        open={pickerOpen}
        settings={aiSettings}
        value={currentSelection}
        includeClipboard={false}
        title="选择对话模型"
        onSelect={(next) =>
          onUpdateAiSettings({
            lastChatSelection: {
              provider: next.provider === 'clipboard' ? 'api' : next.provider,
              model: next.model,
              effort: next.effort,
            },
          })
        }
        onClose={() => setPickerOpen(false)}
      />
    </div>
  );
};

export const ChatPage = React.memo(ChatPageInner);
