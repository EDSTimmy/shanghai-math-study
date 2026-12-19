import React, { useCallback, useEffect, useRef, useState } from 'react';

export interface M3RippleItem {
  id: number;
  x: number;
  y: number;
  size: number;
}

const RIPPLE_DURATION_MS = 380;

function prefersReducedMotion(): boolean {
  if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') {
    return false;
  }
  try {
    return Boolean(window.matchMedia('(prefers-reduced-motion: reduce)')?.matches);
  } catch {
    return false;
  }
}

/**
 * 轻量 Material 3 指针坐标涟漪 Hook（380ms 自动清理，jsdom 安全）
 */
export function useM3Ripple() {
  const [ripples, setRipples] = useState<M3RippleItem[]>([]);
  const nextIdRef = useRef(1);
  const timersRef = useRef<Set<number>>(new Set());
  const mountedRef = useRef(true);

  useEffect(() => {
    mountedRef.current = true;
    const timers = timersRef.current;
    return () => {
      mountedRef.current = false;
      timers.forEach((tid) => window.clearTimeout(tid));
      timers.clear();
    };
  }, []);

  const onPointerDown = useCallback((e: React.PointerEvent<HTMLElement>) => {
    if (e.button !== 0 && e.pointerType === 'mouse') return;
    if (prefersReducedMotion()) return;

    const target = e.currentTarget;
    if (!target || typeof target.getBoundingClientRect !== 'function') return;

    const rect = target.getBoundingClientRect();
    const width = Math.max(rect.width, 0);
    const height = Math.max(rect.height, 0);
    const localX = width > 0 ? e.clientX - rect.left : 0;
    const localY = height > 0 ? e.clientY - rect.top : 0;

    const maxDist = Math.max(
      Math.hypot(localX, localY),
      Math.hypot(width - localX, localY),
      Math.hypot(localX, height - localY),
      Math.hypot(width - localX, height - localY),
    );
    const size = Math.max(32, Math.ceil(maxDist * 2));
    const id = nextIdRef.current++;

    setRipples((prev) => [...prev.slice(-4), { id, x: localX, y: localY, size }]);

    const timerId = window.setTimeout(() => {
      timersRef.current.delete(timerId);
      if (!mountedRef.current) return;
      setRipples((prev) => prev.filter((item) => item.id !== id));
    }, RIPPLE_DURATION_MS);
    timersRef.current.add(timerId);
  }, []);

  return { ripples, onPointerDown };
}

/**
 * 涟漪渲染层：直接放入带有 `relative overflow-hidden`（或 `.m3-state`）的宿主元素内
 */
export const M3RippleLayer: React.FC<{ ripples: M3RippleItem[] }> = ({ ripples }) => {
  if (ripples.length === 0) return null;
  return (
    <span
      aria-hidden="true"
      className="pointer-events-none absolute inset-0 overflow-hidden rounded-[inherit]"
    >
      {ripples.map((r) => (
        <span
          key={r.id}
          style={{
            position: 'absolute',
            left: r.x - r.size / 2,
            top: r.y - r.size / 2,
            width: r.size,
            height: r.size,
            borderRadius: '9999px',
            background: 'currentColor',
            pointerEvents: 'none',
            willChange: 'transform, opacity',
            animation: 'm3RippleExpand 380ms cubic-bezier(0.2, 0.0, 0, 1.0) forwards',
          }}
        />
      ))}
    </span>
  );
};
