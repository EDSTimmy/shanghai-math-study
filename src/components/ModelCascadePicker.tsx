import React, { useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { ArrowLeft, Check, ChevronRight, X } from 'lucide-react';
import {
  AiSettings,
  getProviderCatalog,
  MistakeAnalyzeSelection,
  MistakeProviderId,
  normalizeSelection,
} from '../services/llmService';
import { registerBackHandler } from '../utils/backNavigation';

interface ModelCascadePickerProps {
  open: boolean;
  settings: AiSettings;
  value: MistakeAnalyzeSelection;
  includeClipboard?: boolean;
  title?: string;
  onSelect: (next: MistakeAnalyzeSelection) => void;
  onClose: () => void;
}

/**
 * 三级左滑覆盖式模型选择器：
 * Level 0: 提供商（Gemini API / DeepSeek API / Antigravity 电脑端 [/ 剪贴板]）
 * Level 1: 模型类型（上一级选完后从右向左滑动覆盖）
 * Level 2: 思考强度（上一级选完后从右向左滑动覆盖，选完即生效并关闭）
 */
export const ModelCascadePicker: React.FC<ModelCascadePickerProps> = ({
  open,
  settings,
  value,
  includeClipboard = false,
  title = '选择模型与思考强度',
  onSelect,
  onClose,
}) => {
  const [mounted, setMounted] = useState(open);
  const [visible, setVisible] = useState(false);
  const [level, setLevel] = useState<0 | 1 | 2>(0);
  const [draftProvider, setDraftProvider] = useState<MistakeProviderId>(value.provider);
  const [draftModel, setDraftModel] = useState<string>(value.model);

  const catalog = getProviderCatalog(settings, includeClipboard);
  const activeProviderEntry = catalog.find((p) => p.id === draftProvider) ?? catalog[0];
  const activeModelEntry =
    activeProviderEntry.models.find((m) => m.id === draftModel) ?? activeProviderEntry.models[0];

  const levelRef = useRef(level);
  levelRef.current = level;

  useEffect(() => {
    if (open) {
      const norm = normalizeSelection(value, settings, includeClipboard);
      setDraftProvider(norm.provider);
      setDraftModel(norm.model);
      setLevel(0);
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
    const t = window.setTimeout(() => setMounted(false), 230);
    return () => window.clearTimeout(t);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open]);

  useEffect(() => {
    if (!open) return;
    const unreg = registerBackHandler(105, () => {
      if (levelRef.current > 0) {
        setLevel((prev) => (prev === 2 ? 1 : 0));
        return true;
      }
      onClose();
      return true;
    });
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKey);
    return () => {
      unreg();
      window.removeEventListener('keydown', onKey);
    };
  }, [open, onClose]);

  if (!mounted || typeof document === 'undefined') return null;

  const handleChooseProvider = (pid: MistakeProviderId) => {
    setDraftProvider(pid);
    const pEntry = catalog.find((p) => p.id === pid);
    if (pEntry && !pEntry.models.some((m) => m.id === draftModel)) {
      setDraftModel(pEntry.models[0]?.id || '');
    }
    setLevel(1);
  };

  const handleChooseModel = (mid: string) => {
    setDraftModel(mid);
    setLevel(2);
  };

  const handleChooseEffort = (effortId: string) => {
    onSelect({
      provider: activeProviderEntry.id,
      model: activeModelEntry.id,
      effort: effortId,
    });
    onClose();
  };

  return createPortal(
    <div
      className={`fixed inset-0 z-[115] flex items-end sm:items-center justify-center p-0 sm:p-4 transition-colors duration-240 ease-out ${
        visible ? 'bg-black/60' : 'bg-black/0 pointer-events-none'
      }`}
      onClick={onClose}
    >
      <div
        onClick={(e) => e.stopPropagation()}
        className={`w-full sm:max-w-md rounded-t-[28px] sm:rounded-[28px] bg-[rgb(var(--fl-card-bg))] border border-outlineVariant/60 shadow-2xl overflow-hidden safe-pb transform-gpu will-change-transform transition-[transform,opacity] duration-260 ease-[cubic-bezier(0.22,1,0.36,1)] ${
          visible
            ? 'opacity-100 translate-y-0 sm:scale-100'
            : 'opacity-0 translate-y-full sm:translate-y-4 sm:scale-95'
        }`}
      >
        {/* 移动端拖拽指示条 */}
        <div className="sm:hidden pt-2.5 flex justify-center">
          <div className="w-10 h-1 rounded-full bg-outlineVariant/70" />
        </div>
        {/* 头部标题与层级指示 */}
        <div className="px-4 py-3.5 border-b border-outlineVariant/35 flex items-center justify-between gap-2">
          <div className="flex items-center gap-2 min-w-0">
            {level > 0 && (
              <button
                type="button"
                onClick={() => setLevel((prev) => (prev === 2 ? 1 : 0))}
                className="p-1.5 rounded-full bg-[rgb(var(--fl-block-bg))] hover:bg-primaryContainer text-onSurface fl-pressable shrink-0"
                title="返回上一级"
              >
                <ArrowLeft className="w-4 h-4" />
              </button>
            )}
            <div className="min-w-0">
              <div className="text-sm font-bold text-onSurface truncate">
                {level === 0
                  ? title
                  : level === 1
                    ? `${activeProviderEntry.label} · 选择模型`
                    : `${activeModelEntry.label} · 思考强度`}
              </div>
              <div className="text-[11px] text-onSurfaceVariant flex items-center gap-1 mt-0.5">
                <span className={level === 0 ? 'text-primary font-semibold' : ''}>提供商</span>
                <span>/</span>
                <span className={level === 1 ? 'text-primary font-semibold' : ''}>模型类型</span>
                <span>/</span>
                <span className={level === 2 ? 'text-primary font-semibold' : ''}>思考强度</span>
              </div>
            </div>
          </div>

          <button
            type="button"
            onClick={onClose}
            className="p-1.5 rounded-full hover:bg-[rgb(var(--fl-block-bg))] text-onSurfaceVariant shrink-0"
            title="关闭"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* 三级从右向左滑动覆盖视口 */}
        <div className="overflow-hidden w-full max-h-[68vh]">
          <div
            className="flex w-[300%] transition-transform duration-240 ease-[cubic-bezier(0.22,1,0.36,1)] will-change-transform"
            style={{ transform: `translate3d(-${level * 33.333333}%, 0, 0)` }}
          >
            {/* Level 0: 提供商 */}
            <div className="w-1/3 shrink-0 p-3 space-y-2 max-h-[64vh] overflow-y-auto">
              {catalog.map((prov) => {
                const isSelected = value.provider === prov.id;
                return (
                  <button
                    key={prov.id}
                    type="button"
                    onClick={() => handleChooseProvider(prov.id)}
                    className={`w-full px-3.5 py-3 rounded-2xl border text-left flex items-center justify-between gap-3 transition-colors fl-pressable ${
                      isSelected
                        ? 'bg-primaryContainer/55 border-primary/50'
                        : 'bg-[rgb(var(--fl-block-bg))] border-outlineVariant/35 hover:border-primary/40'
                    }`}
                  >
                    <div className="min-w-0">
                      <div className="flex items-center gap-2">
                        <span className="text-xs font-bold text-onSurface">{prov.label}</span>
                        <span
                          className={`px-2 py-0.5 rounded-full text-[10px] font-semibold ${
                            prov.configured
                              ? 'bg-emerald-500/15 text-emerald-400'
                              : 'bg-amber-500/15 text-amber-400'
                          }`}
                        >
                          {prov.configured ? '已就绪' : '待配置'}
                        </span>
                      </div>
                      <div className="text-[11px] text-onSurfaceVariant mt-0.5 truncate">
                        {prov.subtitle}
                      </div>
                    </div>
                    <ChevronRight className="w-4 h-4 text-onSurfaceVariant shrink-0" />
                  </button>
                );
              })}
            </div>

            {/* Level 1: 模型类型 */}
            <div className="w-1/3 shrink-0 p-3 space-y-2 max-h-[64vh] overflow-y-auto">
              {activeProviderEntry.models.map((mod) => {
                const isSelected = value.provider === activeProviderEntry.id && value.model === mod.id;
                return (
                  <button
                    key={mod.id}
                    type="button"
                    onClick={() => handleChooseModel(mod.id)}
                    className={`w-full px-3.5 py-3 rounded-2xl border text-left flex items-center justify-between gap-3 transition-colors fl-pressable ${
                      isSelected
                        ? 'bg-primaryContainer/55 border-primary/50'
                        : 'bg-[rgb(var(--fl-block-bg))] border-outlineVariant/35 hover:border-primary/40'
                    }`}
                  >
                    <div className="min-w-0">
                      <div className="text-xs font-bold text-onSurface truncate">{mod.label}</div>
                      <div className="text-[11px] text-onSurfaceVariant mt-0.5 truncate">
                        {mod.hint || `${mod.efforts.length} 档思考强度可选`}
                      </div>
                    </div>
                    <ChevronRight className="w-4 h-4 text-onSurfaceVariant shrink-0" />
                  </button>
                );
              })}
            </div>

            {/* Level 2: 思考强度 */}
            <div className="w-1/3 shrink-0 p-3 space-y-2 max-h-[64vh] overflow-y-auto">
              {activeModelEntry.efforts.map((eff) => {
                const isSelected =
                  value.provider === activeProviderEntry.id &&
                  value.model === activeModelEntry.id &&
                  value.effort === eff.id;
                return (
                  <button
                    key={eff.id}
                    type="button"
                    onClick={() => handleChooseEffort(eff.id)}
                    className={`w-full px-3.5 py-3 rounded-2xl border text-left flex items-center justify-between gap-3 transition-colors fl-pressable ${
                      isSelected
                        ? 'bg-primaryContainer text-onPrimaryContainer border-primary'
                        : 'bg-[rgb(var(--fl-block-bg))] border-outlineVariant/35 hover:border-primary/40'
                    }`}
                  >
                    <div className="min-w-0">
                      <div className="text-xs font-bold truncate">{eff.label}</div>
                      {eff.hint && (
                        <div className="text-[11px] opacity-80 mt-0.5 truncate">{eff.hint}</div>
                      )}
                    </div>
                    {isSelected && <Check className="w-4 h-4 text-primary shrink-0" />}
                  </button>
                );
              })}
            </div>
          </div>
        </div>
      </div>
    </div>,
    document.body,
  );
};
