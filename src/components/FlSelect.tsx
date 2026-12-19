import React, { useEffect, useMemo, useRef, useState } from 'react';
import { Check, ChevronDown, Search, X } from 'lucide-react';
import { isAndroidApp } from '../utils/platform';
import { M3RippleLayer, useM3Ripple } from './M3Ripple';
import { M3ModalBottomSheet, M3SegmentedList, M3SegmentedListItem } from './PrismUI';

export interface FlSelectOption {
  value: string;
  label: string;
  hint?: string;
}

interface FlSelectProps {
  value: string;
  options: FlSelectOption[];
  onChange: (value: string) => void;
  placeholder?: string;
  title?: string;
  leadingIcon?: React.ReactNode;
  searchable?: boolean;
  mobileSheet?: boolean;
  className?: string;
}

/**
 * 跨平台选择器：
 * - 桌面端（mobileSheet=false）：保持原有 FlClash 风格自定义下拉菜单（规避 WebKitGTK 原生 <select> 发白问题）
 * - 手机端（mobileSheet=true）：启用 Material 3 Expressive 触发器 + M3ModalBottomSheet + Segmented List
 */
export const FlSelect: React.FC<FlSelectProps> = ({
  value,
  options,
  onChange,
  placeholder = '请选择',
  title,
  leadingIcon,
  searchable = false,
  mobileSheet,
  className = '',
}) => {
  const useMobileSheet = mobileSheet ?? isAndroidApp();
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState('');
  const rootRef = useRef<HTMLDivElement | null>(null);
  const triggerRipple = useM3Ripple();

  const selected = useMemo(
    () => options.find((o) => o.value === value),
    [options, value],
  );

  const filtered = useMemo(() => {
    if (!searchable || !query.trim()) return options;
    const kw = query.trim().toLowerCase();
    return options.filter(
      (o) =>
        o.label.toLowerCase().includes(kw) ||
        o.value.toLowerCase().includes(kw) ||
        (o.hint?.toLowerCase().includes(kw) ?? false),
    );
  }, [options, searchable, query]);

  useEffect(() => {
    if (useMobileSheet || !open) return;
    const onOutside = (e: MouseEvent) => {
      if (rootRef.current && !rootRef.current.contains(e.target as Node)) {
        setOpen(false);
      }
    };
    document.addEventListener('mousedown', onOutside);
    return () => document.removeEventListener('mousedown', onOutside);
  }, [useMobileSheet, open]);

  const handleCloseSheet = () => {
    setOpen(false);
    setQuery('');
  };

  if (useMobileSheet) {
    return (
      <div className={className}>
        <button
          type="button"
          onPointerDown={triggerRipple.onPointerDown}
          onClick={() => setOpen(true)}
          className="w-full min-h-[48px] rounded-[16px] bg-surfaceContainerHigh text-onSurface px-4 py-2.5 text-sm flex items-center justify-between gap-2 text-left m3-state"
        >
          <M3RippleLayer ripples={triggerRipple.ripples} />
          <span className="relative z-10 flex items-center gap-2.5 min-w-0 flex-1">
            {leadingIcon && <span className="shrink-0 text-onSurfaceVariant">{leadingIcon}</span>}
            <span className={`truncate ${selected ? 'text-onSurface font-medium' : 'text-onSurfaceVariant'}`}>
              {selected?.label ?? placeholder}
            </span>
          </span>
          <ChevronDown className="relative z-10 w-5 h-5 text-onSurfaceVariant shrink-0" />
        </button>

        <M3ModalBottomSheet
          open={open}
          onClose={handleCloseSheet}
          title={title || placeholder || '请选择'}
        >
          <div className="space-y-3">
            {searchable && (
              <div className="h-12 rounded-full bg-surfaceContainerHigh px-4 flex items-center gap-3">
                <Search className="w-5 h-5 text-onSurfaceVariant shrink-0" />
                <input
                  type="text"
                  value={query}
                  onChange={(e) => setQuery(e.target.value)}
                  placeholder="输入关键字搜索..."
                  className="w-full bg-transparent text-sm text-onSurface placeholder:text-onSurfaceVariant focus:outline-none"
                />
                {query && (
                  <button
                    type="button"
                    onClick={() => setQuery('')}
                    aria-label="清空搜索"
                    className="w-10 h-10 -mr-2 rounded-full inline-flex items-center justify-center text-onSurfaceVariant m3-state"
                  >
                    <X className="w-4 h-4" />
                  </button>
                )}
              </div>
            )}

            {filtered.length === 0 ? (
              <div className="rounded-[24px] bg-surfaceContainer py-8 px-4 text-center text-[13px] text-onSurfaceVariant">
                无匹配项
              </div>
            ) : (
              <M3SegmentedList>
                {filtered.map((opt) => {
                  const active = opt.value === value;
                  return (
                    <M3SegmentedListItem
                      key={opt.value}
                      active={active}
                      title={opt.label}
                      subtitle={opt.hint}
                      trailing={
                        active ? (
                          <Check className="w-5 h-5 text-onSecondaryContainer shrink-0" />
                        ) : null
                      }
                      onClick={() => {
                        onChange(opt.value);
                        handleCloseSheet();
                      }}
                    />
                  );
                })}
              </M3SegmentedList>
            )}
          </div>
        </M3ModalBottomSheet>
      </div>
    );
  }

  return (
    <div ref={rootRef} className={`relative ${className}`}>
      <button
        type="button"
        onClick={() => setOpen((v) => !v)}
        className="w-full rounded-2xl bg-surfaceContainerLowest text-onSurface border border-outlineVariant/70 hover:border-primary/60 px-3.5 py-2.5 text-sm flex items-center justify-between gap-2 text-left transition-colors"
      >
        <span className="truncate">{selected?.label ?? placeholder}</span>
        <ChevronDown
          className={`w-4 h-4 text-onSurfaceVariant shrink-0 transition-transform ${
            open ? 'rotate-180 text-primary' : ''
          }`}
        />
      </button>

      {open && (
        <div className="absolute z-50 mt-1.5 w-full min-w-[220px] rounded-2xl bg-surfaceContainer text-onSurface border border-outlineVariant/80 shadow-2xl overflow-hidden">
          {searchable && (
            <div className="p-2 border-b border-outlineVariant/50 flex items-center gap-2 bg-surfaceContainerLow">
              <Search className="w-3.5 h-3.5 text-onSurfaceVariant shrink-0" />
              <input
                autoFocus
                value={query}
                onChange={(e) => setQuery(e.target.value)}
                placeholder="输入关键字或考点 ID 搜索..."
                className="w-full bg-transparent text-xs text-onSurface focus:outline-none"
              />
            </div>
          )}

          <div className="max-h-60 overflow-y-auto p-1.5 space-y-0.5">
            {filtered.length === 0 ? (
              <div className="px-3 py-4 text-center text-xs text-onSurfaceVariant">无匹配项</div>
            ) : (
              filtered.map((opt) => {
                const active = opt.value === value;
                return (
                  <button
                    key={opt.value}
                    type="button"
                    onClick={() => {
                      onChange(opt.value);
                      setOpen(false);
                      setQuery('');
                    }}
                    className={`w-full text-left px-3 py-2 rounded-xl text-xs flex items-center justify-between gap-2 transition-colors ${
                      active
                        ? 'bg-primaryContainer text-onPrimaryContainer font-semibold'
                        : 'hover:bg-surfaceContainerHigh text-onSurface'
                    }`}
                  >
                    <div className="min-w-0">
                      <div className="truncate">{opt.label}</div>
                      {opt.hint && (
                        <div className="text-[10px] text-onSurfaceVariant truncate">{opt.hint}</div>
                      )}
                    </div>
                    {active && <Check className="w-3.5 h-3.5 text-primary shrink-0" />}
                  </button>
                );
              })
            )}
          </div>
        </div>
      )}
    </div>
  );
};
