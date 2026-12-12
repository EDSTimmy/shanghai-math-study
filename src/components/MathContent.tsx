import React, { useMemo } from 'react';
import katex from 'katex';
import 'katex/dist/katex.min.css';

interface MathContentProps {
  text: string;
  className?: string;
}

const MAX_LATEX_CACHE = 3000;
const MAX_MARKDOWN_CACHE = 2000;

const latexCache = new Map<string, string>();
const markdownHtmlCache = new Map<string, string>();

function lruGet(cache: Map<string, string>, key: string): string | undefined {
  const val = cache.get(key);
  if (val !== undefined) {
    cache.delete(key);
    cache.set(key, val);
  }
  return val;
}

function lruSet(cache: Map<string, string>, key: string, value: string, maxSize: number): void {
  if (cache.has(key)) {
    cache.delete(key);
  } else if (cache.size >= maxSize) {
    const oldestKey = cache.keys().next().value;
    if (oldestKey !== undefined) {
      cache.delete(oldestKey);
    }
  }
  cache.set(key, value);
}

export function clearMathCaches(): void {
  latexCache.clear();
  markdownHtmlCache.clear();
}

export function getMathCacheStats(): { latexEntries: number; markdownEntries: number } {
  return {
    latexEntries: latexCache.size,
    markdownEntries: markdownHtmlCache.size,
  };
}

function renderLatex(tex: string, displayMode: boolean): string {
  const trimmed = tex.trim();
  const key = `${displayMode ? 'D:' : 'I:'}${trimmed}`;
  const cached = lruGet(latexCache, key);
  if (cached !== undefined) return cached;

  let rendered: string;
  try {
    rendered = katex.renderToString(trimmed, {
      displayMode,
      throwOnError: false,
      strict: false,
    });
  } catch {
    rendered = tex;
  }
  lruSet(latexCache, key, rendered, MAX_LATEX_CACHE);
  return rendered;
}

function escapeHtml(str: string): string {
  return str
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

const MATH_SEGMENT_RE = /\$\$[\s\S]+?\$\$|\\\[[\s\S]+?\\\]|\\\([\s\S]+?\\\)|\$[^$\n]+?\$/g;

/**
 * 规整模型输出中的 Markdown + LaTeX 混合文本：
 * 1) 修复偶发被双转义的公式定界符 \\( \\) \\[ \\]；
 * 2) 仅在非数学公式的正文段将字面 \n / \r\n 与 \t 还原为真实换行与空格，
 *    绝对保留公式段内的 \neq / \nabla / \notin / \nu / \tan / \theta。
 */
export function normalizeMathMarkdown(raw: string): string {
  if (!raw) return '';
  const fixedDelimiters = raw.replace(/\\\\([()[\]])/g, '\\$1');
  let out = '';
  let lastIndex = 0;

  for (const m of fixedDelimiters.matchAll(MATH_SEGMENT_RE)) {
    const idx = m.index ?? 0;
    if (idx > lastIndex) {
      out += fixedDelimiters
        .slice(lastIndex, idx)
        .replace(/\\r\\n|\\n/g, '\n')
        .replace(/\\t/g, '  ');
    }
    out += m[0];
    lastIndex = idx + m[0].length;
  }

  if (lastIndex < fixedDelimiters.length) {
    out += fixedDelimiters
      .slice(lastIndex)
      .replace(/\\r\\n|\\n/g, '\n')
      .replace(/\\t/g, '  ');
  }
  return out;
}

export function renderMathMarkdownCached(text: string): string {
  if (!text) return '';
  const cached = lruGet(markdownHtmlCache, text);
  if (cached !== undefined) return cached;

  const normalized = normalizeMathMarkdown(text);

  // 1. 提取块级公式 $$...$$ 与 \[...\] 以及行内公式 $...$ 与 \(...\) 到占位符
  const placeholders: string[] = [];
  const tokenized = normalized
    .replace(/\$\$([\s\S]+?)\$\$/g, (_, eq) => {
      const idx = placeholders.length;
      placeholders.push(`<div class="katex-display">${renderLatex(eq, true)}</div>`);
      return `\u0000MATH${idx}\u0000`;
    })
    .replace(/\\\[([\s\S]+?)\\\]/g, (_, eq) => {
      const idx = placeholders.length;
      placeholders.push(`<div class="katex-display">${renderLatex(eq, true)}</div>`);
      return `\u0000MATH${idx}\u0000`;
    })
    .replace(/\\\(([\s\S]+?)\\\)/g, (_, eq) => {
      const idx = placeholders.length;
      placeholders.push(renderLatex(eq, false));
      return `\u0000MATH${idx}\u0000`;
    })
    .replace(/\$([^$\n]+?)\$/g, (_, eq) => {
      const idx = placeholders.length;
      placeholders.push(renderLatex(eq, false));
      return `\u0000MATH${idx}\u0000`;
    });

  // 2. 基础 Markdown 行级格式化
  const lines = escapeHtml(tokenized).split('\n');
  const out: string[] = [];

  for (const rawLine of lines) {
    const line = rawLine
      .replace(/\*\*([^*]+)\*\*/g, '<strong class="font-semibold text-onSurface">$1</strong>')
      .replace(/`([^`]+)`/g, '<code class="px-1.5 py-0.5 rounded bg-surfaceContainerHigh text-xs font-mono">$1</code>');

    if (line.startsWith('### ')) {
      out.push(`<h4 class="text-sm font-bold text-primary mt-3 mb-1.5">${line.slice(4)}</h4>`);
    } else if (line.startsWith('## ')) {
      out.push(`<h3 class="text-base font-bold text-onSurface mt-3.5 mb-2">${line.slice(3)}</h3>`);
    } else if (/^\s*[-*]\s+/.test(line)) {
      out.push(`<div class="flex gap-2 pl-1 my-0.5 leading-relaxed"><span class="text-primary font-bold">•</span><span>${line.replace(/^\s*[-*]\s+/, '')}</span></div>`);
    } else if (/^\s*\d+\.\s+/.test(line)) {
      const m = line.match(/^\s*(\d+\.)\s+(.*)$/);
      if (m) {
        out.push(`<div class="flex gap-2 pl-1 my-1 leading-relaxed"><span class="font-semibold text-primary shrink-0">${m[1]}</span><span>${m[2]}</span></div>`);
      }
    } else if (line.trim() === '') {
      out.push('<div class="h-1.5"></div>');
    } else {
      out.push(`<p class="my-1 leading-relaxed">${line}</p>`);
    }
  }

  const html = out
    .join('')
    .replace(/\u0000MATH(\d+)\u0000/g, (_, idx) => placeholders[Number(idx)] ?? '');

  lruSet(markdownHtmlCache, text, html, MAX_MARKDOWN_CACHE);
  return html;
}

/**
 * 轻量高性能 Markdown + KaTeX 渲染器（单次扫描 + 双层 LRU 缓存 + React.memo）。
 */
const MathContentInner: React.FC<MathContentProps> = ({ text, className = '' }) => {
  const html = useMemo(() => renderMathMarkdownCached(text), [text]);

  return (
    <div
      className={`math-content text-sm text-onSurface/95 break-words ${className}`}
      dangerouslySetInnerHTML={{ __html: html }}
    />
  );
};

export const MathContent = React.memo(MathContentInner);
