import React, { useEffect, useMemo, useRef, useState } from 'react';
import { ChevronDown, Check, Search } from 'lucide-react';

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
  searchable?: boolean;
  className?: string;
}

/**
 * FlClash 风格自定义下拉选择器，彻底规避 Linux WebKitGTK 原生 <select> 白底发白问题。
 */
export const FlSelect: React.FC<FlSelectProps> = ({
  value,
  options,
  onChange,
  placeholder = '请选择',
  searchable = false,
  className = '',
}) => {
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState('');
  const rootRef = useRef<HTMLDivElement | null>(null);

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
    if (!open) return;
    const onOutside = (e: MouseEvent) => {
      if (rootRef.current && !rootRef.current.contains(e.target as Node)) {
        setOpen(false);
      }
    };
    document.addEventListener('mousedown', onOutside);
    return () => document.removeEventListener('mousedown', onOutside);
  }, [open]);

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
