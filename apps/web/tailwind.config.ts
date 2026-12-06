import type { Config } from 'tailwindcss';

export default {
  content: ['./index.html', './src/**/*.{ts,tsx}'],
  theme: {
    extend: {
      colors: {
        paper: {
          DEFAULT: '#faf6ec',
          2: '#f2ead9',
          3: '#e7dcc5',
          deep: '#f4efe3'
        },
        ink: {
          950: '#0b1426',
          900: '#12203a',
          800: '#18294a',
          700: '#1d3355',
          500: '#3f5878',
          300: '#7c8fa8',
          100: '#dfe6ef'
        },
        vermilion: {
          DEFAULT: '#df4e28',
          dark: '#b83b1d',
          soft: '#f8e3da'
        },
        jade: {
          DEFAULT: '#2f6f62',
          soft: '#dfece7'
        }
      },
      fontFamily: {
        display: ['"Songti SC"', '"Noto Serif CJK SC"', '"Source Han Serif SC"', 'SimSun', 'serif'],
        sans: ['"PingFang SC"', '"Microsoft YaHei"', '"Noto Sans CJK SC"', 'system-ui', 'sans-serif'],
        mono: ['ui-monospace', 'SFMono-Regular', 'Menlo', 'monospace']
      },
      boxShadow: {
        paper: '0 18px 40px -24px rgba(11, 20, 38, 0.35)',
        lift: '0 24px 60px -28px rgba(11, 20, 38, 0.45)',
        book: '8px 10px 0 -2px rgba(18, 32, 58, 0.12)'
      },
      keyframes: {
        'fade-up': {
          '0%': { opacity: '0', transform: 'translateY(12px)' },
          '100%': { opacity: '1', transform: 'translateY(0)' }
        },
        'fade-in': {
          '0%': { opacity: '0' },
          '100%': { opacity: '1' }
        }
      },
      animation: {
        'fade-up': 'fade-up 0.5s cubic-bezier(0.22, 1, 0.36, 1) both',
        'fade-in': 'fade-in 0.35s ease both'
      }
    }
  },
  plugins: []
} satisfies Config;
