import React, { useEffect, useRef, useState } from 'react';
import { RotateCcw } from 'lucide-react';
import { Diagram3DSpec } from '../db/repository';

interface Geometry3DCanvasProps {
  spec: Diagram3DSpec;
  height?: number;
}

/**
 * 纯 3D 透视投影函数：
 * 数学常用右手坐标系（z 朝上），先绕 z 轴水平旋转 yaw，再俯仰 pitch；
 * depth 越大表示离相机越远，depth 越小表示离相机越近，遵循“近大远小”透视规律。
 */
export function project3DPoint(
  dx: number,
  dy: number,
  dz: number,
  yaw: number,
  pitch: number,
  maxSpan: number,
): { rx: number; depth: number; up: number; persp: number } {
  const cosY = Math.cos(yaw);
  const sinY = Math.sin(yaw);
  const cosP = Math.cos(pitch);
  const sinP = Math.sin(pitch);

  const rx = dx * cosY - dy * sinY;
  const ry = dx * sinY + dy * cosY;

  const depth = ry * cosP - dz * sinP;
  const up = ry * sinP + dz * cosP;
  const persp = 1 / Math.max(0.25, 1 + depth / (maxSpan * 5.2));
  return { rx, depth, up, persp };
}

/**
 * 极速超轻量 2D Canvas 3D 透视投影引擎（零 WebGL 上下文，移动端单帧 <1ms）。
 * 支持单指/鼠标拖拽自由旋转、等轴测/俯视/正视一键切换。
 */
const Geometry3DCanvasInner: React.FC<Geometry3DCanvasProps> = ({ spec, height = 290 }) => {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const [angles, setAngles] = useState({ yaw: 0.65, pitch: 0.42 });
  const dragRef = useRef<{ active: boolean; x: number; y: number }>({ active: false, x: 0, y: 0 });
  const pendingDeltaRef = useRef<{ dx: number; dy: number }>({ dx: 0, dy: 0 });
  const rafIdRef = useRef<number | null>(null);

  useEffect(() => {
    return () => {
      if (rafIdRef.current !== null) cancelAnimationFrame(rafIdRef.current);
    };
  }, []);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    const width = canvas.clientWidth || 380;
    const targetW = Math.round(width * dpr);
    const targetH = Math.round(height * dpr);
    // 仅在物理像素尺寸变化时重置画布大小，避免拖拽旋转每帧销毁重建 GPU 纹理缓冲
    if (canvas.width !== targetW || canvas.height !== targetH) {
      canvas.width = targetW;
      canvas.height = targetH;
    }
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.clearRect(0, 0, width, height);

    const verts = spec.vertices;
    if (!verts.length) return;

    // 居中归一化到原点
    const cx = verts.reduce((s, v) => s + v.x, 0) / verts.length;
    const cy = verts.reduce((s, v) => s + v.y, 0) / verts.length;
    const cz = verts.reduce((s, v) => s + v.z, 0) / verts.length;
    const maxSpan = Math.max(
      1,
      ...verts.map((v) => Math.hypot(v.x - cx, v.y - cy, v.z - cz)),
    );
    const scale = (Math.min(width, height) * 0.34) / maxSpan;

    const projected = new Map<string, { sx: number; sy: number; depth: number }>();
    for (const v of verts) {
      const { rx, depth, up, persp } = project3DPoint(
        v.x - cx,
        v.y - cy,
        v.z - cz,
        angles.yaw,
        angles.pitch,
        maxSpan,
      );
      projected.set(v.name, {
        sx: width / 2 + rx * scale * persp,
        sy: height / 2 - up * scale * persp,
        depth,
      });
    }

    // 1. 半透明截面 / 高亮面（按顶点平均深度由远到近画家算法排序）
    const sortedFaces = (spec.faces ?? [])
      .map((face) => {
        const pts = face.vertices
          .map((name) => projected.get(name))
          .filter(Boolean) as Array<{ sx: number; sy: number; depth: number }>;
        if (pts.length < 3) return null;
        const avgDepth = pts.reduce((sum, p) => sum + p.depth, 0) / pts.length;
        return { face, pts, avgDepth };
      })
      .filter((item): item is NonNullable<typeof item> => item !== null)
      .sort((a, b) => b.avgDepth - a.avgDepth);

    for (const { face, pts } of sortedFaces) {
      ctx.beginPath();
      ctx.moveTo(pts[0].sx, pts[0].sy);
      for (let i = 1; i < pts.length; i++) ctx.lineTo(pts[i].sx, pts[i].sy);
      ctx.closePath();
      ctx.fillStyle = face.color || '#3b82f6';
      ctx.globalAlpha = face.opacity ?? 0.16;
      ctx.fill();
      ctx.globalAlpha = 1;
    }

    const isDark = document.documentElement.classList.contains('dark');
    const defaultStroke = isDark ? '#e2e8f0' : '#1e293b';

    // 2. 棱与辅助线（按中点深度由远到近绘制）
    const sortedEdges = [...spec.edges]
      .map((edge) => {
        const p1 = projected.get(edge.from);
        const p2 = projected.get(edge.to);
        if (!p1 || !p2) return null;
        return { edge, p1, p2, avgDepth: (p1.depth + p2.depth) / 2 };
      })
      .filter((item): item is NonNullable<typeof item> => item !== null)
      .sort((a, b) => b.avgDepth - a.avgDepth);

    for (const { edge, p1, p2 } of sortedEdges) {
      ctx.beginPath();
      ctx.moveTo(p1.sx, p1.sy);
      ctx.lineTo(p2.sx, p2.sy);
      if (edge.style === 'dashed') {
        ctx.setLineDash([5, 4]);
        ctx.lineWidth = 1.4;
        ctx.strokeStyle = edge.color || (isDark ? '#94a3b8' : '#64748b');
      } else if (edge.style === 'highlight') {
        ctx.setLineDash([]);
        ctx.lineWidth = 2.6;
        ctx.strokeStyle = edge.color || '#ef4444';
      } else {
        ctx.setLineDash([]);
        ctx.lineWidth = 1.9;
        ctx.strokeStyle = edge.color || defaultStroke;
      }
      ctx.stroke();
    }
    ctx.setLineDash([]);

    // 3. 顶点与字母标签（按深度由远到近绘制，保证近点标签在前）
    const sortedVerts = [...verts]
      .map((v) => {
        const p = projected.get(v.name);
        return p ? { v, p } : null;
      })
      .filter((item): item is NonNullable<typeof item> => item !== null)
      .sort((a, b) => b.p.depth - a.p.depth);

    ctx.font = '600 12px system-ui, sans-serif';
    for (const { v, p } of sortedVerts) {
      ctx.beginPath();
      ctx.arc(p.sx, p.sy, 3.6, 0, Math.PI * 2);
      ctx.fillStyle = '#3b82f6';
      ctx.fill();
      ctx.strokeStyle = '#ffffff';
      ctx.lineWidth = 1.2;
      ctx.stroke();

      ctx.fillStyle = isDark ? '#f8fafc' : '#0f172a';
      ctx.fillText(v.name, p.sx + 6, p.sy - 6);
    }
  }, [spec, angles, height]);

  const handlePointerDown = (e: React.PointerEvent<HTMLCanvasElement>) => {
    dragRef.current = { active: true, x: e.clientX, y: e.clientY };
    (e.target as HTMLElement).setPointerCapture(e.pointerId);
  };

  const handlePointerMove = (e: React.PointerEvent<HTMLCanvasElement>) => {
    if (!dragRef.current.active) return;
    pendingDeltaRef.current.dx += e.clientX - dragRef.current.x;
    pendingDeltaRef.current.dy += e.clientY - dragRef.current.y;
    dragRef.current.x = e.clientX;
    dragRef.current.y = e.clientY;
    if (rafIdRef.current === null) {
      rafIdRef.current = requestAnimationFrame(() => {
        rafIdRef.current = null;
        const { dx, dy } = pendingDeltaRef.current;
        pendingDeltaRef.current.dx = 0;
        pendingDeltaRef.current.dy = 0;
        if (dx === 0 && dy === 0) return;
        setAngles((prev) => ({
          yaw: prev.yaw + dx * 0.012,
          pitch: Math.max(-1.35, Math.min(1.35, prev.pitch + dy * 0.012)),
        }));
      });
    }
  };

  const handlePointerUp = () => {
    dragRef.current.active = false;
  };

  return (
    <div className="rounded-2xl bg-surfaceContainerLowest p-3 border border-outlineVariant/40">
      <div className="flex flex-wrap items-center justify-between gap-2 mb-2">
        <span className="text-xs font-medium text-onSurfaceVariant">
          交互式 3D 立体几何（手指/鼠标拖拽旋转）
        </span>
        <div className="flex items-center gap-1 text-xs">
          <button
            type="button"
            onClick={() => setAngles({ yaw: 0.65, pitch: 0.42 })}
            className="px-2 py-1 rounded-xl bg-surfaceContainer hover:bg-surfaceContainerHigh text-onSurface inline-flex items-center gap-1"
          >
            <RotateCcw className="w-3 h-3" /> 等轴
          </button>
          <button
            type="button"
            onClick={() => setAngles({ yaw: 0, pitch: 0.05 })}
            className="px-2 py-1 rounded-xl bg-surfaceContainer hover:bg-surfaceContainerHigh text-onSurface"
          >
            正视
          </button>
          <button
            type="button"
            onClick={() => setAngles({ yaw: 0, pitch: 1.32 })}
            className="px-2 py-1 rounded-xl bg-surfaceContainer hover:bg-surfaceContainerHigh text-onSurface"
          >
            俯视
          </button>
        </div>
      </div>

      <canvas
        ref={canvasRef}
        style={{ height: `${height}px`, touchAction: 'none' }}
        className="w-full rounded-xl bg-surfaceContainerLow cursor-grab active:cursor-grabbing"
        onPointerDown={handlePointerDown}
        onPointerMove={handlePointerMove}
        onPointerUp={handlePointerUp}
        onPointerCancel={handlePointerUp}
      />
    </div>
  );
};

export const Geometry3DCanvas = React.memo(Geometry3DCanvasInner);
