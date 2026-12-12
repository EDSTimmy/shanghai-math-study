/**
 * 识别当前是否运行在 Android 手机/平板客户端中（仅用于移动端精简布局与交互）。
 */
export function isAndroidApp(): boolean {
  if (typeof navigator === 'undefined') return false;
  return /Android/i.test(navigator.userAgent);
}
