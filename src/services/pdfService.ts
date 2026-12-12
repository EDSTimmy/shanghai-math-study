import * as pdfjsLib from 'pdfjs-dist';
// 使用 Vite ?url 打包本地 worker，彻底避免 Android WebView / 离线环境拉取 CDN 失败
import pdfWorkerUrl from 'pdfjs-dist/build/pdf.worker.min.mjs?url';

pdfjsLib.GlobalWorkerOptions.workerSrc = pdfWorkerUrl;

export interface RenderedPagePreview {
  pageNumber: number;
  width: number;
  height: number;
  dataUrl: string;
}

export async function loadPdfMetaAndPreviews(
  fileBytes: Uint8Array,
  maxPreviewPages = 8,
  scale = 1.6,
): Promise<{ pageCount: number; pages: RenderedPagePreview[] }> {
  const loadingTask = pdfjsLib.getDocument({ data: fileBytes });
  const pdf = await loadingTask.promise;
  const pageCount = pdf.numPages;
  const pages: RenderedPagePreview[] = [];

  const limit = Math.min(pageCount, maxPreviewPages);
  for (let p = 1; p <= limit; p++) {
    const page = await pdf.getPage(p);
    const viewport = page.getViewport({ scale });
    const canvas = document.createElement('canvas');
    canvas.width = Math.floor(viewport.width);
    canvas.height = Math.floor(viewport.height);
    const ctx = canvas.getContext('2d');
    if (ctx) {
      await page.render({ canvasContext: ctx, viewport }).promise;
      pages.push({
        pageNumber: p,
        width: canvas.width,
        height: canvas.height,
        dataUrl: canvas.toDataURL('image/jpeg', 0.85),
      });
    }
    // 立即释放离屏画布显存，确保移动端流畅不 OOM
    canvas.width = 0;
    canvas.height = 0;
    page.cleanup();
  }

  await pdf.destroy();
  return { pageCount, pages };
}

/**
 * 按归一化框 [ymin, xmin, ymax, xmax] (0..1000) 从页图上精确裁切插图。
 */
export async function cropFigureFromPageDataUrl(
  pageDataUrl: string,
  bboxNorm: [number, number, number, number],
): Promise<string> {
  return new Promise((resolve) => {
    const img = new Image();
    img.onload = () => {
      const [ymin, xmin, ymax, xmax] = bboxNorm;
      const sx = Math.max(0, Math.floor((xmin / 1000) * img.width));
      const sy = Math.max(0, Math.floor((ymin / 1000) * img.height));
      const sw = Math.max(16, Math.min(img.width - sx, Math.ceil(((xmax - xmin) / 1000) * img.width)));
      const sh = Math.max(16, Math.min(img.height - sy, Math.ceil(((ymax - ymin) / 1000) * img.height)));

      const canvas = document.createElement('canvas');
      canvas.width = sw;
      canvas.height = sh;
      const ctx = canvas.getContext('2d');
      if (!ctx) {
        resolve(pageDataUrl);
        return;
      }
      ctx.drawImage(img, sx, sy, sw, sh, 0, 0, sw, sh);
      const out = canvas.toDataURL('image/jpeg', 0.88);
      canvas.width = 0;
      canvas.height = 0;
      resolve(out);
    };
    img.onerror = () => resolve(pageDataUrl);
    img.src = pageDataUrl;
  });
}

/**
 * 把用户拍照上传的大图压缩到长边 <= 1800px 的高清 JPEG，兼顾细小数学符号（如绝对值、负号、上下标）辨识度与传输体积。
 */
export async function compressImageFile(
  file: File,
  maxDim = 1800,
  quality = 0.9,
): Promise<{
  base64: string;
  mimeType: string;
  dataUrl: string;
}> {
  const objectUrl = URL.createObjectURL(file);

  return new Promise((resolve, reject) => {
    const img = new Image();
    img.onload = () => {
      try {
        const ratio = Math.min(1, maxDim / Math.max(img.width, img.height));
        const w = Math.max(1, Math.round(img.width * ratio));
        const h = Math.max(1, Math.round(img.height * ratio));
        const canvas = document.createElement('canvas');
        canvas.width = w;
        canvas.height = h;
        const ctx = canvas.getContext('2d');
        if (!ctx) {
          URL.revokeObjectURL(objectUrl);
          reject(new Error('无法初始化图像压缩画布'));
          return;
        }
        ctx.drawImage(img, 0, 0, w, h);
        const dataUrl = canvas.toDataURL('image/jpeg', quality);
        canvas.width = 0;
        canvas.height = 0;
        URL.revokeObjectURL(objectUrl);
        resolve({
          base64: dataUrl.split(',')[1] || '',
          mimeType: 'image/jpeg',
          dataUrl,
        });
      } catch (err) {
        URL.revokeObjectURL(objectUrl);
        reject(err);
      }
    };
    img.onerror = () => {
      URL.revokeObjectURL(objectUrl);
      reject(new Error('无法解码所选图片，请重新拍照或换一张图片'));
    };
    img.src = objectUrl;
  });
}

export function uint8ArrayToBase64(bytes: Uint8Array): string {
  let binary = '';
  const chunkSize = 0x8000;
  for (let i = 0; i < bytes.length; i += chunkSize) {
    binary += String.fromCharCode(...bytes.subarray(i, i + chunkSize));
  }
  return btoa(binary);
}
