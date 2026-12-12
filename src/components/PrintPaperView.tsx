import React, { useState } from 'react';
import { invoke } from '@tauri-apps/api/core';
import { Printer, FileDown, Eye, EyeOff, ArrowLeft } from 'lucide-react';
import { KP_MAP } from '../data/shanghaiTaxonomy';
import { PracticeSetRecord } from '../db/repository';
import { formatErrorMessage, isTauriRuntime } from '../services/llmService';
import { MathContent } from './MathContent';
import { MathDiagram2D } from './MathDiagram2D';
import { Geometry3DCanvas } from './Geometry3DCanvas';

interface PrintPaperViewProps {
  practiceSet: PracticeSetRecord;
  onBack: () => void;
}

export const PrintPaperView: React.FC<PrintPaperViewProps> = ({ practiceSet, onBack }) => {
  const [showSolution, setShowSolution] = useState(false);
  const [exportInfo, setExportInfo] = useState('');

  const handlePrint = () => {
    window.print();
  };

  const handleExportHtml = async () => {
    const el = document.getElementById('a4-paper-root');
    if (!el) return;
    const html = `<!doctype html>
<html lang="zh-CN">
<head>
<meta charset="utf-8" />
<meta name="viewport" content="width=device-width, initial-scale=1.0" />
<title>${practiceSet.title}</title>
<link rel="stylesheet" href="https://cdn.jsdelivr.net/npm/katex@0.16.21/dist/katex.min.css" />
<style>
  body { font-family: "Noto Sans SC", "PingFang SC", sans-serif; color: #111; max-width: 820px; margin: 20px auto; padding: 16px; line-height: 1.65; }
  .q-block { margin-bottom: 18px; page-break-inside: avoid; }
  .badge { font-size: 11px; background: #eef2ff; color: #3730a3; padding: 2px 8px; border-radius: 999px; }
  img { max-width: 340px; display: block; margin: 8px 0; border-radius: 6px; }
  @media print { body { margin: 0; max-width: 100%; } }
</style>
</head>
<body>${el.innerHTML}</body>
</html>`;

    if (isTauriRuntime()) {
      try {
        const savedPath = await invoke<string>('export_html_report', {
          filename: `${practiceSet.title}_${showSolution ? '解析卷' : '空白卷'}.html`,
          htmlContent: html,
        });
        setExportInfo(`已导出至本地文档目录: ${savedPath}（可用浏览器/WPS 打开打印为 PDF）`);
      } catch (e) {
        setExportInfo(`导出失败: ${formatErrorMessage(e)}`);
      }
    } else {
      const blob = new Blob([html], { type: 'text/html;charset=utf-8' });
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = `${practiceSet.title}.html`;
      a.click();
      URL.revokeObjectURL(url);
      setExportInfo('已下载独立排版 HTML，直接打开即可打印保存 PDF。');
    }
  };

  return (
    <div className="space-y-4">
      <div className="no-print flex flex-wrap items-center justify-between gap-2 rounded-3xl bg-surfaceContainerLow p-4">
        <button
          type="button"
          onClick={onBack}
          className="px-3.5 py-2 rounded-2xl bg-surfaceContainerHigh text-onSurface text-sm font-medium inline-flex items-center gap-1.5"
        >
          <ArrowLeft className="w-4 h-4" /> 返回组卷台
        </button>

        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={() => setShowSolution((v) => !v)}
            className="px-3.5 py-2 rounded-2xl bg-secondaryContainer text-onSecondaryContainer text-sm font-medium inline-flex items-center gap-1.5"
          >
            {showSolution ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
            {showSolution ? '切换为空白作答卷' : '切换为答案解析卷'}
          </button>
          <button
            type="button"
            onClick={handleExportHtml}
            className="px-3.5 py-2 rounded-2xl bg-surfaceContainerHigh text-onSurface text-sm font-medium inline-flex items-center gap-1.5"
          >
            <FileDown className="w-4 h-4" /> 导出排版文件
          </button>
          <button
            type="button"
            onClick={handlePrint}
            className="px-4 py-2 rounded-2xl bg-primary text-onPrimary text-sm font-semibold inline-flex items-center gap-1.5"
          >
            <Printer className="w-4 h-4" /> 打印 / 另存 PDF
          </button>
        </div>
      </div>

      {exportInfo && (
        <div className="no-print rounded-2xl bg-primaryContainer text-onPrimaryContainer px-4 py-2.5 text-xs">
          {exportInfo}
        </div>
      )}

      <div
        id="a4-paper-root"
        className="print-only-area mx-auto max-w-3xl rounded-3xl bg-white text-zinc-900 p-6 sm:p-10 shadow-sm border border-zinc-200"
      >
        <div className="text-center border-b border-zinc-300 pb-4 mb-5">
          <p className="text-xs tracking-widest text-zinc-500">上海高考数学 · 科学靶向强化训练</p>
          <h1 className="text-xl font-bold mt-1">
            {practiceSet.title}（{showSolution ? '教师/复盘解析卷' : '空白作答卷'}）
          </h1>
          <div className="mt-2 flex flex-wrap justify-center gap-4 text-xs text-zinc-600">
            <span>总题数：{practiceSet.items.length} 题</span>
            <span>IRT 预期得分率：{Math.round(practiceSet.report.expectedScoreRate * 100)}%</span>
            <span>交错指数：{Math.round(practiceSet.report.interleavingIndex * 100)}%</span>
          </div>
        </div>

        <div className="space-y-6">
          {practiceSet.items.map((item) => {
            const kp = KP_MAP[item.question.primaryKpId];
            return (
              <div key={`${item.order}_${item.question.id}`} className="print-question-block q-block">
                <div className="flex flex-wrap items-center gap-2 mb-1.5">
                  <span className="font-bold text-base">第 {item.order} 题</span>
                  <span className="badge text-[11px] px-2 py-0.5 rounded-full bg-indigo-50 text-indigo-700">
                    {item.roleLabel} · {kp?.name ?? item.question.primaryKpId}
                  </span>
                  {item.isAiVariant && (
                    <span className="text-[11px] px-2 py-0.5 rounded-full bg-emerald-50 text-emerald-700">
                      AI 同构变式 · {item.verifiedStatus === 'verified' ? '已双重验算' : '待核验'}
                    </span>
                  )}
                </div>

                <div className="text-zinc-900">
                  <MathContent text={item.question.stemLatex} className="!text-zinc-900" />
                </div>

                {item.question.options.length > 0 && (
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-1.5 mt-2 pl-2 text-sm">
                    {item.question.options.map((opt, idx) => (
                      <MathContent key={idx} text={opt} className="!text-zinc-800" />
                    ))}
                  </div>
                )}

                {item.question.figures.map(
                  (fig, idx) =>
                    fig.dataUrl && (
                      <img
                        key={idx}
                        src={fig.dataUrl}
                        alt={fig.caption || '题图'}
                        className="mt-2 max-h-56 rounded-lg border border-zinc-200"
                      />
                    ),
                )}

                {item.question.diagram?.kind === '2d' && item.question.diagram.spec_2d && (
                  <div className="mt-2 max-w-md">
                    <MathDiagram2D spec={item.question.diagram.spec_2d} height={200} />
                  </div>
                )}
                {item.question.diagram?.kind === '3d' && item.question.diagram.spec_3d && (
                  <div className="mt-2 max-w-md">
                    <Geometry3DCanvas spec={item.question.diagram.spec_3d} height={210} />
                  </div>
                )}

                {!showSolution && item.question.qType === 'solution' && (
                  <div className="h-28 border-b border-dashed border-zinc-300 mt-2" />
                )}

                {showSolution && (
                  <div className="mt-3 rounded-xl bg-zinc-50 border border-zinc-200 p-3 text-xs space-y-1">
                    <div className="font-semibold text-indigo-700">
                      选拔依据：{item.selectionReason}
                    </div>
                    {item.question.referenceAnswer && (
                      <div>
                        <span className="font-semibold">参考答案：</span>
                        <MathContent text={item.question.referenceAnswer} className="!text-zinc-900 inline" />
                      </div>
                    )}
                    {item.variantSolutionMd && (
                      <MathContent text={item.variantSolutionMd} className="!text-zinc-800" />
                    )}
                  </div>
                )}
              </div>
            );
          })}
        </div>
      </div>
    </div>
  );
};
