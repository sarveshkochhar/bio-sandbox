/** @type {import('tailwindcss').Config} */
export default {
  content: ['./index.html', './src/**/*.{ts,tsx}'],
  theme: {
    extend: {
      // White + orange, driven by CSS variables so dark mode is a single
      // attribute flip on <html>. Semantic names are unchanged, so every
      // existing class keeps working in both themes.
      colors: {
        bg: {
          DEFAULT: 'rgb(var(--c-bg) / <alpha-value>)',
          panel:   'rgb(var(--c-bg-panel) / <alpha-value>)',
          raised:  'rgb(var(--c-bg-raised) / <alpha-value>)',
          input:   'rgb(var(--c-bg-input) / <alpha-value>)',
        },
        line: {
          DEFAULT: 'rgb(var(--c-line) / <alpha-value>)',
          soft:    'rgb(var(--c-line-soft) / <alpha-value>)',
        },
        ink: {
          DEFAULT: 'rgb(var(--c-ink) / <alpha-value>)',
          dim:     'rgb(var(--c-ink-dim) / <alpha-value>)',
          faint:   'rgb(var(--c-ink-faint) / <alpha-value>)',
        },
        accent: {
          DEFAULT: 'rgb(var(--c-accent) / <alpha-value>)',
          warm:    'rgb(var(--c-accent-warm) / <alpha-value>)',
          bad:     'rgb(var(--c-accent-bad) / <alpha-value>)',
          good:    'rgb(var(--c-accent-good) / <alpha-value>)',
          vio:     'rgb(var(--c-accent-vio) / <alpha-value>)',
        },
      },
      fontFamily: {
        mono: ['ui-monospace', 'SFMono-Regular', 'JetBrains Mono', 'Menlo', 'Consolas', 'monospace'],
        sans: ['Inter', 'system-ui', 'Segoe UI', 'sans-serif'],
      },
      fontSize: { '2xs': ['10px', '14px'], '3xs': ['9px', '12px'] },
    },
  },
  plugins: [],
};
