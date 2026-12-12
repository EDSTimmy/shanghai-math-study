import React, { useEffect, useRef, useState } from 'react';

interface LazyMountProps {
  minHeight?: number;
  rootMargin?: string;
  placeholderLabel?: string;
  children: React.ReactNode;
}

/**
 * 视口感知懒挂载容器：
 * 元素未接近视口前仅渲染轻量化定高占位，避免长列表一次性同步计算大量 2D SVG / 3D Canvas；
 * 一旦进入缓冲区即挂载并持久保留，避免来回滚动重复卸载重建。
 */
const LazyMountInner: React.FC<LazyMountProps> = ({
  minHeight = 220,
  rootMargin = '280px 0px',
  placeholderLabel = '滚动至此处自动渲染图解...',
  children,
}) => {
  const hostRef = useRef<HTMLDivElement | null>(null);
  const [visible, setVisible] = useState(
    () => typeof window === 'undefined' || typeof IntersectionObserver === 'undefined',
  );

  useEffect(() => {
    if (visible) return;
    const el = hostRef.current;
    if (!el) return;

    const io = new IntersectionObserver(
      (entries) => {
        for (const entry of entries) {
          if (entry.isIntersecting) {
            setVisible(true);
            io.disconnect();
            break;
          }
        }
      },
      { rootMargin },
    );
    io.observe(el);
    return () => io.disconnect();
  }, [visible, rootMargin]);

  if (visible) {
    return <>{children}</>;
  }

  return (
    <div
      ref={hostRef}
      style={{ minHeight }}
      className="rounded-2xl bg-surfaceContainerLowest/70 border border-outlineVariant/30 flex items-center justify-center text-[11px] text-onSurfaceVariant/70"
    >
      {placeholderLabel}
    </div>
  );
};

export const LazyMount = React.memo(LazyMountInner);
