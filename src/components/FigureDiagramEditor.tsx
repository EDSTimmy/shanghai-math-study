import React, { useMemo, useState } from 'react';
import {
  ImagePlus,
  Camera,
  ClipboardPaste,
  Trash2,
  Plus,
  Sparkles,
  Loader2,
  Shapes,
  Box,
  AlertCircle,
} from 'lucide-react';
import { buildDiagramGeneratePrompt } from '../data/shanghaiRules';
import { Diagram2DSpec, Diagram3DSpec, MistakeDiagram } from '../db/repository';
import {
  AiSettings,
  ClipboardTaskPacket,
  extractAndRepairJson,
  formatErrorMessage,
  runGeminiTask,
} from '../services/llmService';
import { compressImageFile } from '../services/pdfService';
import { MathDiagram2D } from './MathDiagram2D';
import { Geometry3DCanvas } from './Geometry3DCanvas';
import { ClipboardBridgeSheet } from './ClipboardBridgeSheet';

export interface EditableFigure {
  page: number;
  dataUrl?: string;
  caption?: string;
}

interface FigureDiagramEditorProps {
  stemLatex: string;
  aiSettings: AiSettings;
  figures: EditableFigure[];
  diagram: MistakeDiagram;
  onChangeFigures: (next: EditableFigure[]) => void;
  onChangeDiagram: (next: MistakeDiagram) => void;
}

const PRESET_2D: Array<{ name: string; spec: Diagram2DSpec }> = [
  {
    name: '指对函数对比',
    spec: {
      xRange: [-2, 4],
      yRange: [-2, 5],
      curves: [
        { expr: 'exp(x)', color: '#38bdf8', label: 'y=e^x' },
        { expr: 'log(x)', color: '#4ade80', label: 'y=ln(x)' },
        { expr: 'x', color: '#94a3b8', label: 'y=x' },
      ],
      points: [
        { x: 0, y: 1, label: '(0,1)', color: '#38bdf8' },
        { x: 1, y: 0, label: '(1,0)', color: '#4ade80' },
      ],
    },
  },
  {
    name: '椭圆与直线',
    spec: {
      xRange: [-3, 4],
      yRange: [-2, 2],
      ellipses: [{ cx: 0, cy: 0, rx: 2, ry: 1, color: '#38bdf8', label: 'x²/4+y²=1' }],
      lines: [{ x1: -2, y1: -1.2, x2: 3, y2: 0.8, color: '#f87171', label: '直线 l' }],
      points: [{ x: 1.732, y: 0, label: 'F(√3,0)', color: '#facc15' }],
    },
  },
  {
    name: '三角函数图像',
    spec: {
      xRange: [-3.5, 6.5],
      yRange: [-2.2, 2.2],
      curves: [
        { expr: '2*sin(x + pi/6)', color: '#38bdf8', label: '2sin(x+π/6)' },
        { expr: 'cos(x)', color: '#a78bfa', label: 'cos(x)' },
      ],
      points: [{ x: 1.047, y: 2, label: '最高点', color: '#f87171' }],
    },
  },
  {
    name: '二次抛物线',
    spec: {
      xRange: [-3, 5],
      yRange: [-3, 6],
      curves: [{ expr: 'x^2 - 2*x - 1', color: '#38bdf8', label: 'x²-2x-1' }],
      lines: [{ x1: -2, y1: 1, x2: 4, y2: 1, dashed: true, color: '#4ade80', label: 'y=1' }],
      points: [{ x: 1, y: -2, label: '顶点(1,-2)', color: '#facc15' }],
    },
  },
];

const PRESET_3D: Array<{ name: string; spec: Diagram3DSpec }> = [
  {
    name: '直三棱柱建系',
    spec: {
      vertices: [
        { name: 'A', x: 0, y: 0, z: 0 },
        { name: 'B', x: 2, y: 0, z: 0 },
        { name: 'C', x: 0, y: 2, z: 0 },
        { name: 'A1', x: 0, y: 0, z: 3 },
        { name: 'B1', x: 2, y: 0, z: 3 },
        { name: 'C1', x: 0, y: 2, z: 3 },
        { name: 'D', x: 1, y: 1, z: 0 },
      ],
      edges: [
        { from: 'A', to: 'B', style: 'solid' },
        { from: 'A', to: 'C', style: 'dashed' },
        { from: 'B', to: 'C', style: 'solid' },
        { from: 'A', to: 'A1', style: 'dashed' },
        { from: 'B', to: 'B1', style: 'solid' },
        { from: 'C', to: 'C1', style: 'solid' },
        { from: 'A1', to: 'B1', style: 'solid' },
        { from: 'A1', to: 'C1', style: 'solid' },
        { from: 'B1', to: 'C1', style: 'solid' },
        { from: 'A1', to: 'B', style: 'highlight', color: '#ef4444' },
        { from: 'A', to: 'D', style: 'highlight', color: '#4ade80' },
      ],
      faces: [{ vertices: ['B', 'C', 'C1', 'B1'], color: '#38bdf8', opacity: 0.16 }],
    },
  },
  {
    name: '正四棱锥 P-ABCD',
    spec: {
      vertices: [
        { name: 'P', x: 0, y: 0, z: 2.6 },
        { name: 'A', x: -1.5, y: -1.5, z: 0 },
        { name: 'B', x: 1.5, y: -1.5, z: 0 },
        { name: 'C', x: 1.5, y: 1.5, z: 0 },
        { name: 'D', x: -1.5, y: 1.5, z: 0 },
        { name: 'O', x: 0, y: 0, z: 0 },
      ],
      edges: [
        { from: 'A', to: 'B', style: 'solid' },
        { from: 'B', to: 'C', style: 'solid' },
        { from: 'C', to: 'D', style: 'dashed' },
        { from: 'D', to: 'A', style: 'dashed' },
        { from: 'P', to: 'A', style: 'solid' },
        { from: 'P', to: 'B', style: 'solid' },
        { from: 'P', to: 'C', style: 'solid' },
        { from: 'P', to: 'D', style: 'dashed' },
        { from: 'P', to: 'O', style: 'highlight', color: '#38bdf8' },
      ],
      faces: [{ vertices: ['P', 'A', 'B'], color: '#38bdf8', opacity: 0.14 }],
    },
  },
  {
    name: '正方体截面',
    spec: {
      vertices: [
        { name: 'A', x: 0, y: 0, z: 0 },
        { name: 'B', x: 2, y: 0, z: 0 },
        { name: 'C', x: 2, y: 2, z: 0 },
        { name: 'D', x: 0, y: 2, z: 0 },
        { name: 'A1', x: 0, y: 0, z: 2 },
        { name: 'B1', x: 2, y: 0, z: 2 },
        { name: 'C1', x: 2, y: 2, z: 2 },
        { name: 'D1', x: 0, y: 2, z: 2 },
      ],
      edges: [
        { from: 'A', to: 'B', style: 'solid' },
        { from: 'B', to: 'C', style: 'solid' },
        { from: 'C', to: 'D', style: 'dashed' },
        { from: 'D', to: 'A', style: 'dashed' },
        { from: 'A', to: 'A1', style: 'dashed' },
        { from: 'B', to: 'B1', style: 'solid' },
        { from: 'C', to: 'C1', style: 'solid' },
        { from: 'D', to: 'D1', style: 'solid' },
        { from: 'A1', to: 'B1', style: 'solid' },
        { from: 'B1', to: 'C1', style: 'solid' },
        { from: 'C1', to: 'D1', style: 'solid' },
        { from: 'D1', to: 'A1', style: 'solid' },
        { from: 'A', to: 'C1', style: 'highlight', color: '#f87171' },
      ],
      faces: [{ vertices: ['A', 'B1', 'C1', 'D'], color: '#4ade80', opacity: 0.16 }],
    },
  },
];

export const FigureDiagramEditor: React.FC<FigureDiagramEditorProps> = ({
  stemLatex,
  aiSettings,
  figures,
  diagram,
  onChangeFigures,
  onChangeDiagram,
}) => {
  const [activeTab, setActiveTab] = useState<'image' | '2d' | '3d'>(
    diagram?.kind === '3d' ? '3d' : diagram?.kind === '2d' ? '2d' : 'image',
  );
  const [aiLoading, setAiLoading] = useState(false);
  const [aiError, setAiError] = useState('');
  const [clipboardPacket, setClipboardPacket] = useState<ClipboardTaskPacket | null>(null);
  const [jsonError, setJsonError] = useState('');
  const [showAdvancedJson, setShowAdvancedJson] = useState(false);

  const spec2d: Diagram2DSpec = useMemo(
    () =>
      diagram?.kind === '2d'
        ? diagram.spec_2d
        : { xRange: [-4, 4], yRange: [-3, 5], curves: [], lines: [], ellipses: [], points: [] },
    [diagram],
  );

  const spec3d: Diagram3DSpec = useMemo(
    () =>
      diagram?.kind === '3d'
        ? diagram.spec_3d
        : PRESET_3D[0].spec,
    [diagram],
  );

  const handleUploadImage = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    try {
      const compressed = await compressImageFile(file, 1400);
      onChangeFigures([
        ...figures,
        { page: 1, dataUrl: compressed.dataUrl, caption: file.name.replace(/\.[^.]+$/, '') || '配图' },
      ]);
    } catch (err) {
      setAiError(`读取图片失败: ${formatErrorMessage(err)}`);
    }
    e.target.value = '';
  };

  const handlePasteImageFromClipboard = async () => {
    setAiError('');
    try {
      if (!navigator.clipboard || !navigator.clipboard.read) {
        setAiError('当前环境不支持直接读取图片剪贴板，请使用「上传/拍照」或在下方粘贴区按 Ctrl+V。');
        return;
      }
      const items = await navigator.clipboard.read();
      for (const item of items) {
        const imgType = item.types.find((t) => t.startsWith('image/'));
        if (imgType) {
          const blob = await item.getType(imgType);
          const file = new File([blob], 'clipboard-figure.png', { type: imgType });
          const compressed = await compressImageFile(file, 1400);
          onChangeFigures([
            ...figures,
            { page: 1, dataUrl: compressed.dataUrl, caption: '剪贴板插图' },
          ]);
          return;
        }
      }
      setAiError('剪贴板中未检测到图片数据。');
    } catch (err) {
      setAiError(`读取剪贴板图片失败，可直接在虚线框内 Ctrl+V 粘贴或点上传文件 (${formatErrorMessage(err)})`);
    }
  };

  const handlePasteEvent = async (e: React.ClipboardEvent<HTMLDivElement>) => {
    const files = e.clipboardData?.files;
    if (!files || files.length === 0) return;
    const imgFile = Array.from(files).find((f) => f.type.startsWith('image/'));
    if (!imgFile) return;
    e.preventDefault();
    const compressed = await compressImageFile(imgFile, 1400);
    onChangeFigures([...figures, { page: 1, dataUrl: compressed.dataUrl, caption: '粘贴插图' }]);
  };

  const applyDiagramFromAi = (parsed: { diagram?: MistakeDiagram }) => {
    if (!parsed.diagram) {
      throw new Error('AI 未返回有效的 diagram 对象。');
    }
    onChangeDiagram(parsed.diagram);
    if (parsed.diagram.kind === '2d') setActiveTab('2d');
    if (parsed.diagram.kind === '3d') setActiveTab('3d');
  };

  const handleAiGenerateDiagram = async () => {
    if (!stemLatex.trim()) {
      setAiError('请先填写题干内容，再让 AI 生成匹配的矢量图。');
      return;
    }
    setAiError('');
    const promptText = buildDiagramGeneratePrompt(stemLatex);

    if (aiSettings.mode === 'clipboard') {
      setClipboardPacket({
        title: 'AI 生成 2D/3D 精确矢量图',
        promptText,
        attachmentHint: '纯文本任务：复制发给 Gemini 后把返回的 JSON 粘贴回填即可实时渲染预览。',
      });
      return;
    }

    setAiLoading(true);
    try {
      const { data } = await runGeminiTask<{ diagram?: MistakeDiagram }>({
        settings: aiSettings,
        promptText,
      });
      applyDiagramFromAi(data);
    } catch (err) {
      setAiError(formatErrorMessage(err));
    } finally {
      setAiLoading(false);
    }
  };

  return (
    <div className="rounded-2xl bg-surfaceContainer p-3.5 border border-outlineVariant/60 space-y-3">
      {/* 顶部 FlClash 风格切换 Tabs + AI 生成按钮 */}
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-outlineVariant/50 pb-2">
        <div className="flex items-center gap-4">
          {[
            { id: 'image' as const, label: `图片插图 (${figures.length})`, icon: ImagePlus },
            { id: '2d' as const, label: '2D 矢量 SVG', icon: Shapes },
            { id: '3d' as const, label: '3D 立体几何', icon: Box },
          ].map((t) => {
            const Icon = t.icon;
            const active = activeTab === t.id;
            return (
              <button
                key={t.id}
                type="button"
                onClick={() => setActiveTab(t.id)}
                className={`relative pb-2 text-xs font-semibold inline-flex items-center gap-1.5 transition-colors ${
                  active ? 'text-primary' : 'text-onSurfaceVariant hover:text-onSurface'
                }`}
              >
                <Icon className="w-3.5 h-3.5" />
                {t.label}
                {active && (
                  <span className="absolute left-0 right-0 -bottom-[9px] h-[3px] rounded-full bg-primary" />
                )}
              </button>
            );
          })}
        </div>

        <button
          type="button"
          disabled={aiLoading}
          onClick={handleAiGenerateDiagram}
          className="px-3 py-1.5 rounded-xl bg-primaryContainer text-onPrimaryContainer border border-primary/50 text-xs font-semibold inline-flex items-center gap-1.5 disabled:opacity-50"
        >
          {aiLoading ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Sparkles className="w-3.5 h-3.5" />}
          AI 自动生成矢量图
        </button>
      </div>

      {aiError && (
        <div className="rounded-xl bg-errorContainer text-onErrorContainer p-2.5 text-xs flex items-start gap-2">
          <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" />
          <span>{aiError}</span>
        </div>
      )}

      {/* 页签 1：图片插图 */}
      {activeTab === 'image' && (
        <div className="space-y-3" onPaste={handlePasteEvent}>
          <div className="flex flex-wrap items-center gap-2">
            <label className="px-3 py-1.5 rounded-xl bg-primary text-onPrimary text-xs font-semibold inline-flex items-center gap-1.5 cursor-pointer">
              <ImagePlus className="w-3.5 h-3.5" /> 上传图片
              <input type="file" accept="image/*" className="hidden" onChange={handleUploadImage} />
            </label>
            <label className="px-3 py-1.5 rounded-xl bg-secondaryContainer text-onSecondaryContainer text-xs font-semibold inline-flex items-center gap-1.5 cursor-pointer">
              <Camera className="w-3.5 h-3.5" /> 拍照
              <input type="file" accept="image/*" capture="environment" className="hidden" onChange={handleUploadImage} />
            </label>
            <button
              type="button"
              onClick={handlePasteImageFromClipboard}
              className="px-3 py-1.5 rounded-xl bg-surfaceContainerHigh text-onSurface text-xs font-medium inline-flex items-center gap-1.5"
            >
              <ClipboardPaste className="w-3.5 h-3.5" /> 粘贴剪贴板图片
            </button>
          </div>

          <div
            tabIndex={0}
            className="rounded-xl border border-dashed border-outlineVariant p-3 text-center text-[11px] text-onSurfaceVariant focus:outline-none focus:border-primary"
          >
            点击此处后按 Ctrl+V 可直接粘贴截图，或使用上方按钮上传/拍照。
          </div>

          {figures.length > 0 && (
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
              {figures.map((fig, idx) => (
                <div key={idx} className="rounded-xl bg-surfaceContainerLowest p-2.5 border border-outlineVariant/50 space-y-2">
                  {fig.dataUrl && (
                    <img
                      src={fig.dataUrl}
                      alt={fig.caption || '题图'}
                      className="w-full max-h-36 object-contain rounded-lg bg-white"
                    />
                  )}
                  <div className="flex items-center gap-2">
                    <input
                      value={fig.caption || ''}
                      onChange={(e) => {
                        const next = [...figures];
                        next[idx] = { ...fig, caption: e.target.value };
                        onChangeFigures(next);
                      }}
                      placeholder="图注（如 题图1）"
                      className="flex-1 rounded-lg px-2 py-1 text-xs border border-outlineVariant/50"
                    />
                    <button
                      type="button"
                      onClick={() => onChangeFigures(figures.filter((_, i) => i !== idx))}
                      className="p-1.5 rounded-lg bg-errorContainer text-onErrorContainer"
                      title="删除图片"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                    </button>
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>
      )}

      {/* 页签 2：2D 矢量 SVG 可视化编辑器 */}
      {activeTab === '2d' && (
        <div className="space-y-3">
          <div className="flex flex-wrap items-center gap-1.5">
            <span className="text-[11px] text-onSurfaceVariant mr-1">快捷模板：</span>
            {PRESET_2D.map((p) => (
              <button
                key={p.name}
                type="button"
                onClick={() => onChangeDiagram({ kind: '2d', spec_2d: structuredClone(p.spec) })}
                className="px-2.5 py-1 rounded-xl bg-surfaceContainerHigh hover:bg-primaryContainer text-[11px] font-medium"
              >
                {p.name}
              </button>
            ))}
            {diagram?.kind === '2d' && (
              <button
                type="button"
                onClick={() => onChangeDiagram(null)}
                className="px-2.5 py-1 rounded-xl bg-errorContainer text-onErrorContainer text-[11px] ml-auto"
              >
                清除矢量图
              </button>
            )}
          </div>

          <div className="grid grid-cols-1 lg:grid-cols-2 gap-3 items-start">
            {/* 表单编辑区 */}
            <div className="space-y-2.5 text-xs">
              <div className="grid grid-cols-4 gap-1.5">
                <div>
                  <label className="text-[10px] text-onSurfaceVariant">X最小</label>
                  <input
                    type="number"
                    value={spec2d.xRange[0]}
                    onChange={(e) =>
                      onChangeDiagram({
                        kind: '2d',
                        spec_2d: { ...spec2d, xRange: [Number(e.target.value), spec2d.xRange[1]] },
                      })
                    }
                    className="w-full rounded-lg px-2 py-1 border border-outlineVariant/50"
                  />
                </div>
                <div>
                  <label className="text-[10px] text-onSurfaceVariant">X最大</label>
                  <input
                    type="number"
                    value={spec2d.xRange[1]}
                    onChange={(e) =>
                      onChangeDiagram({
                        kind: '2d',
                        spec_2d: { ...spec2d, xRange: [spec2d.xRange[0], Number(e.target.value)] },
                      })
                    }
                    className="w-full rounded-lg px-2 py-1 border border-outlineVariant/50"
                  />
                </div>
                <div>
                  <label className="text-[10px] text-onSurfaceVariant">Y最小</label>
                  <input
                    type="number"
                    value={spec2d.yRange[0]}
                    onChange={(e) =>
                      onChangeDiagram({
                        kind: '2d',
                        spec_2d: { ...spec2d, yRange: [Number(e.target.value), spec2d.yRange[1]] },
                      })
                    }
                    className="w-full rounded-lg px-2 py-1 border border-outlineVariant/50"
                  />
                </div>
                <div>
                  <label className="text-[10px] text-onSurfaceVariant">Y最大</label>
                  <input
                    type="number"
                    value={spec2d.yRange[1]}
                    onChange={(e) =>
                      onChangeDiagram({
                        kind: '2d',
                        spec_2d: { ...spec2d, yRange: [spec2d.yRange[0], Number(e.target.value)] },
                      })
                    }
                    className="w-full rounded-lg px-2 py-1 border border-outlineVariant/50"
                  />
                </div>
              </div>

              {/* 函数曲线列表 */}
              <div className="space-y-1.5">
                <div className="flex items-center justify-between">
                  <span className="font-semibold text-[11px]">函数曲线 (支持 x^2, sin(x), exp(x), log(x))</span>
                  <button
                    type="button"
                    onClick={() =>
                      onChangeDiagram({
                        kind: '2d',
                        spec_2d: {
                          ...spec2d,
                          curves: [...(spec2d.curves ?? []), { expr: 'x^2', color: '#38bdf8', label: 'f(x)' }],
                        },
                      })
                    }
                    className="px-2 py-0.5 rounded-lg bg-primaryContainer text-onPrimaryContainer text-[11px] inline-flex items-center gap-1"
                  >
                    <Plus className="w-3 h-3" /> 加曲线
                  </button>
                </div>
                {(spec2d.curves ?? []).map((cv, idx) => (
                  <div key={idx} className="flex items-center gap-1.5">
                    <input
                      value={cv.expr}
                      onChange={(e) => {
                        const next = [...(spec2d.curves ?? [])];
                        next[idx] = { ...cv, expr: e.target.value };
                        onChangeDiagram({ kind: '2d', spec_2d: { ...spec2d, curves: next } });
                      }}
                      placeholder="如 exp(x)-x-1"
                      className="flex-1 rounded-lg px-2 py-1 font-mono border border-outlineVariant/50"
                    />
                    <input
                      value={cv.label || ''}
                      onChange={(e) => {
                        const next = [...(spec2d.curves ?? [])];
                        next[idx] = { ...cv, label: e.target.value };
                        onChangeDiagram({ kind: '2d', spec_2d: { ...spec2d, curves: next } });
                      }}
                      placeholder="标注"
                      className="w-20 rounded-lg px-2 py-1 border border-outlineVariant/50"
                    />
                    <button
                      type="button"
                      onClick={() =>
                        onChangeDiagram({
                          kind: '2d',
                          spec_2d: { ...spec2d, curves: (spec2d.curves ?? []).filter((_, i) => i !== idx) },
                        })
                      }
                      className="p-1 rounded-lg text-error"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                    </button>
                  </div>
                ))}
              </div>

              {/* 关键点列表 */}
              <div className="space-y-1.5">
                <div className="flex items-center justify-between">
                  <span className="font-semibold text-[11px]">特征标注点</span>
                  <button
                    type="button"
                    onClick={() =>
                      onChangeDiagram({
                        kind: '2d',
                        spec_2d: {
                          ...spec2d,
                          points: [...(spec2d.points ?? []), { x: 0, y: 0, label: 'O', color: '#4ade80' }],
                        },
                      })
                    }
                    className="px-2 py-0.5 rounded-lg bg-primaryContainer text-onPrimaryContainer text-[11px] inline-flex items-center gap-1"
                  >
                    <Plus className="w-3 h-3" /> 加点
                  </button>
                </div>
                {(spec2d.points ?? []).map((pt, idx) => (
                  <div key={idx} className="flex items-center gap-1.5">
                    <input
                      type="number"
                      step="0.1"
                      value={pt.x}
                      onChange={(e) => {
                        const next = [...(spec2d.points ?? [])];
                        next[idx] = { ...pt, x: Number(e.target.value) };
                        onChangeDiagram({ kind: '2d', spec_2d: { ...spec2d, points: next } });
                      }}
                      className="w-16 rounded-lg px-2 py-1 border border-outlineVariant/50"
                    />
                    <input
                      type="number"
                      step="0.1"
                      value={pt.y}
                      onChange={(e) => {
                        const next = [...(spec2d.points ?? [])];
                        next[idx] = { ...pt, y: Number(e.target.value) };
                        onChangeDiagram({ kind: '2d', spec_2d: { ...spec2d, points: next } });
                      }}
                      className="w-16 rounded-lg px-2 py-1 border border-outlineVariant/50"
                    />
                    <input
                      value={pt.label || ''}
                      onChange={(e) => {
                        const next = [...(spec2d.points ?? [])];
                        next[idx] = { ...pt, label: e.target.value };
                        onChangeDiagram({ kind: '2d', spec_2d: { ...spec2d, points: next } });
                      }}
                      placeholder="点名"
                      className="flex-1 rounded-lg px-2 py-1 border border-outlineVariant/50"
                    />
                    <button
                      type="button"
                      onClick={() =>
                        onChangeDiagram({
                          kind: '2d',
                          spec_2d: { ...spec2d, points: (spec2d.points ?? []).filter((_, i) => i !== idx) },
                        })
                      }
                      className="p-1 rounded-lg text-error"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                    </button>
                  </div>
                ))}
              </div>

              <button
                type="button"
                onClick={() => setShowAdvancedJson((v) => !v)}
                className="text-[11px] text-primary underline"
              >
                {showAdvancedJson ? '收起高级 JSON' : '展开高级 JSON（编辑椭圆/直线段）'}
              </button>
              {showAdvancedJson && (
                <div className="space-y-1">
                  <textarea
                    rows={5}
                    defaultValue={JSON.stringify(spec2d, null, 2)}
                    onBlur={(e) => {
                      try {
                        const parsed = JSON.parse(e.target.value) as Diagram2DSpec;
                        setJsonError('');
                        onChangeDiagram({ kind: '2d', spec_2d: parsed });
                      } catch (err) {
                        setJsonError(`2D JSON 语法错误: ${formatErrorMessage(err)}`);
                      }
                    }}
                    className="w-full rounded-xl p-2 text-[11px] font-mono border border-outlineVariant/50"
                  />
                  {jsonError && <div className="text-[11px] text-error">{jsonError}</div>}
                </div>
              )}
            </div>

            {/* 实时 SVG 预览 */}
            <MathDiagram2D spec={spec2d} height={220} />
          </div>
        </div>
      )}

      {/* 页签 3：3D 立体几何实时编辑 */}
      {activeTab === '3d' && (
        <div className="space-y-3">
          <div className="flex flex-wrap items-center gap-1.5">
            <span className="text-[11px] text-onSurfaceVariant mr-1">3D 模板：</span>
            {PRESET_3D.map((p) => (
              <button
                key={p.name}
                type="button"
                onClick={() => onChangeDiagram({ kind: '3d', spec_3d: structuredClone(p.spec) })}
                className="px-2.5 py-1 rounded-xl bg-surfaceContainerHigh hover:bg-primaryContainer text-[11px] font-medium"
              >
                {p.name}
              </button>
            ))}
            {diagram?.kind === '3d' && (
              <button
                type="button"
                onClick={() => onChangeDiagram(null)}
                className="px-2.5 py-1 rounded-xl bg-errorContainer text-onErrorContainer text-[11px] ml-auto"
              >
                清除 3D 图
              </button>
            )}
          </div>

          <div className="grid grid-cols-1 lg:grid-cols-2 gap-3 items-start">
            <div className="space-y-1.5">
              <div className="text-[11px] text-onSurfaceVariant">
                编辑顶点/棱/辅助线 JSON（失焦或点应用即刻刷新 3D 视图）：
              </div>
              <textarea
                key={JSON.stringify(spec3d.vertices)}
                rows={9}
                defaultValue={JSON.stringify(spec3d, null, 2)}
                onBlur={(e) => {
                  try {
                    const parsed = JSON.parse(e.target.value) as Diagram3DSpec;
                    setJsonError('');
                    onChangeDiagram({ kind: '3d', spec_3d: parsed });
                  } catch (err) {
                    setJsonError(`3D JSON 语法错误: ${formatErrorMessage(err)}`);
                  }
                }}
                className="w-full rounded-xl p-2.5 text-[11px] font-mono border border-outlineVariant/50"
              />
              {jsonError && <div className="text-[11px] text-error">{jsonError}</div>}
            </div>

            <Geometry3DCanvas spec={spec3d} height={240} />
          </div>
        </div>
      )}

      <ClipboardBridgeSheet
        open={Boolean(clipboardPacket)}
        packet={clipboardPacket}
        onClose={() => setClipboardPacket(null)}
        onSubmitJsonText={async (raw) => {
          const parsed = extractAndRepairJson<{ diagram?: MistakeDiagram }>(raw);
          applyDiagramFromAi(parsed);
        }}
      />
    </div>
  );
};
