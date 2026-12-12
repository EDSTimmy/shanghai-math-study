import React, { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { ChevronRight, Menu } from 'lucide-react';
import { TabAnimationMode } from '../theme/materialYou';
import appIconUrl from '../assets/app-icon.png';

export interface PrismNavItem<T extends string = string> {
  id: T;
  label: string;
  icon: React.FC<{ className?: string }>;
  badgeCount?: number;
}

type PanelStyle = CSSStyleDeclaration & { contentVisibility?: string };

function resetHiddenPanel(el: HTMLDivElement) {
  el.style.visibility = 'hidden';
  (el.style as PanelStyle).contentVisibility = 'hidden';
  el.style.zIndex = '0';
  el.style.opacity = '1';
  el.style.transform = 'translate3d(0, 0, 0)';
  el.style.pointerEvents = 'none';
  el.style.willChange = 'auto';
}

function resetActivePanel(el: HTMLDivElement) {
  (el.style as PanelStyle).contentVisibility = 'visible';
  el.style.visibility = 'visible';
  el.style.zIndex = '2';
  el.style.opacity = '1';
  el.style.transform = 'translate3d(0, 0, 0)';
  el.style.pointerEvents = 'auto';
  el.style.willChange = 'auto';
}

/**
 * 1:1 复刻 FlClash home.dart + prism_ui PageView 保活与 60fps GPU 切换容器：
 * - 固定 key={item.id}，主板块首次访问后永久保活、不丢 KaTeX/Canvas 状态与 scrollTop
 * - 未访问过的面板延迟到首次点击再挂载，非活跃面板使用 contentVisibility: hidden 移出绘制树
 * - 桌面宽屏（compactMotion=true）使用轻量单层短位移滑入（170ms），移动端保留双面板视差滑屏
 */
export function PrismTabViewport<T extends string>({
  activeTab,
  tabs,
  animation = 'slide',
  compactMotion = false,
  prewarmIds = [],
  scrollPaddingClass = 'pb-6',
}: {
  activeTab: T;
  tabs: Array<{ id: T; content: React.ReactNode; fullHeight?: boolean }>;
  animation?: TabAnimationMode;
  compactMotion?: boolean;
  prewarmIds?: T[];
  scrollPaddingClass?: string;
}) {
  const panelRefs = useRef<Record<string, HTMLDivElement | null>>({});
  const animsRef = useRef<Animation[]>([]);
  const mountedRef = useRef(false);
  const prevTabRef = useRef<T>(activeTab);
  const seqRef = useRef(0);
  const visitedRef = useRef<Set<T>>(new Set([activeTab]));
  const isFirstVisitThisRender = !visitedRef.current.has(activeTab);
  visitedRef.current.add(activeTab);
  const [, forcePrewarmTick] = useState(0);

  const tabIdsRef = useRef<T[]>(tabs.map((t) => t.id));
  tabIdsRef.current = tabs.map((t) => t.id);

  // 空闲时静默预热指定面板（如 mistakes），保证从概览点击磁贴时零挂载阻塞、零卡顿
  const prewarmKey = prewarmIds.join('|');
  useEffect(() => {
    if (!prewarmKey) return;
    const targets = prewarmIds.filter((id) => !visitedRef.current.has(id));
    if (targets.length === 0) return;

    let cancelled = false;
    const triggerPrewarm = () => {
      if (cancelled) return;
      let added = false;
      for (const id of targets) {
        if (!visitedRef.current.has(id)) {
          visitedRef.current.add(id);
          added = true;
        }
      }
      if (added) {
        forcePrewarmTick((n) => n + 1);
      }
    };

    const win = window as Window & {
      requestIdleCallback?: (cb: () => void, opts?: { timeout: number }) => number;
      cancelIdleCallback?: (handle: number) => void;
    };
    if (typeof win.requestIdleCallback === 'function') {
      const idleId = win.requestIdleCallback(triggerPrewarm, { timeout: 350 });
      return () => {
        cancelled = true;
        win.cancelIdleCallback?.(idleId);
      };
    }
    const timer = window.setTimeout(triggerPrewarm, 180);
    return () => {
      cancelled = true;
      window.clearTimeout(timer);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [prewarmKey]);

  useLayoutEffect(() => {
    const cancelRunning = () => {
      for (const anim of animsRef.current) {
        try {
          anim.cancel();
        } catch {
          // ignore
        }
      }
      animsRef.current = [];
    };

    const ids = tabIdsRef.current;

    // 首帧挂载：Paint 前同步设置唯一显隐状态
    if (!mountedRef.current) {
      mountedRef.current = true;
      prevTabRef.current = activeTab;
      for (const id of ids) {
        const el = panelRefs.current[id];
        if (!el) continue;
        if (id === activeTab) {
          resetActivePanel(el);
        } else {
          resetHiddenPanel(el);
        }
      }
      return;
    }

    const prevTab = prevTabRef.current;
    if (prevTab === activeTab) return;

    cancelRunning();
    const seq = ++seqRef.current;
    prevTabRef.current = activeTab;

    // 清理其它非本次切换涉及的面板（支持极速连续切换随时打断）
    for (const id of ids) {
      if (id === prevTab || id === activeTab) continue;
      const el = panelRefs.current[id];
      if (el) resetHiddenPanel(el);
    }

    const prevEl = panelRefs.current[prevTab];
    const nextEl = panelRefs.current[activeTab];
    if (!nextEl) return;

    const reduceMotion =
      typeof window !== 'undefined' &&
      typeof window.matchMedia === 'function' &&
      window.matchMedia('(prefers-reduced-motion: reduce)').matches;

    if (!prevEl || reduceMotion || typeof nextEl.animate !== 'function' || typeof prevEl.animate !== 'function') {
      if (prevEl) resetHiddenPanel(prevEl);
      resetActivePanel(nextEl);
      return;
    }

    const prevIdx = ids.indexOf(prevTab);
    const nextIdx = ids.indexOf(activeTab);
    const dir = prevIdx === -1 || nextIdx === -1 || nextIdx >= prevIdx ? 1 : -1;

    (nextEl.style as PanelStyle).contentVisibility = 'visible';
    nextEl.style.visibility = 'visible';
    nextEl.style.zIndex = '2';
    nextEl.style.pointerEvents = 'auto';

    // 桌面宽屏采用单层极速 GPU 过渡（120ms 纯合成层 transform/opacity，适配 165Hz 独显高刷屏）
    if (compactMotion) {
      resetHiddenPanel(prevEl);
      nextEl.style.willChange = 'transform, opacity';
      const nextAnim =
        animation === 'fade'
          ? nextEl.animate(
              [
                { opacity: 0.01, transform: 'scale(0.994)' },
                { opacity: 1, transform: 'scale(1)' },
              ],
              { duration: 110, easing: 'cubic-bezier(0.22, 1, 0.36, 1)', fill: 'forwards' },
            )
          : nextEl.animate(
              [
                { opacity: 0.01, transform: `translate3d(${dir * 20}px, 0, 0)` },
                { opacity: 1, transform: 'translate3d(0, 0, 0)' },
              ],
              { duration: 120, easing: 'cubic-bezier(0.22, 1, 0.36, 1)', fill: 'forwards' },
            );

      animsRef.current = [nextAnim];
      nextAnim.onfinish = () => {
        if (seqRef.current !== seq) return;
        cancelRunning();
        resetActivePanel(nextEl);
      };
      return;
    }

    (prevEl.style as PanelStyle).contentVisibility = 'visible';
    prevEl.style.visibility = 'visible';
    prevEl.style.zIndex = '1';
    prevEl.style.pointerEvents = 'none';

    const startAnim = () => {
      if (seqRef.current !== seq) return;
      let prevAnim: Animation;
      let nextAnim: Animation;

      if (animation === 'fade') {
        prevEl.style.opacity = '1';
        prevEl.style.willChange = 'transform';
        nextEl.style.willChange = 'transform, opacity';

        prevAnim = prevEl.animate(
          [{ transform: 'scale(1)' }, { transform: 'scale(0.985)' }],
          { duration: 220, easing: 'ease-in-out', fill: 'forwards' },
        );
        nextAnim = nextEl.animate(
          [
            { opacity: 0, transform: 'scale(0.988)' },
            { opacity: 1, transform: 'scale(1)' },
          ],
          { duration: 220, easing: 'ease-in-out', fill: 'forwards' },
        );
      } else {
        prevEl.style.willChange = 'transform, opacity';
        nextEl.style.opacity = '1';
        nextEl.style.willChange = 'transform';

        prevAnim = prevEl.animate(
          [
            { transform: 'translate3d(0, 0, 0)', opacity: 1 },
            { transform: `translate3d(${-dir * 30}%, 0, 0)`, opacity: 0.72 },
          ],
          { duration: 250, easing: 'cubic-bezier(0.22, 1, 0.36, 1)', fill: 'forwards' },
        );
        nextAnim = nextEl.animate(
          [
            { transform: `translate3d(${dir * 100}%, 0, 0)` },
            { transform: 'translate3d(0, 0, 0)' },
          ],
          { duration: 250, easing: 'cubic-bezier(0.22, 1, 0.36, 1)', fill: 'forwards' },
        );
      }

      animsRef.current = [prevAnim, nextAnim];

      nextAnim.onfinish = () => {
        if (seqRef.current !== seq) return;
        cancelRunning();
        resetHiddenPanel(prevEl);
        resetActivePanel(nextEl);
      };
    };

    if (isFirstVisitThisRender) {
      nextEl.style.transform = animation === 'fade' ? 'scale(0.988)' : `translate3d(${dir * 100}%, 0, 0)`;
      nextEl.style.opacity = animation === 'fade' ? '0' : '1';
      requestAnimationFrame(startAnim);
    } else {
      startAnim();
    }
  }, [activeTab, animation, compactMotion]);

  return (
    <div className="relative flex-1 min-h-0 overflow-hidden bg-[rgb(var(--fl-page-bg))]">
      {tabs.map((item) => {
        const isActive = item.id === activeTab;
        const mounted = visitedRef.current.has(item.id);
        return (
          <div
            key={item.id}
            ref={(el) => {
              panelRefs.current[item.id] = el;
            }}
            aria-hidden={!isActive}
            className={`absolute inset-0 w-full h-full [contain:layout_style] fl-gpu-scroll bg-[rgb(var(--fl-page-bg))] ${
              item.fullHeight
                ? 'overflow-hidden flex flex-col pt-1'
                : 'overflow-y-auto overscroll-y-contain'
            } px-3.5 sm:px-6 safe-pr ${scrollPaddingClass}`}
          >
            {mounted ? item.content : null}
          </div>
        );
      })}
    </div>
  );
}

/**
 * 1:1 复刻 FlClash prism_ui/lib/navigation_dock.dart：
 * 移动端底部悬浮液态胶囊导航栏（高 62px，支持点击与按住跟手横向滑动切页）
 */
export function PrismNavigationDock<T extends string>({
  items,
  activeId,
  onSelect,
  hidden = false,
}: {
  items: PrismNavItem<T>[];
  activeId: T;
  onSelect: (id: T) => void;
  hidden?: boolean;
}) {
  const activeIdx = Math.max(
    0,
    items.findIndex((it) => it.id === activeId),
  );
  const count = Math.max(1, items.length);
  const navRef = useRef<HTMLElement | null>(null);
  const dragRef = useRef<{ active: boolean; pointerId: number; startX: number; dragged: boolean }>({
    active: false,
    pointerId: -1,
    startX: 0,
    dragged: false,
  });
  const suppressClickRef = useRef(false);

  const selectByClientX = (clientX: number) => {
    const nav = navRef.current;
    if (!nav || count === 0) return;
    const rect = nav.getBoundingClientRect();
    if (rect.width <= 0) return;
    const ratio = (clientX - rect.left) / rect.width;
    const idx = Math.max(0, Math.min(count - 1, Math.floor(ratio * count)));
    const target = items[idx];
    if (target && target.id !== activeId) {
      onSelect(target.id);
    }
  };

  return (
    <div
      aria-hidden={hidden}
      className={`no-print fixed left-4 right-4 z-30 mx-auto max-w-[440px] transform-gpu will-change-transform transition-[transform,opacity] duration-280 ease-[cubic-bezier(0.22,1,0.36,1)] ${
        hidden ? 'translate-y-[140%] opacity-0 pointer-events-none' : 'translate-y-0 opacity-100'
      }`}
      style={{ bottom: 'calc(env(safe-area-inset-bottom, 0px) + 12px)' }}
    >
      <nav
        ref={navRef}
        aria-label="主导航"
        onPointerDown={(e) => {
          dragRef.current = {
            active: true,
            pointerId: e.pointerId,
            startX: e.clientX,
            dragged: false,
          };
          suppressClickRef.current = false;
          try {
            e.currentTarget.setPointerCapture(e.pointerId);
          } catch {
            // ignore
          }
        }}
        onPointerMove={(e) => {
          const st = dragRef.current;
          if (!st.active || st.pointerId !== e.pointerId) return;
          if (!st.dragged && Math.abs(e.clientX - st.startX) >= 8) {
            st.dragged = true;
            suppressClickRef.current = true;
          }
          if (st.dragged) {
            selectByClientX(e.clientX);
          }
        }}
        onPointerUp={(e) => {
          const st = dragRef.current;
          if (st.pointerId === e.pointerId) {
            if (st.dragged) {
              selectByClientX(e.clientX);
              window.setTimeout(() => {
                suppressClickRef.current = false;
              }, 80);
            }
            dragRef.current.active = false;
            try {
              e.currentTarget.releasePointerCapture(e.pointerId);
            } catch {
              // ignore
            }
          }
        }}
        onPointerCancel={(e) => {
          if (dragRef.current.pointerId === e.pointerId) {
            dragRef.current.active = false;
            suppressClickRef.current = false;
          }
        }}
        className="fl-dock-glass relative h-[62px] rounded-full p-1 flex items-center touch-none select-none"
      >
        <div className="relative w-full h-full grid" style={{ gridTemplateColumns: `repeat(${count}, minmax(0, 1fr))` }}>
          {/* 滑动高亮胶囊 Lens Pill */}
          <div
            aria-hidden="true"
            className="pointer-events-none absolute top-0 bottom-0 left-0 p-0.5 transition-transform duration-300"
            style={{
              width: `${100 / count}%`,
              transform: `translate3d(${activeIdx * 100}%, 0, 0)`,
              transitionTimingFunction: 'cubic-bezier(0.22, 1.12, 0.36, 1)',
            }}
          >
            <div className="w-full h-full rounded-full bg-primaryContainer/90 ring-1 ring-primary/30 shadow-sm" />
          </div>

          {items.map((item) => {
            const Icon = item.icon;
            const active = item.id === activeId;
            return (
              <button
                key={item.id}
                type="button"
                onClick={() => {
                  if (suppressClickRef.current) return;
                  onSelect(item.id);
                }}
                className="relative z-10 flex flex-col items-center justify-center gap-0.5 rounded-full select-none fl-pressable"
              >
                <span className="relative inline-flex items-center justify-center">
                  <Icon
                    className={`w-[21px] h-[21px] transition-transform duration-200 ${
                      active ? 'text-primary scale-105' : 'text-onSurfaceVariant'
                    }`}
                  />
                  {Boolean(item.badgeCount && item.badgeCount > 0) && (
                    <span className="absolute -top-1 -right-2 min-w-[14px] h-[14px] px-1 rounded-full bg-error text-[9px] font-bold text-white flex items-center justify-center leading-none">
                      {item.badgeCount! > 99 ? '99+' : item.badgeCount}
                    </span>
                  )}
                </span>
                <span
                  className={`text-[10px] leading-tight transition-colors duration-200 ${
                    active ? 'font-bold text-primary' : 'font-medium text-onSurfaceVariant'
                  }`}
                >
                  {item.label}
                </span>
              </button>
            );
          })}
        </div>
      </nav>
    </div>
  );
}

/**
 * 1:1 复刻 FlClash prism_ui/lib/navigation_bar.dart：
 * 经典贴底导航栏（带胶囊展开动画指示器）
 */
export function PrismNavigationBar<T extends string>({
  items,
  activeId,
  onSelect,
  hidden = false,
}: {
  items: PrismNavItem<T>[];
  activeId: T;
  onSelect: (id: T) => void;
  hidden?: boolean;
}) {
  return (
    <nav
      aria-label="主导航"
      aria-hidden={hidden}
      className={`no-print shrink-0 bg-[rgb(var(--fl-card-bg))] px-1 grid transition-[max-height,opacity,padding] duration-260 ease-[cubic-bezier(0.22,1,0.36,1)] overflow-hidden ${
        hidden
          ? 'max-h-0 opacity-0 pointer-events-none border-t-0 py-0'
          : 'max-h-24 opacity-100 border-t border-outlineVariant/35 pt-1.5 pb-2 safe-pb'
      }`}
      style={{ gridTemplateColumns: `repeat(${items.length}, minmax(0, 1fr))` }}
    >
      {items.map((item) => {
        const Icon = item.icon;
        const active = item.id === activeId;
        return (
          <button
            key={item.id}
            type="button"
            onClick={() => onSelect(item.id)}
            className="flex flex-col items-center justify-center gap-1 py-1 fl-pressable"
          >
            <span className="relative w-16 h-8 flex items-center justify-center">
              <span
                className={`absolute inset-0 rounded-full bg-[rgb(var(--fl-inset-bg))] transition-[transform,opacity] duration-250 ease-out ${
                  active ? 'scale-x-100 opacity-100' : 'scale-x-0 opacity-0'
                }`}
              />
              <Icon
                className={`relative z-10 w-5 h-5 transition-colors duration-200 ${
                  active ? 'text-primary' : 'text-onSurfaceVariant'
                }`}
              />
              {Boolean(item.badgeCount && item.badgeCount > 0) && (
                <span className="absolute top-0.5 right-3 z-20 min-w-[14px] h-[14px] px-1 rounded-full bg-error text-[9px] font-bold text-white flex items-center justify-center leading-none">
                  {item.badgeCount! > 99 ? '99+' : item.badgeCount}
                </span>
              )}
            </span>
            <span
              className={`text-[10px] leading-tight transition-colors ${
                active ? 'font-bold text-primary' : 'font-medium text-onSurfaceVariant'
              }`}
            >
              {item.label}
            </span>
          </button>
        );
      })}
    </nav>
  );
}

/**
 * 1:1 复刻 FlClash prism_ui/lib/sidebar.dart：
 * 桌面端与横屏左侧栏（展开 220px / 折叠 64px，选中项带左侧 3px x 16px 竖条指示器）
 */
export function PrismSidebar<T extends string>({
  items,
  activeId,
  expanded,
  canToggle,
  footerLabel,
  onToggleExpand,
  onSelect,
}: {
  items: PrismNavItem<T>[];
  activeId: T;
  expanded: boolean;
  canToggle: boolean;
  footerLabel: string;
  onToggleExpand: () => void;
  onSelect: (id: T) => void;
}) {
  return (
    <aside
      className={`no-print shrink-0 h-full bg-[rgb(var(--fl-card-bg))] border-r border-outlineVariant/30 flex flex-col justify-between py-3 px-2.5 safe-pl transition-[width] duration-250 ease-out ${
        expanded ? 'w-[216px]' : 'w-[68px]'
      }`}
    >
      <div className="space-y-3">
        <div className={`flex items-center gap-2.5 px-1.5 py-1 ${expanded ? 'justify-start' : 'justify-center'}`}>
          <button
            type="button"
            onClick={() => canToggle && onToggleExpand()}
            className={`w-10 h-10 rounded-[12px] shrink-0 flex items-center justify-center fl-pressable ${
              canToggle
                ? 'bg-primaryContainer text-onPrimaryContainer'
                : 'bg-white p-1 border border-outlineVariant/35'
            }`}
            title={canToggle ? '折叠/展开导航栏' : '沪数研习'}
          >
            {canToggle ? (
              <Menu className="w-[18px] h-[18px]" />
            ) : (
              <img src={appIconUrl} alt="沪数研习" className="w-full h-full object-contain" />
            )}
          </button>
          {expanded && (
            <div className="flex items-center gap-2 min-w-0">
              <img
                src={appIconUrl}
                alt="沪数研习"
                className="w-6 h-6 rounded-[7px] bg-white p-0.5 border border-outlineVariant/35 shrink-0 object-contain"
              />
              <div className="min-w-0">
                <div className="text-sm font-extrabold truncate leading-tight">沪数研习</div>
                <div className="text-[10px] text-onSurfaceVariant truncate">上海高考数学</div>
              </div>
            </div>
          )}
        </div>

        <nav className="space-y-1">
          {items.map((item) => {
            const Icon = item.icon;
            const active = item.id === activeId;
            return (
              <button
                key={item.id}
                type="button"
                onClick={() => onSelect(item.id)}
                title={item.label}
                className={`relative w-full h-10 rounded-[10px] flex items-center transition-colors duration-150 fl-pressable ${
                  expanded ? 'px-3 gap-3 justify-start' : 'justify-center'
                } ${
                  active
                    ? 'bg-primaryContainer/70 text-primary font-bold'
                    : 'text-onSurfaceVariant hover:bg-[rgb(var(--fl-block-bg))] hover:text-onSurface'
                }`}
              >
                {/* 左侧 3px x 16px 圆角指示竖条 */}
                <span
                  aria-hidden="true"
                  className={`absolute left-1 top-1/2 -translate-y-1/2 w-[3px] rounded-full bg-primary transition-[height,opacity] duration-200 ${
                    active ? 'h-4 opacity-100' : 'h-0 opacity-0'
                  }`}
                />
                <Icon className="w-[19px] h-[19px] shrink-0" />
                {expanded && <span className="text-[13px] truncate flex-1 text-left">{item.label}</span>}
                {expanded && Boolean(item.badgeCount && item.badgeCount > 0) && (
                  <span className="px-1.5 py-0.5 rounded-full bg-[rgb(var(--fl-inset-bg))] text-[10px] font-mono tabular-nums text-onSurfaceVariant">
                    {item.badgeCount}
                  </span>
                )}
              </button>
            );
          })}
        </nav>
      </div>

      <div className="px-1 py-1 text-center">
        <span className="inline-block px-2.5 py-1 rounded-full bg-[rgb(var(--fl-block-bg))] text-[10px] font-medium text-onSurfaceVariant truncate max-w-full">
          {footerLabel}
        </span>
      </div>
    </aside>
  );
}

/**
 * 1:1 复刻 FlClash prism_ui/lib/segmented_control.dart：
 * 带滑动高亮拇指块的分段选择器
 */
export function PrismSegmentedControl<T extends string>({
  segments,
  value,
  onChange,
  compact = false,
  className = '',
}: {
  segments: Array<{ value: T; label: string }>;
  value: T;
  onChange: (val: T) => void;
  compact?: boolean;
  className?: string;
}) {
  const activeIdx = Math.max(
    0,
    segments.findIndex((s) => s.value === value),
  );
  const count = Math.max(1, segments.length);

  return (
    <div
      className={`relative rounded-full bg-[rgb(var(--fl-block-bg))] border border-outlineVariant/30 p-1 select-none ${className}`}
    >
      <div
        className="relative grid w-full"
        style={{ gridTemplateColumns: `repeat(${count}, minmax(0, 1fr))` }}
      >
        <div
          aria-hidden="true"
          className="pointer-events-none absolute top-0 bottom-0 left-0 rounded-full bg-primary shadow-sm transition-transform duration-250"
          style={{
            width: `${100 / count}%`,
            transform: `translate3d(${activeIdx * 100}%, 0, 0)`,
            transitionTimingFunction: 'cubic-bezier(0.22, 1, 0.36, 1)',
          }}
        />
        {segments.map((seg) => {
          const active = seg.value === value;
          return (
            <button
              key={seg.value}
              type="button"
              onClick={() => onChange(seg.value)}
              className={`relative z-10 rounded-full text-center truncate transition-colors duration-200 ${
                compact ? 'py-1.5 px-2 text-[11px]' : 'py-2 px-3 text-xs'
              } ${
                active ? 'text-onPrimary font-semibold' : 'text-onSurfaceVariant hover:text-onSurface'
              }`}
            >
              {seg.label}
            </button>
          );
        })}
      </div>
    </div>
  );
}

/**
 * 1:1 复刻 FlClash/lib/views/proxies/group_tabs.dart：
 * 全圆角胶囊横滑分组标签
 */
export function PrismGroupTabs<T extends string>({
  items,
  activeId,
  onSelect,
  className = '',
}: {
  items: Array<{ id: T; label: string; count?: number }>;
  activeId: T;
  onSelect: (id: T) => void;
  className?: string;
}) {
  return (
    <div className={`flex items-center gap-2 overflow-x-auto pb-1 ${className}`}>
      {items.map((it) => {
        const active = it.id === activeId;
        return (
          <button
            key={it.id}
            type="button"
            onClick={() => onSelect(it.id)}
            className={`shrink-0 px-3.5 py-1.5 rounded-full text-xs font-semibold transition-[transform,background-color,color,border-color] duration-150 fl-pressable inline-flex items-center gap-1.5 ${
              active
                ? 'bg-primary text-onPrimary shadow-sm'
                : 'bg-[rgb(var(--fl-card-bg))] text-onSurfaceVariant border border-outlineVariant/35 hover:bg-[rgb(var(--fl-block-bg))] hover:text-onSurface'
            }`}
          >
            <span>{it.label}</span>
            {it.count !== undefined && (
              <span
                className={`text-[10px] px-1.5 py-0.2 rounded-full tabular-nums ${
                  active ? 'bg-black/15 text-onPrimary' : 'bg-[rgb(var(--fl-block-bg))] text-onSurfaceVariant'
                }`}
              >
                {it.count}
              </span>
            )}
          </button>
        );
      })}
    </div>
  );
}

/**
 * 1:1 复刻 FlClash prism_ui/lib/list.dart 的分组容器（26px 大圆角卡片包裹一组列表行）
 */
export const PrismGroupedSection: React.FC<{
  title?: string;
  caption?: string;
  trailing?: React.ReactNode;
  children: React.ReactNode;
  className?: string;
}> = ({ title, caption, trailing, children, className = '' }) => {
  return (
    <section className={`space-y-1.5 ${className}`}>
      {(title || trailing) && (
        <div className="flex items-end justify-between gap-2 px-3 pt-0.5">
          <div className="min-w-0">
            {title && (
              <h3 className="text-[12px] font-semibold tracking-wide text-onSurfaceVariant truncate">
                {title}
              </h3>
            )}
            {caption && (
              <p className="text-[11px] text-onSurfaceVariant/75 truncate">{caption}</p>
            )}
          </div>
          {trailing && <div className="shrink-0">{trailing}</div>}
        </div>
      )}
      <div className="fl-grouped-list divide-y divide-outlineVariant/25">{children}</div>
    </section>
  );
};

/**
 * 1:1 复刻 FlClash prism_ui/lib/list_row.dart：
 * inset grouped 列表单元格，点击有轻柔微缩反馈，适合知识点入口与设置项
 */
export const PrismListRow: React.FC<{
  leading?: React.ReactNode;
  title: React.ReactNode;
  subtitle?: React.ReactNode;
  trailing?: React.ReactNode;
  chevron?: boolean;
  active?: boolean;
  onClick?: () => void;
  className?: string;
}> = ({
  leading,
  title,
  subtitle,
  trailing,
  chevron = false,
  active = false,
  onClick,
  className = '',
}) => {
  const baseCls = `w-full text-left px-4 py-3 min-h-[56px] flex items-center gap-3 transition-colors duration-150 ${
    active
      ? 'bg-primaryContainer/55 text-onPrimaryContainer'
      : onClick
        ? 'hover:bg-[rgb(var(--fl-block-bg))]/65 fl-pressable'
        : ''
  } ${className}`;

  const content = (
    <>
      {leading && <div className="shrink-0 flex items-center justify-center">{leading}</div>}
      <div className="min-w-0 flex-1 space-y-0.5">
        <div className="text-[13.5px] font-semibold leading-snug text-onSurface truncate">
          {title}
        </div>
        {subtitle && (
          <div className="text-[11.5px] text-onSurfaceVariant leading-snug truncate">
            {subtitle}
          </div>
        )}
      </div>
      {trailing && <div className="shrink-0 flex items-center gap-1.5">{trailing}</div>}
      {chevron && <ChevronRight className="w-4 h-4 shrink-0 text-onSurfaceVariant/70" />}
    </>
  );

  if (onClick) {
    return (
      <button type="button" onClick={onClick} className={baseCls}>
        {content}
      </button>
    );
  }
  return <div className={baseCls}>{content}</div>;
};

/**
 * 二级/三级页面钻取动画容器（300ms 弹簧感推入 / 返回弹出）
 */
export const PrismSubpageView: React.FC<{
  viewKey: string;
  direction?: 'push' | 'pop';
  children: React.ReactNode;
  className?: string;
}> = ({ viewKey, direction = 'push', children, className = '' }) => {
  return (
    <div
      key={viewKey}
      className={`${direction === 'push' ? 'anim-subpage-push' : 'anim-subpage-pop'} ${className}`}
    >
      {children}
    </div>
  );
};
