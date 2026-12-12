import React, { useEffect, useId, useMemo, useRef, useState } from 'react';
import { compile, EvalFunction } from 'mathjs';
import { ZoomIn, ZoomOut, RotateCcw, Maximize2 } from 'lucide-react';
import { Diagram2DSpec } from '../db/repository';

interface MathDiagram2DProps {
  spec: Diagram2DSpec;
  height?: number;
}

export interface PlotBounds {
  xMin: number;
  xMax: number;
  yMin: number;
  yMax: number;
  pxPerUnitX: number;
  pxPerUnitY: number;
}

/**
 * 计算 2D SVG 数学绘图坐标范围：
 * - equalAspect=true（默认）保证横轴与纵轴每单位长度对应的像素完全一致（严格 1:1 等比例）；
 * - equalAspect=false（自适应模式）按原始 xRange/yRange 铺满画布。
 */
export function computeEqualAspectBounds(params: {
  xRange: [number, number];
  yRange: [number, number];
  plotW: number;
  plotH: number;
  zoom: number;
  panX: number;
  panY: number;
  equalAspect: boolean;
}): PlotBounds {
  const { xRange, yRange, plotW, plotH, zoom, panX, panY, equalAspect } = params;
  const rawSpanX = Math.max(0.5, Math.abs(xRange[1] - xRange[0]));
  const rawSpanY = Math.max(0.5, Math.abs(yRange[1] - yRange[0]));
  const cx = (xRange[0] + xRange[1]) / 2 + panX;
  const cy = (yRange[0] + yRange[1]) / 2 + panY;
  const safeZoom = Math.max(0.2, Math.min(8, zoom));

  if (equalAspect) {
    const basePxPerUnit = Math.min(plotW / rawSpanX, plotH / rawSpanY);
    const scale = basePxPerUnit * safeZoom;
    const halfX = plotW / (2 * scale);
    const halfY = plotH / (2 * scale);
    return {
      xMin: cx - halfX,
      xMax: cx + halfX,
      yMin: cy - halfY,
      yMax: cy + halfY,
      pxPerUnitX: scale,
      pxPerUnitY: scale,
    };
  }

  const halfX = rawSpanX / (2 * safeZoom);
  const halfY = rawSpanY / (2 * safeZoom);
  return {
    xMin: cx - halfX,
    xMax: cx + halfX,
    yMin: cy - halfY,
    yMax: cy + halfY,
    pxPerUnitX: plotW / (2 * halfX),
    pxPerUnitY: plotH / (2 * halfY),
  };
}

/**
 * 规整 2D 曲线绘图表达式，兼容常见数学简写：
 * - lg(...) -> log10(...)
 * - ln(...) -> log(...)
 * - 任意底数对数 log5(...) / log_5(...) -> (log(...)/log(5))（支持嵌套括号）
 */
export function normalizePlotExpr(expr: string): string {
  let res = expr
    .trim()
    .replace(/\blg\(/g, 'log10(')
    .replace(/\bln\(/g, 'log(');

  const baseLogRe = /\blog_?(\d+(?:\.\d+)?)\s*\(/;
  let safety = 0;
  while (safety < 20) {
    const match = baseLogRe.exec(res);
    if (!match) break;
    safety += 1;
    const base = match[1];
    const startIdx = match.index;
    const openParenIdx = startIdx + match[0].length - 1;

    let depth = 1;
    let closeIdx = -1;
    for (let i = openParenIdx + 1; i < res.length; i++) {
      if (res[i] === '(') depth += 1;
      else if (res[i] === ')') {
        depth -= 1;
        if (depth === 0) {
          closeIdx = i;
          break;
        }
      }
    }
    if (closeIdx === -1) break;

    const inner = res.slice(openParenIdx + 1, closeIdx);
    const replacement = `(log(${inner})/log(${base}))`;
    res = res.slice(0, startIdx) + replacement + res.slice(closeIdx + 1);
  }
  return res;
}

const MIN_ZOOM = 0.2;
const MAX_ZOOM = 8;
const MAX_COMPILED_CACHE = 400;
const compiledExprCache = new Map<string, EvalFunction | null>();

/**
 * 预编译并缓存 2D 绘图表达式，避免每次采样循环重复执行 mathjs 词法与 AST 解析。
 */
export function compilePlotExpr(expr: string): ((x: number) => number) | null {
  const normExpr = normalizePlotExpr(expr);
  if (!normExpr) return null;
  let compiled = compiledExprCache.get(normExpr);
  if (compiled === undefined) {
    try {
      compiled = compile(normExpr);
    } catch {
      compiled = null;
    }
    if (compiledExprCache.size >= MAX_COMPILED_CACHE) {
      const oldest = compiledExprCache.keys().next().value;
      if (oldest !== undefined) compiledExprCache.delete(oldest);
    }
    compiledExprCache.set(normExpr, compiled);
  }
  if (!compiled) return null;
  const fn = compiled;
  const scope = { x: 0, t: 0, u: 0, e: Math.E, pi: Math.PI };
  return (x: number) => {
    scope.x = x;
    scope.t = x;
    scope.u = x;
    return Number(fn.evaluate(scope));
  };
}

function clampZoom(z: number): number {
  return Math.min(MAX_ZOOM, Math.max(MIN_ZOOM, z));
}

const MathDiagram2DInner: React.FC<MathDiagram2DProps> = ({ spec, height = 270 }) => {
  const clipId = useId();
  const svgRef = useRef<SVGSVGElement | null>(null);
  const [zoom, setZoom] = useState(1);
  const [pan, setPan] = useState({ x: 0, y: 0 });
  const [equalAspect, setEqualAspect] = useState(true);

  const width = 460;
  const pad = 28;
  const plotW = width - pad * 2;
  const plotH = height - pad * 2;

  useEffect(() => {
    setZoom(1);
    setPan({ x: 0, y: 0 });
  }, [spec]);

  const bounds = useMemo(
    () =>
      computeEqualAspectBounds({
        xRange: spec.xRange,
        yRange: spec.yRange,
        plotW,
        plotH,
        zoom,
        panX: pan.x,
        panY: pan.y,
        equalAspect,
      }),
    [spec.xRange, spec.yRange, plotW, plotH, zoom, pan.x, pan.y, equalAspect],
  );

  const { xMin, xMax, yMin, yMax, pxPerUnitX, pxPerUnitY } = bounds;

  const toPxX = (x: number) => pad + ((x - xMin) / (xMax - xMin)) * plotW;
  const toPxY = (y: number) => pad + ((yMax - y) / (yMax - yMin)) * plotH;

  // 手势交互状态记录（支持单指平移、双指以中点锚定捏合缩放、桌面滚轮缩放）
  const pointersRef = useRef<Map<number, { x: number; y: number }>>(new Map());
  const dragRef = useRef<{
    startX: number;
    startY: number;
    panX: number;
    panY: number;
    pxPerX: number;
    pxPerY: number;
  } | null>(null);
  const pinchRef = useRef<{
    initDist: number;
    initZoom: number;
    anchorMathX: number;
    anchorMathY: number;
    anchorPlotRatioX: number;
    anchorPlotRatioY: number;
  } | null>(null);

  const boundsRef = useRef(bounds);
  boundsRef.current = bounds;
  const zoomRef = useRef(zoom);
  zoomRef.current = zoom;
  const panRef = useRef(pan);
  panRef.current = pan;
  const equalAspectRef = useRef(equalAspect);
  equalAspectRef.current = equalAspect;
  const pendingMoveRef = useRef<{ zoom?: number; pan?: { x: number; y: number } } | null>(null);
  const rafMoveRef = useRef<number | null>(null);

  useEffect(() => {
    return () => {
      if (rafMoveRef.current !== null) cancelAnimationFrame(rafMoveRef.current);
    };
  }, []);

  const scheduleMoveCommit = (next: { zoom?: number; pan?: { x: number; y: number } }) => {
    pendingMoveRef.current = next;
    if (rafMoveRef.current === null) {
      rafMoveRef.current = requestAnimationFrame(() => {
        rafMoveRef.current = null;
        const p = pendingMoveRef.current;
        pendingMoveRef.current = null;
        if (!p) return;
        if (p.zoom !== undefined) setZoom(p.zoom);
        if (p.pan !== undefined) setPan(p.pan);
      });
    }
  };

  const clientToPlotRatios = (clientX: number, clientY: number) => {
    const svg = svgRef.current;
    if (!svg) return { ratioX: 0.5, ratioY: 0.5, cssToSvgX: 1, cssToSvgY: 1 };
    const rect = svg.getBoundingClientRect();
    const cssToSvgX = rect.width > 0 ? width / rect.width : 1;
    const cssToSvgY = rect.height > 0 ? height / rect.height : 1;
    const svgX = (clientX - rect.left) * cssToSvgX;
    const svgY = (clientY - rect.top) * cssToSvgY;
    return {
      ratioX: (svgX - pad) / plotW,
      ratioY: (svgY - pad) / plotH,
      cssToSvgX,
      cssToSvgY,
    };
  };

  const applyZoomWithAnchor = (nextZoom: number, ratioX: number, ratioY: number) => {
    const clampedZoom = clampZoom(nextZoom);
    const curBounds = boundsRef.current;
    const anchorMathX = curBounds.xMin + ratioX * (curBounds.xMax - curBounds.xMin);
    const anchorMathY = curBounds.yMax - ratioY * (curBounds.yMax - curBounds.yMin);

    const newBoundsAtZeroPan = computeEqualAspectBounds({
      xRange: spec.xRange,
      yRange: spec.yRange,
      plotW,
      plotH,
      zoom: clampedZoom,
      panX: 0,
      panY: 0,
      equalAspect: equalAspectRef.current,
    });
    const newSpanX = newBoundsAtZeroPan.xMax - newBoundsAtZeroPan.xMin;
    const newSpanY = newBoundsAtZeroPan.yMax - newBoundsAtZeroPan.yMin;
    const newCx = anchorMathX - (ratioX - 0.5) * newSpanX;
    const newCy = anchorMathY + (ratioY - 0.5) * newSpanY;
    const origCx = (spec.xRange[0] + spec.xRange[1]) / 2;
    const origCy = (spec.yRange[0] + spec.yRange[1]) / 2;
    setZoom(clampedZoom);
    setPan({ x: newCx - origCx, y: newCy - origCy });
  };

  // 非 passive wheel 监听以阻止页面整体滚动
  useEffect(() => {
    const svg = svgRef.current;
    if (!svg) return;
    const onWheel = (e: WheelEvent) => {
      e.preventDefault();
      e.stopPropagation();
      const factor = e.deltaY < 0 ? 1.15 : 1 / 1.15;
      const { ratioX, ratioY } = clientToPlotRatios(e.clientX, e.clientY);
      applyZoomWithAnchor(zoomRef.current * factor, ratioX, ratioY);
    };
    svg.addEventListener('wheel', onWheel, { passive: false });
    return () => svg.removeEventListener('wheel', onWheel);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [spec]);

  const handlePointerDown = (e: React.PointerEvent<SVGSVGElement>) => {
    e.currentTarget.setPointerCapture(e.pointerId);
    pointersRef.current.set(e.pointerId, { x: e.clientX, y: e.clientY });

    if (pointersRef.current.size === 2) {
      const [p1, p2] = Array.from(pointersRef.current.values());
      const dist = Math.hypot(p1.x - p2.x, p1.y - p2.y) || 1;
      const midX = (p1.x + p2.x) / 2;
      const midY = (p1.y + p2.y) / 2;
      const { ratioX, ratioY } = clientToPlotRatios(midX, midY);
      const curBounds = boundsRef.current;
      pinchRef.current = {
        initDist: dist,
        initZoom: zoomRef.current,
        anchorMathX: curBounds.xMin + ratioX * (curBounds.xMax - curBounds.xMin),
        anchorMathY: curBounds.yMax - ratioY * (curBounds.yMax - curBounds.yMin),
        anchorPlotRatioX: ratioX,
        anchorPlotRatioY: ratioY,
      };
      dragRef.current = null;
    } else if (pointersRef.current.size === 1) {
      pinchRef.current = null;
      dragRef.current = {
        startX: e.clientX,
        startY: e.clientY,
        panX: panRef.current.x,
        panY: panRef.current.y,
        pxPerX: boundsRef.current.pxPerUnitX,
        pxPerY: boundsRef.current.pxPerUnitY,
      };
    }
  };

  const handlePointerMove = (e: React.PointerEvent<SVGSVGElement>) => {
    if (!pointersRef.current.has(e.pointerId)) return;
    pointersRef.current.set(e.pointerId, { x: e.clientX, y: e.clientY });

    if (pointersRef.current.size === 2 && pinchRef.current) {
      const [p1, p2] = Array.from(pointersRef.current.values());
      const dist = Math.hypot(p1.x - p2.x, p1.y - p2.y) || 1;
      const midX = (p1.x + p2.x) / 2;
      const midY = (p1.y + p2.y) / 2;
      const { ratioX, ratioY } = clientToPlotRatios(midX, midY);
      const nextZoom = clampZoom((pinchRef.current.initZoom * dist) / pinchRef.current.initDist);
      const zeroPanBounds = computeEqualAspectBounds({
        xRange: spec.xRange,
        yRange: spec.yRange,
        plotW,
        plotH,
        zoom: nextZoom,
        panX: 0,
        panY: 0,
        equalAspect: equalAspectRef.current,
      });
      const newSpanX = zeroPanBounds.xMax - zeroPanBounds.xMin;
      const newSpanY = zeroPanBounds.yMax - zeroPanBounds.yMin;
      const newCx = pinchRef.current.anchorMathX - (ratioX - 0.5) * newSpanX;
      const newCy = pinchRef.current.anchorMathY + (ratioY - 0.5) * newSpanY;
      const origCx = (spec.xRange[0] + spec.xRange[1]) / 2;
      const origCy = (spec.yRange[0] + spec.yRange[1]) / 2;
      scheduleMoveCommit({
        zoom: nextZoom,
        pan: { x: newCx - origCx, y: newCy - origCy },
      });
      return;
    }

    if (pointersRef.current.size === 1 && dragRef.current) {
      const svg = svgRef.current;
      const rect = svg?.getBoundingClientRect();
      const cssToSvgX = rect && rect.width > 0 ? width / rect.width : 1;
      const cssToSvgY = rect && rect.height > 0 ? height / rect.height : 1;
      const dxSvg = (e.clientX - dragRef.current.startX) * cssToSvgX;
      const dySvg = (e.clientY - dragRef.current.startY) * cssToSvgY;
      scheduleMoveCommit({
        pan: {
          x: dragRef.current.panX - dxSvg / dragRef.current.pxPerX,
          y: dragRef.current.panY + dySvg / dragRef.current.pxPerY,
        },
      });
    }
  };

  const handlePointerUp = (e: React.PointerEvent<SVGSVGElement>) => {
    pointersRef.current.delete(e.pointerId);
    if (pointersRef.current.size < 2) {
      pinchRef.current = null;
    }
    if (pointersRef.current.size === 1) {
      const [rem] = Array.from(pointersRef.current.values());
      dragRef.current = {
        startX: rem.x,
        startY: rem.y,
        panX: panRef.current.x,
        panY: panRef.current.y,
        pxPerX: boundsRef.current.pxPerUnitX,
        pxPerY: boundsRef.current.pxPerUnitY,
      };
    } else if (pointersRef.current.size === 0) {
      dragRef.current = null;
    }
  };

  const curvePaths = useMemo(() => {
    return (spec.curves ?? []).map((curve) => {
      const steps = 240;
      const dx = (xMax - xMin) / steps;
      const segments: string[] = [];
      let penDown = false;
      const evalFn = compilePlotExpr(curve.expr);
      if (!evalFn) {
        return {
          d: '',
          color: curve.color || '#2563eb',
          label: curve.label,
        };
      }

      const ySpan = yMax - yMin;
      const yLo = yMin - ySpan * 0.6;
      const yHi = yMax + ySpan * 0.6;

      for (let i = 0; i <= steps; i++) {
        const x = xMin + i * dx;
        try {
          const y = evalFn(x);
          if (!Number.isFinite(y) || y < yLo || y > yHi) {
            penDown = false;
            continue;
          }
          const px = toPxX(x).toFixed(1);
          const py = toPxY(y).toFixed(1);
          segments.push(`${penDown ? 'L' : 'M'}${px},${py}`);
          penDown = true;
        } catch {
          penDown = false;
        }
      }
      return {
        d: segments.join(' '),
        color: curve.color || '#2563eb',
        label: curve.label,
      };
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [spec.curves, xMin, xMax, yMin, yMax]);

  const { gridTicksX, gridTicksY } = useMemo(() => {
    const unifiedStep = equalAspect ? computeAxisGridStep(pxPerUnitX, 22) : undefined;
    return {
      gridTicksX: computeAxisGridTicks(xMin, xMax, pxPerUnitX, unifiedStep, 22),
      gridTicksY: computeAxisGridTicks(yMin, yMax, pxPerUnitY, unifiedStep, 22),
    };
  }, [xMin, xMax, yMin, yMax, pxPerUnitX, pxPerUnitY, equalAspect]);

  const originX = toPxX(0);
  const originY = toPxY(0);

  return (
    <div className="rounded-2xl bg-surfaceContainerLowest p-3 border border-outlineVariant/40">
      <div className="flex items-center justify-between gap-2 mb-2">
        <div className="flex items-center gap-2 min-w-0">
          <span className="text-xs font-medium text-onSurfaceVariant truncate">
            精确 2D 矢量图解
          </span>
          <span className="text-[10.5px] text-onSurfaceVariant/75 hidden sm:inline">
            支持单指拖动与双指缩放
          </span>
        </div>
        <div className="flex items-center gap-1 shrink-0">
          <button
            type="button"
            onClick={() => setEqualAspect((v) => !v)}
            className={`px-2 py-1 rounded-xl text-[10.5px] font-semibold inline-flex items-center gap-1 ${
              equalAspect
                ? 'bg-primaryContainer text-onPrimaryContainer'
                : 'bg-surfaceContainer text-onSurfaceVariant'
            }`}
            title={equalAspect ? '当前为严格 1:1 等比例轴' : '当前为自适应填充范围'}
          >
            <Maximize2 className="w-3 h-3" />
            {equalAspect ? '1:1' : '自适应'}
          </button>
          <button
            type="button"
            onClick={() => setZoom((z) => clampZoom(Number((z * 1.25).toFixed(2))))}
            className="p-1.5 rounded-xl bg-surfaceContainer hover:bg-surfaceContainerHigh text-onSurface"
            title="放大"
          >
            <ZoomIn className="w-3.5 h-3.5" />
          </button>
          <button
            type="button"
            onClick={() => setZoom((z) => clampZoom(Number((z / 1.25).toFixed(2))))}
            className="p-1.5 rounded-xl bg-surfaceContainer hover:bg-surfaceContainerHigh text-onSurface"
            title="缩小"
          >
            <ZoomOut className="w-3.5 h-3.5" />
          </button>
          <button
            type="button"
            onClick={() => {
              setZoom(1);
              setPan({ x: 0, y: 0 });
            }}
            className="p-1.5 rounded-xl bg-surfaceContainer hover:bg-surfaceContainerHigh text-onSurface"
            title="复位"
          >
            <RotateCcw className="w-3.5 h-3.5" />
          </button>
        </div>
      </div>

      <svg
        ref={svgRef}
        viewBox={`0 0 ${width} ${height}`}
        onPointerDown={handlePointerDown}
        onPointerMove={handlePointerMove}
        onPointerUp={handlePointerUp}
        onPointerCancel={handlePointerUp}
        className="w-full h-auto select-none touch-none cursor-grab active:cursor-grabbing rounded-xl bg-white dark:bg-zinc-950"
      >
        <defs>
          <clipPath id={clipId}>
            <rect x={pad} y={pad} width={plotW} height={plotH} />
          </clipPath>
        </defs>

        {/* 网格（含奇/偶数完整整数轴与缩放自适应次网格） */}
        {gridTicksX.map((tk) => (
          <g key={`gx-${tk.value}`}>
            <line
              x1={toPxX(tk.value)}
              y1={pad}
              x2={toPxX(tk.value)}
              y2={pad + plotH}
              stroke="currentColor"
              strokeOpacity={tk.major ? 0.11 : 0.06}
              strokeWidth={1}
            />
            {tk.major && (
              <text
                x={toPxX(tk.value)}
                y={height - 8}
                textAnchor="middle"
                fontSize={9}
                fill="#64748b"
              >
                {tk.value}
              </text>
            )}
          </g>
        ))}
        {gridTicksY.map((tk) => (
          <g key={`gy-${tk.value}`}>
            <line
              x1={pad}
              y1={toPxY(tk.value)}
              x2={pad + plotW}
              y2={toPxY(tk.value)}
              stroke="currentColor"
              strokeOpacity={tk.major ? 0.11 : 0.06}
              strokeWidth={1}
            />
            {tk.major && (
              <text
                x={pad - 5}
                y={toPxY(tk.value) + 3}
                textAnchor="end"
                fontSize={9}
                fill="#64748b"
              >
                {tk.value}
              </text>
            )}
          </g>
        ))}

        {/* 坐标轴 */}
        {originY >= pad && originY <= pad + plotH && (
          <line x1={pad} y1={originY} x2={pad + plotW} y2={originY} stroke="#64748b" strokeWidth={1.3} />
        )}
        {originX >= pad && originX <= pad + plotW && (
          <line x1={originX} y1={pad} x2={originX} y2={pad + plotH} stroke="#64748b" strokeWidth={1.3} />
        )}

        <g clipPath={`url(#${clipId})`}>
          {/* 椭圆 / 圆 */}
          {(spec.ellipses ?? []).map((el, idx) => (
            <ellipse
              key={`el-${idx}`}
              cx={toPxX(el.cx)}
              cy={toPxY(el.cy)}
              rx={Math.abs(el.rx) * pxPerUnitX}
              ry={Math.abs(el.ry) * pxPerUnitY}
              fill="none"
              stroke={el.color || '#2563eb'}
              strokeWidth={2}
              strokeDasharray={el.dashed ? '5,4' : undefined}
            />
          ))}

          {/* 直线段 */}
          {(spec.lines ?? []).map((ln, idx) => (
            <line
              key={`ln-${idx}`}
              x1={toPxX(ln.x1)}
              y1={toPxY(ln.y1)}
              x2={toPxX(ln.x2)}
              y2={toPxY(ln.y2)}
              stroke={ln.color || '#0ea5e9'}
              strokeWidth={1.8}
              strokeDasharray={ln.dashed ? '5,4' : undefined}
            />
          ))}

          {/* 函数曲线 */}
          {curvePaths.map((c, idx) => (
            <path key={`cv-${idx}`} d={c.d} fill="none" stroke={c.color} strokeWidth={2.2} strokeLinecap="round" />
          ))}

          {/* 特征点 */}
          {(spec.points ?? []).map((pt, idx) => {
            const cx = toPxX(pt.x);
            const cy = toPxY(pt.y);
            return (
              <g key={`pt-${idx}`}>
                <circle cx={cx} cy={cy} r={4} fill={pt.color || '#16a34a'} stroke="#ffffff" strokeWidth={1.5} />
                {pt.label && (
                  <text
                    x={cx + 6}
                    y={cy - 6}
                    fontSize={10.5}
                    fontWeight="600"
                    fill={pt.color || '#16a34a'}
                  >
                    {pt.label}
                  </text>
                )}
              </g>
            );
          })}
        </g>
      </svg>

      {/* 图例 */}
      {(spec.curves?.some((c) => c.label) || spec.ellipses?.some((e) => e.label) || spec.lines?.some((l) => l.label)) && (
        <div className="flex flex-wrap gap-3 mt-2 text-xs text-onSurfaceVariant">
          {spec.curves?.filter((c) => c.label).map((c, i) => (
            <span key={`lc-${i}`} className="inline-flex items-center gap-1.5">
              <span className="w-3 h-1 rounded-full" style={{ backgroundColor: c.color || '#2563eb' }} />
              {c.label}
            </span>
          ))}
          {spec.ellipses?.filter((e) => e.label).map((e, i) => (
            <span key={`le-${i}`} className="inline-flex items-center gap-1.5">
              <span className="w-3 h-1 rounded-full" style={{ backgroundColor: e.color || '#2563eb' }} />
              {e.label}
            </span>
          ))}
          {spec.lines?.filter((l) => l.label).map((l, i) => (
            <span key={`ll-${i}`} className="inline-flex items-center gap-1.5">
              <span className="w-3 h-1 rounded-full" style={{ backgroundColor: l.color || '#0ea5e9' }} />
              {l.label}
            </span>
          ))}
        </div>
      )}
    </div>
  );
};

export const MathDiagram2D = React.memo(MathDiagram2DInner);

export interface AxisGridTick {
  value: number;
  major: boolean;
}

export function computeAxisGridStep(pxPerUnit: number, minLabelPx = 22): number {
  const safePx = Math.max(1e-4, pxPerUnit);
  return niceStep(minLabelPx / safePx);
}

/**
 * 基于实际像素密度计算坐标轴主/次网格线与刻度：
 * - 常规区间（如 [-7, 7]）直接给出 step=1，完整显示 x=奇数 与偶数全部网格线及刻度；
 * - 缩放到极远区间主步长升为 2 时，自动补齐半步长次网格线（仍保留 x=奇数 网格线）避免视觉断层。
 */
export function computeAxisGridTicks(
  min: number,
  max: number,
  pxPerUnit: number,
  forcedMajorStep?: number,
  minLabelPx = 22,
): AxisGridTick[] {
  if (!Number.isFinite(min) || !Number.isFinite(max) || max <= min) return [];
  const majorStep = forcedMajorStep ?? computeAxisGridStep(pxPerUnit, minLabelPx);
  const pow10 = Math.pow(10, Math.floor(Math.log10(Math.max(majorStep, 1e-6))));
  const mantissa = Math.round(majorStep / pow10);
  const hasMinor = mantissa === 2 && (majorStep / 2) * pxPerUnit >= 10;
  const step = hasMinor ? majorStep / 2 : majorStep;

  const startIdx = Math.ceil(min / step - 1e-9);
  const endIdx = Math.floor(max / step + 1e-9);
  const ticks: AxisGridTick[] = [];
  if (endIdx - startIdx > 240) {
    const mStart = Math.ceil(min / majorStep - 1e-9);
    const mEnd = Math.floor(max / majorStep + 1e-9);
    for (let i = mStart; i <= mEnd; i++) {
      const raw = i * majorStep;
      ticks.push({ value: Math.abs(raw) < 1e-9 ? 0 : Number(raw.toFixed(4)), major: true });
    }
    return ticks;
  }

  for (let i = startIdx; i <= endIdx; i++) {
    const raw = i * step;
    const val = Math.abs(raw) < 1e-9 ? 0 : Number(raw.toFixed(4));
    const isMajor = !hasMinor || i % 2 === 0;
    ticks.push({ value: val, major: isMajor });
  }
  return ticks;
}

function niceStep(raw: number): number {
  const pow10 = Math.pow(10, Math.floor(Math.log10(Math.max(raw, 1e-6))));
  const f = raw / pow10;
  if (f <= 1.25) return pow10;
  if (f <= 2.5) return 2 * pow10;
  if (f <= 5) return 5 * pow10;
  return 10 * pow10;
}
