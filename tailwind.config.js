import plugin from 'tailwindcss/plugin';

// 색은 모두 src/styles/tokens.css 의 토큰에서 온다. bg-paper/90 같은 투명도 표기도 쓸 수 있게 color-mix로 감싼다.
const token = (name) => `color-mix(in srgb, var(--color-${name}) calc(<alpha-value> * 100%), transparent)`;

/** @type {import('tailwindcss').Config} */
export default {
  content: ['./index.html', './src/**/*.{js,ts,jsx,tsx}'],
  theme: {
    extend: {
      fontFamily: {
        sans: ['var(--font-sans)'],
      },
      colors: {
        // 바탕, 보조 표면, 누르거나 고른 면
        paper: {
          DEFAULT: token('paper'),
          raised: token('paper'),
          sunken: token('paper-2'),
          deep: token('paper-3'),
        },
        // 글자
        ink: {
          DEFAULT: token('ink'),
          hover: token('ink-hover'),
          soft: token('ink-2'),
          muted: token('muted'),
          faint: token('muted'),
        },
        line: {
          DEFAULT: token('rule'),
          strong: token('rule-strong'),
          soft: token('rule-2'),
        },
        // 오류와 지우기에만 쓰는 빨강
        seal: {
          DEFAULT: token('error'),
          dark: token('error-ink'),
          soft: token('error-soft'),
        },
        heart: token('heart'),
        completed: {
          DEFAULT: token('ink'),
          light: token('paper-3'),
          border: token('rule-strong'),
          dark: token('ink'),
        },
        star: token('ink'),
      },
      boxShadow: {
        pop: 'var(--shadow-pop)',
      },
      borderRadius: {
        control: 'var(--radius-control)',
        card: 'var(--radius-card)',
        cover: 'var(--radius-cover)',
      },
    },
  },
  plugins: [
    // 손가락으로 누르는 기기: 버튼·별점처럼 작은 조작부의 누르는 면적을 넓힐 때 쓴다 (coarse:h-11)
    plugin(({ addVariant }) => {
      addVariant('coarse', '@media (pointer: coarse)');
    }),
  ],
};
