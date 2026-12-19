import {
  Blend,
  Hct,
  MaterialDynamicColors,
  SchemeExpressive,
  SchemeTonalSpot,
  SchemeVibrant,
  argbFromHex,
  blueFromArgb,
  greenFromArgb,
  hexFromArgb,
  redFromArgb,
} from '@material/material-color-utilities';
import { isAndroidApp } from '../utils/platform';

export type ThemeSeedId =
  | 'cobalt'
  | 'sky'
  | 'indigo'
  | 'teal'
  | 'emerald'
  | 'violet'
  | 'amber'
  | 'rose';
export type ThemeMode = 'system' | 'light' | 'dark' | 'amoled';
export type ThemeStyleVariant = 'tonal_spot' | 'expressive' | 'vibrant';
export type TabAnimationMode = 'slide' | 'fade';

export interface ThemePreference {
  seedId: ThemeSeedId;
  mode: ThemeMode;
  /** M3 手机端动态取色风格（桌面端忽略） */
  style?: ThemeStyleVariant;
  floatingNav?: boolean;       // 默认 true：FlClash 最新版 NavigationDock 悬浮液态胶囊底栏
  tabAnimation?: TabAnimationMode; // 默认 'slide'：滑动切换 / 淡入淡出
}

export interface ThemeSeedMeta {
  id: ThemeSeedId;
  name: string;
  previewHex: string;
  lightPrimary: string;
  lightOnPrimary: string;
  lightPrimaryContainer: string;
  lightOnPrimaryContainer: string;
  darkPrimary: string;
  darkOnPrimary: string;
  darkPrimaryContainer: string;
  darkOnPrimaryContainer: string;
}

export interface M3ThemeSeedMeta {
  id: ThemeSeedId;
  name: string;
  previewHex: string;
}

export interface ThemeStyleOption {
  value: ThemeStyleVariant;
  label: string;
}

export interface SemanticTokenSet {
  bg: string;
  fg: string;
  border: string;
}

export type SemanticColorName = 'sage' | 'amber' | 'rose' | 'violet' | 'sky';

export interface M3ColorTokens {
  primary: string;
  onPrimary: string;
  primaryContainer: string;
  onPrimaryContainer: string;
  secondary: string;
  onSecondary: string;
  secondaryContainer: string;
  onSecondaryContainer: string;
  tertiary: string;
  onTertiary: string;
  tertiaryContainer: string;
  onTertiaryContainer: string;
  surface: string;
  surfaceDim: string;
  surfaceBright: string;
  surfaceContainerLowest: string;
  surfaceContainerLow: string;
  surfaceContainer: string;
  surfaceContainerHigh: string;
  surfaceContainerHighest: string;
  onSurface: string;
  onSurfaceVariant: string;
  outline: string;
  outlineVariant: string;
  error: string;
  onError: string;
  errorContainer: string;
  onErrorContainer: string;
  inverseSurface: string;
  inverseOnSurface: string;
  inversePrimary: string;
  surfaceHex: string;
  semantic: Record<SemanticColorName, SemanticTokenSet>;
}

/** 桌面端原有 6 色预设（保持不变以零回归保留桌面端渲染） */
export const THEME_SEEDS: ThemeSeedMeta[] = [
  {
    id: 'sky',
    name: '天青晴空',
    previewHex: '#29B6F6',
    lightPrimary: '2 132 199',
    lightOnPrimary: '255 255 255',
    lightPrimaryContainer: '224 242 254',
    lightOnPrimaryContainer: '7 48 75',
    darkPrimary: '56 189 248',
    darkOnPrimary: '6 31 46',
    darkPrimaryContainer: '24 54 74',
    darkOnPrimaryContainer: '224 242 254',
  },
  {
    id: 'indigo',
    name: '松石蓝靛',
    previewHex: '#6366F1',
    lightPrimary: '67 85 185',
    lightOnPrimary: '255 255 255',
    lightPrimaryContainer: '222 225 255',
    lightOnPrimaryContainer: '0 16 92',
    darkPrimary: '147 167 255',
    darkOnPrimary: '13 32 138',
    darkPrimaryContainer: '33 48 110',
    darkOnPrimaryContainer: '222 225 255',
  },
  {
    id: 'emerald',
    name: '翡翠青绿',
    previewHex: '#10B981',
    lightPrimary: '0 108 76',
    lightOnPrimary: '255 255 255',
    lightPrimaryContainer: '137 248 199',
    lightOnPrimaryContainer: '0 33 20',
    darkPrimary: '74 222 128',
    darkOnPrimary: '0 45 28',
    darkPrimaryContainer: '18 68 48',
    darkOnPrimaryContainer: '187 247 208',
  },
  {
    id: 'violet',
    name: '暮光星紫',
    previewHex: '#A78BFA',
    lightPrimary: '103 80 164',
    lightOnPrimary: '255 255 255',
    lightPrimaryContainer: '234 221 255',
    lightOnPrimaryContainer: '33 0 93',
    darkPrimary: '196 181 253',
    darkOnPrimary: '45 21 96',
    darkPrimaryContainer: '63 45 108',
    darkOnPrimaryContainer: '237 233 254',
  },
  {
    id: 'amber',
    name: '暖阳琥珀',
    previewHex: '#F59E0B',
    lightPrimary: '142 78 0',
    lightOnPrimary: '255 255 255',
    lightPrimaryContainer: '255 220 190',
    lightOnPrimaryContainer: '46 21 0',
    darkPrimary: '251 191 36',
    darkOnPrimary: '60 32 0',
    darkPrimaryContainer: '82 52 16',
    darkOnPrimaryContainer: '254 243 199',
  },
  {
    id: 'rose',
    name: '樱绯玫瑰',
    previewHex: '#FB7185',
    lightPrimary: '156 64 87',
    lightOnPrimary: '255 255 255',
    lightPrimaryContainer: '255 217 224',
    lightOnPrimaryContainer: '63 0 21',
    darkPrimary: '253 164 175',
    darkOnPrimary: '76 12 31',
    darkPrimaryContainer: '94 31 49',
    darkOnPrimaryContainer: '255 228 230',
  },
];

/** M3 Expressive 手机端 7 色动态种子预设 */
export const M3_THEME_SEEDS: M3ThemeSeedMeta[] = [
  { id: 'cobalt', name: '电光钴蓝', previewHex: '#3B82F6' },
  { id: 'indigo', name: '暮靛蓝', previewHex: '#4F46E5' },
  { id: 'teal', name: '青黛绿', previewHex: '#0D9488' },
  { id: 'emerald', name: '翠林绿', previewHex: '#10B981' },
  { id: 'violet', name: '紫晶韵', previewHex: '#7C3AED' },
  { id: 'amber', name: '琥珀暖', previewHex: '#D97706' },
  { id: 'rose', name: '绯樱红', previewHex: '#E11D48' },
];

export const THEME_STYLE_OPTIONS: ThemeStyleOption[] = [
  { value: 'tonal_spot', label: '均衡' },
  { value: 'expressive', label: '灵动' },
  { value: 'vibrant', label: '鲜明' },
];

const VALID_M3_SEED_IDS = new Set<ThemeSeedId>(M3_THEME_SEEDS.map((s) => s.id));
const VALID_STYLE_VARIANTS = new Set<ThemeStyleVariant>(['tonal_spot', 'expressive', 'vibrant']);

const SEMANTIC_BASE_HEX: Record<SemanticColorName, string> = {
  sage: '#2E7D32',
  amber: '#D97706',
  rose: '#DC2626',
  violet: '#7C3AED',
  sky: '#0284C7',
};

const M3_ROLE_CSS_VAR_MAP: ReadonlyArray<[Exclude<keyof M3ColorTokens, 'surfaceHex' | 'semantic'>, string]> = [
  ['primary', '--md-primary'],
  ['onPrimary', '--md-on-primary'],
  ['primaryContainer', '--md-primary-container'],
  ['onPrimaryContainer', '--md-on-primary-container'],
  ['secondary', '--md-secondary'],
  ['onSecondary', '--md-on-secondary'],
  ['secondaryContainer', '--md-secondary-container'],
  ['onSecondaryContainer', '--md-on-secondary-container'],
  ['tertiary', '--md-tertiary'],
  ['onTertiary', '--md-on-tertiary'],
  ['tertiaryContainer', '--md-tertiary-container'],
  ['onTertiaryContainer', '--md-on-tertiary-container'],
  ['surface', '--md-surface'],
  ['surfaceDim', '--md-surface-dim'],
  ['surfaceBright', '--md-surface-bright'],
  ['surfaceContainerLowest', '--md-surface-container-lowest'],
  ['surfaceContainerLow', '--md-surface-container-low'],
  ['surfaceContainer', '--md-surface-container'],
  ['surfaceContainerHigh', '--md-surface-container-high'],
  ['surfaceContainerHighest', '--md-surface-container-highest'],
  ['onSurface', '--md-on-surface'],
  ['onSurfaceVariant', '--md-on-surface-variant'],
  ['outline', '--md-outline'],
  ['outlineVariant', '--md-outline-variant'],
  ['error', '--md-error'],
  ['onError', '--md-on-error'],
  ['errorContainer', '--md-error-container'],
  ['onErrorContainer', '--md-on-error-container'],
  ['inverseSurface', '--md-inverse-surface'],
  ['inverseOnSurface', '--md-inverse-on-surface'],
  ['inversePrimary', '--md-inverse-primary'],
];

/** 仅 M3 手机端写入的附加 CSS 变量（切回桌面端时清理避免残留） */
const M3_ONLY_CSS_VARS: readonly string[] = [
  '--md-on-secondary',
  '--md-on-tertiary',
  '--md-on-tertiary-container',
  '--md-surface-bright',
  '--md-on-error',
  '--md-inverse-surface',
  '--md-inverse-on-surface',
  '--md-inverse-primary',
  '--sem-sage-bg',
  '--sem-sage-fg',
  '--sem-sage-border',
  '--sem-amber-bg',
  '--sem-amber-fg',
  '--sem-amber-border',
  '--sem-rose-bg',
  '--sem-rose-fg',
  '--sem-rose-border',
  '--sem-violet-bg',
  '--sem-violet-fg',
  '--sem-violet-border',
  '--sem-sky-bg',
  '--sem-sky-fg',
  '--sem-sky-border',
];

const dynamicColors = new MaterialDynamicColors();

function rgbFromArgb(argb: number): string {
  return `${redFromArgb(argb)} ${greenFromArgb(argb)} ${blueFromArgb(argb)}`;
}

function buildSemanticTokenSet(baseHex: string, seedArgb: number, isDark: boolean): SemanticTokenSet {
  const harmonized = Hct.fromInt(Blend.harmonize(argbFromHex(baseHex), seedArgb));
  const hue = harmonized.hue;
  if (isDark) {
    return {
      bg: rgbFromArgb(Hct.from(hue, Math.min(harmonized.chroma, 36), 26).toInt()),
      fg: rgbFromArgb(Hct.from(hue, Math.min(harmonized.chroma, 48), 85).toInt()),
      border: rgbFromArgb(Hct.from(hue, Math.min(harmonized.chroma, 40), 42).toInt()),
    };
  }
  return {
    bg: rgbFromArgb(Hct.from(hue, Math.min(harmonized.chroma, 32), 90).toInt()),
    fg: rgbFromArgb(Hct.from(hue, Math.min(harmonized.chroma, 52), 28).toInt()),
    border: rgbFromArgb(Hct.from(hue, Math.min(harmonized.chroma, 40), 72).toInt()),
  };
}

/**
 * 手机端主题偏好无损迁移：
 * - 桌面端遗留 'sky' 或非法种子色 -> 'cobalt'
 * - 桌面端 'amoled' 或非法模式 -> 'dark'
 * - 非法动态风格 -> 'tonal_spot'
 * - 页面切换动画仅保留 'fade' | 'slide'（默认 'slide'）
 */
export function normalizeMobileThemePreference(
  pref?: Omit<Partial<ThemePreference>, 'seedId' | 'mode' | 'style'> & {
    seedId?: string;
    mode?: string;
    style?: string;
  },
): ThemePreference {
  const rawSeed = pref?.seedId === 'sky' ? 'cobalt' : pref?.seedId;
  const seedId: ThemeSeedId =
    rawSeed && VALID_M3_SEED_IDS.has(rawSeed as ThemeSeedId) ? (rawSeed as ThemeSeedId) : 'cobalt';

  const rawMode = pref?.mode === 'amoled' ? 'dark' : pref?.mode;
  const mode: ThemeMode =
    rawMode === 'system' || rawMode === 'light' || rawMode === 'dark' ? rawMode : 'dark';

  const style: ThemeStyleVariant =
    pref?.style && VALID_STYLE_VARIANTS.has(pref.style as ThemeStyleVariant)
      ? (pref.style as ThemeStyleVariant)
      : 'tonal_spot';

  const tabAnimation: TabAnimationMode = pref?.tabAnimation === 'fade' ? 'fade' : 'slide';

  return {
    seedId,
    mode,
    style,
    tabAnimation,
  };
}

/** 使用 Google HCT 动态色彩引擎生成 M3 Expressive 语义色与 5 组调和徽章令牌 */
export function generateM3ColorTokens(
  seedHex: string,
  isDark: boolean,
  style: ThemeStyleVariant = 'tonal_spot',
): M3ColorTokens {
  const seedArgb = argbFromHex(seedHex);
  const sourceHct = Hct.fromInt(seedArgb);
  const contrastLevel = 0.0;

  const scheme =
    style === 'expressive'
      ? new SchemeExpressive(sourceHct, isDark, contrastLevel)
      : style === 'vibrant'
        ? new SchemeVibrant(sourceHct, isDark, contrastLevel)
        : new SchemeTonalSpot(sourceHct, isDark, contrastLevel);

  const surfaceArgb = dynamicColors.surface().getArgb(scheme);
  let surface = rgbFromArgb(surfaceArgb);
  let surfaceHex = hexFromArgb(surfaceArgb);

  // 显式兜底：浅色绝非纯白，深色绝非纯黑
  if (!isDark && surface === '255 255 255') {
    surface = '249 249 255';
    surfaceHex = '#f9f9ff';
  } else if (isDark && surface === '0 0 0') {
    surface = '17 19 24';
    surfaceHex = '#111318';
  }

  return {
    primary: rgbFromArgb(dynamicColors.primary().getArgb(scheme)),
    onPrimary: rgbFromArgb(dynamicColors.onPrimary().getArgb(scheme)),
    primaryContainer: rgbFromArgb(dynamicColors.primaryContainer().getArgb(scheme)),
    onPrimaryContainer: rgbFromArgb(dynamicColors.onPrimaryContainer().getArgb(scheme)),
    secondary: rgbFromArgb(dynamicColors.secondary().getArgb(scheme)),
    onSecondary: rgbFromArgb(dynamicColors.onSecondary().getArgb(scheme)),
    secondaryContainer: rgbFromArgb(dynamicColors.secondaryContainer().getArgb(scheme)),
    onSecondaryContainer: rgbFromArgb(dynamicColors.onSecondaryContainer().getArgb(scheme)),
    tertiary: rgbFromArgb(dynamicColors.tertiary().getArgb(scheme)),
    onTertiary: rgbFromArgb(dynamicColors.onTertiary().getArgb(scheme)),
    tertiaryContainer: rgbFromArgb(dynamicColors.tertiaryContainer().getArgb(scheme)),
    onTertiaryContainer: rgbFromArgb(dynamicColors.onTertiaryContainer().getArgb(scheme)),
    surface,
    surfaceDim: rgbFromArgb(dynamicColors.surfaceDim().getArgb(scheme)),
    surfaceBright: rgbFromArgb(dynamicColors.surfaceBright().getArgb(scheme)),
    surfaceContainerLowest: rgbFromArgb(dynamicColors.surfaceContainerLowest().getArgb(scheme)),
    surfaceContainerLow: rgbFromArgb(dynamicColors.surfaceContainerLow().getArgb(scheme)),
    surfaceContainer: rgbFromArgb(dynamicColors.surfaceContainer().getArgb(scheme)),
    surfaceContainerHigh: rgbFromArgb(dynamicColors.surfaceContainerHigh().getArgb(scheme)),
    surfaceContainerHighest: rgbFromArgb(dynamicColors.surfaceContainerHighest().getArgb(scheme)),
    onSurface: rgbFromArgb(dynamicColors.onSurface().getArgb(scheme)),
    onSurfaceVariant: rgbFromArgb(dynamicColors.onSurfaceVariant().getArgb(scheme)),
    outline: rgbFromArgb(dynamicColors.outline().getArgb(scheme)),
    outlineVariant: rgbFromArgb(dynamicColors.outlineVariant().getArgb(scheme)),
    error: rgbFromArgb(dynamicColors.error().getArgb(scheme)),
    onError: rgbFromArgb(dynamicColors.onError().getArgb(scheme)),
    errorContainer: rgbFromArgb(dynamicColors.errorContainer().getArgb(scheme)),
    onErrorContainer: rgbFromArgb(dynamicColors.onErrorContainer().getArgb(scheme)),
    inverseSurface: rgbFromArgb(dynamicColors.inverseSurface().getArgb(scheme)),
    inverseOnSurface: rgbFromArgb(dynamicColors.inverseOnSurface().getArgb(scheme)),
    inversePrimary: rgbFromArgb(dynamicColors.inversePrimary().getArgb(scheme)),
    surfaceHex,
    semantic: {
      sage: buildSemanticTokenSet(SEMANTIC_BASE_HEX.sage, seedArgb, isDark),
      amber: buildSemanticTokenSet(SEMANTIC_BASE_HEX.amber, seedArgb, isDark),
      rose: buildSemanticTokenSet(SEMANTIC_BASE_HEX.rose, seedArgb, isDark),
      violet: buildSemanticTokenSet(SEMANTIC_BASE_HEX.violet, seedArgb, isDark),
      sky: buildSemanticTokenSet(SEMANTIC_BASE_HEX.sky, seedArgb, isDark),
    },
  };
}

export function applyMaterialYouTheme(
  pref: ThemePreference,
  options?: { useM3Mobile?: boolean },
): void {
  if (typeof document === 'undefined') return;
  const root = document.documentElement;
  const useM3Mobile = options?.useM3Mobile ?? isAndroidApp();

  const prefersDark =
    typeof window !== 'undefined' &&
    typeof window.matchMedia === 'function' &&
    window.matchMedia('(prefers-color-scheme: dark)').matches;

  if (useM3Mobile) {
    root.classList.add('m3-mobile');
    const norm = normalizeMobileThemePreference(pref);
    const seed = M3_THEME_SEEDS.find((s) => s.id === norm.seedId) ?? M3_THEME_SEEDS[0];
    const isDark = norm.mode === 'system' ? prefersDark : norm.mode === 'dark';

    const tokens = generateM3ColorTokens(seed.previewHex, isDark, norm.style);

    for (const [key, cssVar] of M3_ROLE_CSS_VAR_MAP) {
      root.style.setProperty(cssVar, tokens[key]);
    }

    // 过渡兼容旧表面变量，全部映射到 M3 阶梯表面
    root.style.setProperty('--fl-page-bg', tokens.surface);
    root.style.setProperty('--fl-card-bg', tokens.surfaceContainerLow);
    root.style.setProperty('--fl-block-bg', tokens.surfaceContainer);
    root.style.setProperty('--fl-inset-bg', tokens.surfaceContainerHigh);
    root.style.setProperty('--fl-glass-bg', `rgb(${tokens.surfaceContainer} / 0.92)`);
    root.style.setProperty('--fl-glass-border', `rgb(${tokens.outlineVariant} / 0.25)`);
    root.style.setProperty(
      '--fl-shadow-e1',
      isDark ? '0 1px 2px rgba(0, 0, 0, 0.24)' : '0 1px 2px rgba(0, 0, 0, 0.06)',
    );
    root.style.setProperty(
      '--fl-shadow-e2',
      isDark ? '0 4px 12px -2px rgba(0, 0, 0, 0.34)' : '0 4px 12px -2px rgba(0, 0, 0, 0.10)',
    );

    for (const name of Object.keys(tokens.semantic) as SemanticColorName[]) {
      const group = tokens.semantic[name];
      root.style.setProperty(`--sem-${name}-bg`, group.bg);
      root.style.setProperty(`--sem-${name}-fg`, group.fg);
      root.style.setProperty(`--sem-${name}-border`, group.border);
    }

    root.classList.toggle('dark', isDark);
    root.style.colorScheme = isDark ? 'dark' : 'light';

    if (typeof window !== 'undefined') {
      (
        window as unknown as {
          MathStudySystemBars?: { setSystemBars: (isLight: boolean, bgHex: string) => void };
        }
      ).MathStudySystemBars?.setSystemBars(!isDark, tokens.surfaceHex);
    }
    return;
  }

  // 桌面端：严格移除 html.m3-mobile 与 M3 扩展变量，100% 沿用原有 FlClash 配色逻辑
  root.classList.remove('m3-mobile');
  for (const cssVar of M3_ONLY_CSS_VARS) {
    root.style.removeProperty(cssVar);
  }

  const seed = THEME_SEEDS.find((s) => s.id === pref.seedId) ?? THEME_SEEDS[0];
  const effectiveMode = pref.mode === 'system' ? (prefersDark ? 'dark' : 'light') : pref.mode;

  const isDark = effectiveMode === 'dark' || effectiveMode === 'amoled';
  root.classList.toggle('dark', isDark);
  root.style.colorScheme = isDark ? 'dark' : 'light';

  if (!isDark) {
    root.style.setProperty('--md-primary', seed.lightPrimary);
    root.style.setProperty('--md-on-primary', seed.lightOnPrimary);
    root.style.setProperty('--md-primary-container', seed.lightPrimaryContainer);
    root.style.setProperty('--md-on-primary-container', seed.lightOnPrimaryContainer);
    root.style.setProperty('--md-secondary', '82 96 112');
    root.style.setProperty('--md-secondary-container', '224 234 246');
    root.style.setProperty('--md-on-secondary-container', '21 30 41');
    root.style.setProperty('--md-tertiary', '115 84 113');
    root.style.setProperty('--md-tertiary-container', '254 215 249');
    root.style.setProperty('--md-surface', '242 244 248');
    root.style.setProperty('--md-surface-dim', '220 226 235');
    root.style.setProperty('--md-surface-container-lowest', '255 255 255');
    root.style.setProperty('--md-surface-container-low', '255 255 255');
    root.style.setProperty('--md-surface-container', '236 239 245');
    root.style.setProperty('--md-surface-container-high', '228 233 242');
    root.style.setProperty('--md-surface-container-highest', '218 224 236');
    root.style.setProperty('--md-on-surface', '22 27 34');
    root.style.setProperty('--md-on-surface-variant', '90 100 114');
    root.style.setProperty('--md-outline', '130 139 152');
    root.style.setProperty('--md-outline-variant', '212 218 228');
    root.style.setProperty('--md-error', '186 26 26');
    root.style.setProperty('--md-error-container', '255 218 214');
    root.style.setProperty('--md-on-error-container', '65 0 2');
    // FlClash SurfaceLevel 四层表面色与投影
    root.style.setProperty('--fl-page-bg', '242 244 248');
    root.style.setProperty('--fl-card-bg', '255 255 255');
    root.style.setProperty('--fl-block-bg', '236 239 245');
    root.style.setProperty('--fl-inset-bg', '224 230 240');
    root.style.setProperty('--fl-glass-bg', 'rgba(255, 255, 255, 0.96)');
    root.style.setProperty('--fl-glass-border', 'rgba(15, 23, 42, 0.08)');
    root.style.setProperty('--fl-shadow-e1', '0 2px 10px -2px rgba(15, 23, 42, 0.08)');
    root.style.setProperty('--fl-shadow-e2', '0 8px 24px -6px rgba(15, 23, 42, 0.14)');
  } else {
    const isAmoled = effectiveMode === 'amoled';
    root.style.setProperty('--md-primary', seed.darkPrimary);
    root.style.setProperty('--md-on-primary', seed.darkOnPrimary);
    root.style.setProperty('--md-primary-container', seed.darkPrimaryContainer);
    root.style.setProperty('--md-on-primary-container', seed.darkOnPrimaryContainer);
    root.style.setProperty('--md-secondary', '175 186 202');
    root.style.setProperty('--md-secondary-container', '36 43 53');
    root.style.setProperty('--md-on-secondary-container', '222 230 242');
    root.style.setProperty('--md-tertiary', '196 181 253');
    root.style.setProperty('--md-tertiary-container', '52 44 82');
    // 严格对齐 FlClash SurfaceLevel：暗色模式层层提亮，绝不回退 (page < card < block < inset)
    root.style.setProperty('--md-surface', isAmoled ? '0 0 0' : '13 16 20');
    root.style.setProperty('--md-surface-dim', isAmoled ? '0 0 0' : '10 13 17');
    root.style.setProperty('--md-surface-container-lowest', isAmoled ? '8 10 13' : '16 20 26');
    root.style.setProperty('--md-surface-container-low', isAmoled ? '15 18 22' : '23 28 34');
    root.style.setProperty('--md-surface-container', isAmoled ? '24 29 36' : '32 39 48');
    root.style.setProperty('--md-surface-container-high', isAmoled ? '35 42 52' : '42 51 64');
    root.style.setProperty('--md-surface-container-highest', isAmoled ? '45 54 66' : '52 62 76');
    root.style.setProperty('--md-on-surface', '236 240 246');
    root.style.setProperty('--md-on-surface-variant', '148 160 178');
    root.style.setProperty('--md-outline', '92 104 122');
    root.style.setProperty('--md-outline-variant', '46 54 66');
    root.style.setProperty('--md-error', '255 138 128');
    root.style.setProperty('--md-error-container', '92 22 26');
    root.style.setProperty('--md-on-error-container', '255 218 214');
    // FlClash SurfaceLevel 四层表面色与投影
    root.style.setProperty('--fl-page-bg', isAmoled ? '0 0 0' : '13 16 20');
    root.style.setProperty('--fl-card-bg', isAmoled ? '15 18 22' : '23 28 34');
    root.style.setProperty('--fl-block-bg', isAmoled ? '24 29 36' : '32 39 48');
    root.style.setProperty('--fl-inset-bg', isAmoled ? '35 42 52' : '42 51 64');
    root.style.setProperty('--fl-glass-bg', isAmoled ? 'rgba(17, 21, 27, 0.96)' : 'rgba(25, 31, 39, 0.95)');
    root.style.setProperty('--fl-glass-border', 'rgba(255, 255, 255, 0.10)');
    root.style.setProperty('--fl-shadow-e1', '0 2px 10px -2px rgba(0, 0, 0, 0.38)');
    root.style.setProperty('--fl-shadow-e2', '0 8px 24px -6px rgba(0, 0, 0, 0.55)');
  }
}
