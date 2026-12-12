import React, { useEffect, useState } from 'react';
import { createPortal } from 'react-dom';
import { ClipboardCopy, ClipboardPaste, Check, X, AlertCircle } from 'lucide-react';
import appIconUrl from '../assets/app-icon.png';
import { readText, writeText } from '@tauri-apps/plugin-clipboard-manager';
import { ClipboardTaskPacket, formatErrorMessage, isTauriRuntime } from '../services/llmService';

interface ClipboardBridgeSheetProps {
  open: boolean;
  packet: ClipboardTaskPacket | null;
  onClose: () => void;
  onSubmitJsonText: (rawText: string) => Promise<void>;
}

export const ClipboardBridgeSheet: React.FC<ClipboardBridgeSheetProps> = ({
  open,
  packet,
  onClose,
  onSubmitJsonText,
}) => {
  const [copied, setCopied] = useState(false);
  const [rawInput, setRawInput] = useState('');
  const [busy, setBusy] = useState(false);
  const [errorMsg, setErrorMsg] = useState('');

  // 双阶段状态实现丝滑进退场动效：先挂载 -> rAF 触发入场；关闭时先退场 -> 240ms 后卸载
  const [mounted, setMounted] = useState(open && Boolean(packet));
  const [visible, setVisible] = useState(false);
  const [cachedPacket, setCachedPacket] = useState<ClipboardTaskPacket | null>(packet);

  useEffect(() => {
    if (packet) setCachedPacket(packet);
  }, [packet]);

  useEffect(() => {
    if (open && packet) {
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
    const timer = window.setTimeout(() => {
      setMounted(false);
    }, 260);
    return () => window.clearTimeout(timer);
  }, [open, packet]);

  const activePacket = packet ?? cachedPacket;
  if (!mounted || !activePacket || typeof document === 'undefined') return null;

  const handleCopyPrompt = async () => {
    try {
      if (isTauriRuntime()) {
        await writeText(activePacket.promptText);
      } else if (navigator.clipboard) {
        await navigator.clipboard.writeText(activePacket.promptText);
      }
      setCopied(true);
      setTimeout(() => setCopied(false), 2000);
    } catch (e) {
      setErrorMsg(`写入剪贴板失败: ${formatErrorMessage(e)}`);
    }
  };

  const handlePasteFromClipboard = async () => {
    setErrorMsg('');
    try {
      let text = '';
      if (isTauriRuntime()) {
        text = await readText();
      } else if (navigator.clipboard) {
        text = await navigator.clipboard.readText();
      }
      if (!text.trim()) {
        setErrorMsg('剪贴板为空，请先在 AI 应用中复制完整 JSON 回复。');
        return;
      }
      setRawInput(text);
    } catch (e) {
      setErrorMsg(`读取剪贴板失败，可直接在下方输入框长按粘贴: ${formatErrorMessage(e)}`);
    }
  };

  const handleConfirm = async () => {
    if (!rawInput.trim()) {
      setErrorMsg('请先粘贴 AI 返回的 JSON 回复内容。');
      return;
    }
    setBusy(true);
    setErrorMsg('');
    try {
      await onSubmitJsonText(rawInput);
      setRawInput('');
      onClose();
    } catch (e) {
      setErrorMsg(formatErrorMessage(e));
    } finally {
      setBusy(false);
    }
  };

  return createPortal(
    <div
      role="dialog"
      aria-modal="true"
      onClick={(e) => {
        if (e.target === e.currentTarget && !busy) onClose();
      }}
      className={`fixed inset-0 z-[100] flex items-end sm:items-center justify-center p-0 sm:p-4 transition-colors duration-250 ease-out ${
        visible ? 'bg-black/55' : 'bg-black/0 pointer-events-none'
      }`}
    >
      <div
        onClick={(e) => e.stopPropagation()}
        className={`w-full sm:max-w-2xl max-h-[90vh] overflow-y-auto rounded-t-[28px] sm:rounded-[28px] bg-[rgb(var(--fl-card-bg))] text-onSurface border border-outlineVariant/45 px-5 pt-3 pb-6 safe-pb shadow-2xl transform-gpu will-change-transform transition-[transform,opacity] duration-280 [transition-timing-function:cubic-bezier(0.22,1,0.36,1)] ${
          visible
            ? 'translate-y-0 sm:scale-100 opacity-100'
            : 'translate-y-full sm:translate-y-4 sm:scale-95 opacity-0'
        }`}
      >
        {/* 移动端底部抽屉拖拽指示条 */}
        <div className="sm:hidden w-10 h-1 rounded-full bg-outlineVariant/70 mx-auto mb-3" />

        <div className="flex items-center justify-between mb-3">
          <div className="flex items-center gap-2.5 min-w-0">
            <img
              src={appIconUrl}
              alt="沪数研习"
              className="w-9 h-9 rounded-2xl bg-white p-1 border border-outlineVariant/35 shrink-0 object-contain"
            />
            <div className="min-w-0">
              <h3 className="text-base font-bold truncate">{activePacket.title}</h3>
              <p className="text-xs text-onSurfaceVariant truncate">半自动剪贴板桥接 · 零费用且无需配置密钥</p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="p-2 rounded-2xl hover:bg-[rgb(var(--fl-block-bg))] text-onSurfaceVariant fl-pressable shrink-0"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        <div className="space-y-3 text-sm">
          <div className="fl-block p-3.5 space-y-2">
            <div className="flex items-center justify-between gap-2">
              <span className="font-semibold text-xs text-primary">第 1 步：复制任务提示词并发送给 AI</span>
              <button
                type="button"
                onClick={handleCopyPrompt}
                className="px-3 py-1.5 rounded-full bg-primary text-onPrimary text-xs font-semibold inline-flex items-center gap-1.5 fl-pressable shrink-0"
              >
                {copied ? <Check className="w-3.5 h-3.5" /> : <ClipboardCopy className="w-3.5 h-3.5" />}
                {copied ? '已复制' : '一键复制 Prompt'}
              </button>
            </div>
            <p className="text-xs text-onSurfaceVariant leading-relaxed">{activePacket.attachmentHint}</p>
            <pre className="max-h-28 overflow-y-auto rounded-xl bg-surfaceContainerLowest p-2.5 text-[11px] text-onSurfaceVariant whitespace-pre-wrap break-all">
              {activePacket.promptText}
            </pre>
          </div>

          <div className="fl-block p-3.5 space-y-2">
            <div className="flex items-center justify-between gap-2">
              <span className="font-semibold text-xs text-primary">第 2 步：把 AI 返回的 JSON 粘贴回这里</span>
              <button
                type="button"
                onClick={handlePasteFromClipboard}
                className="px-3 py-1.5 rounded-full bg-secondaryContainer text-onSecondaryContainer text-xs font-semibold inline-flex items-center gap-1.5 fl-pressable shrink-0"
              >
                <ClipboardPaste className="w-3.5 h-3.5" /> 读取剪贴板
              </button>
            </div>
            <textarea
              value={rawInput}
              onChange={(e) => setRawInput(e.target.value)}
              rows={5}
              placeholder="把 AI 回复整段（包含 ```json ... ``` 也没关系）粘贴到这里，系统会自动提取并修正 LaTeX 转义..."
              className="w-full rounded-2xl bg-surfaceContainerLowest p-3 text-xs font-mono text-onSurface border border-outlineVariant/40 focus:outline-none focus:border-primary"
            />
          </div>

          {errorMsg && (
            <div className="rounded-2xl bg-errorContainer text-onErrorContainer p-3 text-xs flex items-start gap-2">
              <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" />
              <span>{errorMsg}</span>
            </div>
          )}

          <div className="flex justify-end gap-2 pt-1 pb-1">
            <button
              type="button"
              onClick={onClose}
              className="px-4 py-2.5 rounded-full bg-[rgb(var(--fl-inset-bg))] text-onSurface text-sm font-medium fl-pressable"
            >
              取消
            </button>
            <button
              type="button"
              disabled={busy}
              onClick={handleConfirm}
              className="px-5 py-2.5 rounded-full bg-primary text-onPrimary text-sm font-semibold disabled:opacity-50 fl-pressable"
            >
              {busy ? '正在校验与入库...' : '解析并写入本地库'}
            </button>
          </div>
        </div>
      </div>
    </div>,
    document.body,
  );
};
