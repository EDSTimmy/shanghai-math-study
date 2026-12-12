import React, { useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { ZoomIn, ZoomOut, RotateCcw, X } from 'lucide-react';
import { registerBackHandler } from '../utils/backNavigation';

interface ImageLightboxProps {
  open: boolean;
  src: string;
  alt?: string;
  onClose: () => void;
}

const MIN_SCALE = 1;
const MAX_SCALE = 5;

function clampScale(s: number): number {
  return Math.min(MAX_SCALE, Math.max(MIN_SCALE, Number(s.toFixed(2))));
}

/**
 * 全屏可缩放图片灯箱：
 * - Portal 至 document.body（z-[120]）避免被容器 contain / overflow 裁剪
 * - 移动端支持双指捏合缩放、放大后单指平移、双击快速切换 1x <-> 2.5x
 * - 桌面端支持鼠标滚轮缩放、左键拖拽平移与 Esc 关闭
 * - 打开时注册 priority 110 返回拦截器响应 Android 边缘滑动返回
 */
export const ImageLightbox: React.FC<ImageLightboxProps> = ({
  open,
  src,
  alt = '高清预览',
  onClose,
}) => {
  const [mounted, setMounted] = useState(open);
  const [visible, setVisible] = useState(false);
  const [scale, setScale] = useState(1);
  const [offset, setOffset] = useState({ x: 0, y: 0 });

  const pointersRef = useRef<Map<number, { x: number; y: number }>>(new Map());
  const pinchStartRef = useRef<{ dist: number; scale: number } | null>(null);
  const dragStartRef = useRef<{ x: number; y: number; ox: number; oy: number } | null>(null);
  const lastTapRef = useRef<number>(0);

  useEffect(() => {
    if (open) {
      setScale(1);
      setOffset({ x: 0, y: 0 });
      setMounted(true);
      let raf2 = 0;
      const raf1 = requestAnimationFrame(() => {
        raf2 = requestAnimationFrame(() => setVisible(true));
      });
      return () => {
        cancelAnimationFrame(raf1);
        cancelAnimationFrame(raf2);
      };
    }
    setVisible(false);
    const timer = window.setTimeout(() => setMounted(false), 240);
    return () => window.clearTimeout(timer);
  }, [open]);

  useEffect(() => {
    if (!open) return;
    const unregister = registerBackHandler(110, () => {
      onClose();
      return true;
    });
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => {
      unregister();
      window.removeEventListener('keydown', onKeyDown);
    };
  }, [open, onClose]);

  if (!mounted || typeof document === 'undefined') return null;

  const resetView = () => {
    setScale(1);
    setOffset({ x: 0, y: 0 });
  };

  const applyScale = (nextScale: number) => {
    const clamped = clampScale(nextScale);
    setScale(clamped);
    if (clamped <= 1.02) {
      setOffset({ x: 0, y: 0 });
    }
  };

  const handlePointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
    e.currentTarget.setPointerCapture(e.pointerId);
    pointersRef.current.set(e.pointerId, { x: e.clientX, y: e.clientY });

    if (pointersRef.current.size === 2) {
      const [p1, p2] = Array.from(pointersRef.current.values());
      pinchStartRef.current = {
        dist: Math.hypot(p1.x - p2.x, p1.y - p2.y) || 1,
        scale,
      };
      dragStartRef.current = null;
    } else if (pointersRef.current.size === 1) {
      const now = Date.now();
      if (e.pointerType === 'touch' && now - lastTapRef.current < 280) {
        if (scale > 1.2) resetView();
        else applyScale(2.5);
        lastTapRef.current = 0;
        return;
      }
      lastTapRef.current = now;
      dragStartRef.current = {
        x: e.clientX,
        y: e.clientY,
        ox: offset.x,
        oy: offset.y,
      };
    }
  };

  const handlePointerMove = (e: React.PointerEvent<HTMLDivElement>) => {
    if (!pointersRef.current.has(e.pointerId)) return;
    pointersRef.current.set(e.pointerId, { x: e.clientX, y: e.clientY });

    if (pointersRef.current.size === 2 && pinchStartRef.current) {
      const [p1, p2] = Array.from(pointersRef.current.values());
      const dist = Math.hypot(p1.x - p2.x, p1.y - p2.y) || 1;
      applyScale(pinchStartRef.current.scale * (dist / pinchStartRef.current.dist));
      return;
    }

    if (pointersRef.current.size === 1 && dragStartRef.current && scale > 1.01) {
      const dx = e.clientX - dragStartRef.current.x;
      const dy = e.clientY - dragStartRef.current.y;
      setOffset({
        x: dragStartRef.current.ox + dx,
        y: dragStartRef.current.oy + dy,
      });
    }
  };

  const handlePointerUpOrCancel = (e: React.PointerEvent<HTMLDivElement>) => {
    pointersRef.current.delete(e.pointerId);
    if (pointersRef.current.size < 2) {
      pinchStartRef.current = null;
    }
    if (pointersRef.current.size === 1) {
      const [rem] = Array.from(pointersRef.current.values());
      dragStartRef.current = { x: rem.x, y: rem.y, ox: offset.x, oy: offset.y };
    } else {
      dragStartRef.current = null;
    }
  };

  const handleWheel = (e: React.WheelEvent<HTMLDivElement>) => {
    e.preventDefault();
    const factor = e.deltaY < 0 ? 1.18 : 1 / 1.18;
    applyScale(scale * factor);
  };

  return createPortal(
    <div
      role="dialog"
      aria-modal="true"
      className={`fixed inset-0 z-[120] flex flex-col select-none transition-opacity duration-200 ease-out ${
        visible ? 'bg-black/92 opacity-100' : 'bg-black/0 opacity-0 pointer-events-none'
      }`}
    >
      {/* 顶部控制栏 */}
      <div
        className="flex items-center justify-between gap-2 px-4 pt-4 pb-2.5 text-white shrink-0"
        style={{ paddingTop: 'max(1rem, env(safe-area-inset-top))' }}
      >
        <div className="text-xs font-medium text-white/80 truncate">{alt}</div>
        <div className="flex items-center gap-1.5 shrink-0">
          <button
            type="button"
            onClick={() => applyScale(scale / 1.35)}
            className="p-2 rounded-full bg-white/12 hover:bg-white/22 text-white fl-pressable"
            title="缩小"
          >
            <ZoomOut className="w-4 h-4" />
          </button>
          <button
            type="button"
            onClick={resetView}
            className="px-2.5 py-1.5 rounded-full bg-white/12 hover:bg-white/22 text-xs font-semibold tabular-nums text-white fl-pressable inline-flex items-center gap-1"
            title="复位 100%"
          >
            <RotateCcw className="w-3 h-3" />
            {Math.round(scale * 100)}%
          </button>
          <button
            type="button"
            onClick={() => applyScale(scale * 1.35)}
            className="p-2 rounded-full bg-white/12 hover:bg-white/22 text-white fl-pressable"
            title="放大"
          >
            <ZoomIn className="w-4 h-4" />
          </button>
          <button
            type="button"
            onClick={onClose}
            className="p-2 rounded-full bg-white/15 hover:bg-white/25 text-white ml-1 fl-pressable"
            title="关闭"
          >
            <X className="w-4 h-4" />
          </button>
        </div>
      </div>

      {/* 主缩放画布 */}
      <div
        onClick={(e) => {
          if (e.target === e.currentTarget && scale <= 1.02) onClose();
        }}
        onDoubleClick={() => {
          if (scale > 1.2) resetView();
          else applyScale(2.5);
        }}
        onWheel={handleWheel}
        onPointerDown={handlePointerDown}
        onPointerMove={handlePointerMove}
        onPointerUp={handlePointerUpOrCancel}
        onPointerCancel={handlePointerUpOrCancel}
        style={{ touchAction: 'none' }}
        className="flex-1 min-h-0 flex items-center justify-center overflow-hidden p-3 sm:p-6"
      >
        <img
          src={src}
          alt={alt}
          draggable={false}
          style={{
            transform: `translate3d(${offset.x}px, ${offset.y}px, 0) scale(${scale})`,
            transition: pointersRef.current.size > 0 ? 'none' : 'transform 160ms cubic-bezier(0.22,1,0.36,1)',
          }}
          className="max-w-full max-h-full object-contain rounded-lg bg-white shadow-2xl pointer-events-none"
        />
      </div>

      {/* 底部交互提示 */}
      <div
        className="text-center text-[11px] text-white/60 pb-3 px-4 shrink-0"
        style={{ paddingBottom: 'max(0.75rem, env(safe-area-inset-bottom))' }}
      >
        双指捏合 / 滚轮缩放 · 双击放大或复位 · 放大后可拖动查看细节
      </div>
    </div>,
    document.body,
  );
};

interface ZoomableImageProps {
  src: string;
  alt: string;
  className?: string;
  wrapperClassName?: string;
  badgeText?: string;
}

const ZoomableImageInner: React.FC<ZoomableImageProps> = ({
  src,
  alt,
  className = '',
  wrapperClassName = '',
  badgeText = '点击放大',
}) => {
  const [open, setOpen] = useState(false);

  return (
    <>
      <button
        type="button"
        onClick={() => setOpen(true)}
        className={`group relative inline-block text-left cursor-zoom-in focus:outline-none ${wrapperClassName}`}
        title="点击查看大图"
      >
        <img src={src} alt={alt} loading="lazy" decoding="async" className={className} />
        <span className="absolute right-2 bottom-2 inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-black/60 text-white text-[10px] font-medium pointer-events-none">
          <ZoomIn className="w-3 h-3" />
          {badgeText ? <span>{badgeText}</span> : null}
        </span>
      </button>

      <ImageLightbox open={open} src={src} alt={alt} onClose={() => setOpen(false)} />
    </>
  );
};

export const ZoomableImage = React.memo(ZoomableImageInner);
