type BackHandlerEntry = {
  id: number;
  priority: number;
  handler: () => boolean;
};

declare global {
  interface Window {
    __MATHSTUDY_HANDLE_BACK__?: () => boolean;
  }
}

let nextHandlerId = 1;
const backRegistry: BackHandlerEntry[] = [];

/**
 * 注册全局返回键/全面屏边缘滑动拦截器（数值越大优先级越高）。
 * 返回 true 表示当前层已处理（例如收起弹窗或返回上一级），阻止系统继续退出应用。
 */
export function registerBackHandler(priority: number, handler: () => boolean): () => void {
  const id = nextHandlerId++;
  backRegistry.push({ id, priority, handler });
  return () => {
    const idx = backRegistry.findIndex((item) => item.id === id);
    if (idx !== -1) backRegistry.splice(idx, 1);
  };
}

/**
 * 按优先级降序逐个询问注册的返回拦截器；任一返回 true 即消费本次返回手势。
 */
export function dispatchAppBack(): boolean {
  const ordered = [...backRegistry].sort((a, b) =>
    b.priority !== a.priority ? b.priority - a.priority : b.id - a.id,
  );
  for (const entry of ordered) {
    try {
      if (entry.handler()) return true;
    } catch {
      // ignore handler error and continue fallback
    }
  }
  return false;
}

if (typeof window !== 'undefined') {
  window.__MATHSTUDY_HANDLE_BACK__ = dispatchAppBack;
}
