/** @type {import('tailwindcss').Config} */
// 舞台画布的 Tailwind 配置：只给 src/stage 用，类名与颜色的对应和原型一致。
export default {
  content: ['./src/stage/**/*.{ts,tsx,jsx,js}'],
  darkMode: 'class',
  corePlugins: { preflight: false },
  theme: {
    extend: {
      colors: {
        paper: 'var(--stage-c-canvas)',
        surface: 'var(--stage-c-surface)',
        soft: 'var(--stage-c-soft)',
        hover: 'var(--stage-c-hover)',
        ink: 'var(--stage-c-ink)',
        'ink-2': 'var(--stage-c-ink-2)',
        'ink-3': 'var(--stage-c-ink-3)',
        line: 'var(--stage-c-line)',
        accent: 'var(--stage-c-accent)',
        'accent-soft': 'var(--stage-c-accent-soft)',
        rail: 'var(--stage-dsh-rail)',
        dsh: 'var(--stage-dsh-blue)',
      },
      fontFamily: {
        sans: 'var(--stage-sans)',
        serif: 'var(--stage-serif)',
        mono: 'var(--stage-mono)',
      },
      borderRadius: { instrument: '14px' },
    },
  },
  plugins: [],
}
