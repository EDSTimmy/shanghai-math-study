/** @type {import('tailwindcss').Config} */
export default {
  content: ['./index.html', './src/**/*.{js,ts,jsx,tsx}'],
  darkMode: 'class',
  theme: {
    extend: {
      colors: {
        primary: 'rgb(var(--md-primary) / <alpha-value>)',
        onPrimary: 'rgb(var(--md-on-primary) / <alpha-value>)',
        primaryContainer: 'rgb(var(--md-primary-container) / <alpha-value>)',
        onPrimaryContainer: 'rgb(var(--md-on-primary-container) / <alpha-value>)',
        secondary: 'rgb(var(--md-secondary) / <alpha-value>)',
        secondaryContainer: 'rgb(var(--md-secondary-container) / <alpha-value>)',
        onSecondaryContainer: 'rgb(var(--md-on-secondary-container) / <alpha-value>)',
        tertiary: 'rgb(var(--md-tertiary) / <alpha-value>)',
        tertiaryContainer: 'rgb(var(--md-tertiary-container) / <alpha-value>)',
        surface: 'rgb(var(--md-surface) / <alpha-value>)',
        surfaceDim: 'rgb(var(--md-surface-dim) / <alpha-value>)',
        surfaceContainerLowest: 'rgb(var(--md-surface-container-lowest) / <alpha-value>)',
        surfaceContainerLow: 'rgb(var(--md-surface-container-low) / <alpha-value>)',
        surfaceContainer: 'rgb(var(--md-surface-container) / <alpha-value>)',
        surfaceContainerHigh: 'rgb(var(--md-surface-container-high) / <alpha-value>)',
        surfaceContainerHighest: 'rgb(var(--md-surface-container-highest) / <alpha-value>)',
        onSurface: 'rgb(var(--md-on-surface) / <alpha-value>)',
        onSurfaceVariant: 'rgb(var(--md-on-surface-variant) / <alpha-value>)',
        outline: 'rgb(var(--md-outline) / <alpha-value>)',
        outlineVariant: 'rgb(var(--md-outline-variant) / <alpha-value>)',
        error: 'rgb(var(--md-error) / <alpha-value>)',
        errorContainer: 'rgb(var(--md-error-container) / <alpha-value>)',
        onErrorContainer: 'rgb(var(--md-on-error-container) / <alpha-value>)',
      },
      borderRadius: {
        '2xl': '1rem',
        '3xl': '1.5rem',
        '4xl': '1.75rem',
      },
      transitionDuration: {
        220: '220ms',
        240: '240ms',
        250: '250ms',
        260: '260ms',
        280: '280ms',
        320: '320ms',
      },
      keyframes: {
        fadeInUp: {
          '0%': { opacity: '0', transform: 'translate3d(0, 6px, 0) scale(0.988)' },
          '100%': { opacity: '1', transform: 'translate3d(0, 0, 0) scale(1)' },
        },
        msgSlideIn: {
          '0%': { opacity: '0', transform: 'translate3d(0, 10px, 0) scale(0.985)' },
          '100%': { opacity: '1', transform: 'translate3d(0, 0, 0) scale(1)' },
        },
        popIn: {
          '0%': { opacity: '0', transform: 'scale(0.94)' },
          '100%': { opacity: '1', transform: 'scale(1)' },
        },
      },
      animation: {
        'fade-in': 'fadeInUp 220ms cubic-bezier(0.22, 1, 0.36, 1) both',
        'msg-in': 'msgSlideIn 240ms cubic-bezier(0.22, 1, 0.36, 1) both',
        'pop-in': 'popIn 200ms cubic-bezier(0.22, 1, 0.36, 1) both',
      },
    },
  },
  plugins: [],
};
