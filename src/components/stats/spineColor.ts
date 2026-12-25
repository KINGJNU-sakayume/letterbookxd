import { useEffect, useState } from 'react';
import coverColors from '../../data/coverColors.json';
import { SAMPLE_HEIGHT, SAMPLE_WIDTH, coverColorKey, dominantColor, type Rgb } from './dominantColor';

/** 표지 색을 읽지 못할 때 쓰는 책등 색: 남색, 짙은 녹회색, 테라코타, 아이보리, 차콜, 올리브 회색 */
const PALETTE: Rgb[] = [
  [43, 58, 90], [47, 79, 74], [148, 67, 47], [233, 226, 208], [44, 44, 49], [150, 158, 138],
];
const WHITE: Rgb = [255, 255, 255];
const INK: Rgb = [24, 24, 27];

export function hashText(text: string): number {
  let h = 0x811c9dc5;
  for (let i = 0; i < text.length; i++) h = Math.imul(h ^ text.charCodeAt(i), 0x01000193) >>> 0;
  return h;
}

/** 제목마다 팔레트 색을 하나씩. 같은 제목은 되도록 같은 색을, 한 줄 안에서는 서로 다른 색을 받는다. */
export function paletteFor(titles: string[]): Rgb[] {
  const used = new Set<number>();
  return titles.map((title) => {
    if (used.size === PALETTE.length) used.clear();
    let i = hashText(title) % PALETTE.length;
    while (used.has(i)) i = (i + 1) % PALETTE.length;
    used.add(i);
    return PALETTE[i];
  });
}

function luminance(rgb: Rgb): number {
  const [r, g, b] = rgb.map((v) => {
    const c = v / 255;
    return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
  });
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

function contrast(a: Rgb, b: Rgb): number {
  const [hi, lo] = [luminance(a), luminance(b)].sort((x, y) => y - x);
  return (hi + 0.05) / (lo + 0.05);
}

/** 바탕 위에서 4.5:1 이상으로 읽히는 글자색. 중간 밝기라 둘 다 모자라면 바탕을 조금 어둡게 한다. */
export function spinePaint(color: Rgb): { backgroundColor: string; color: string } {
  let bg = color;
  while (Math.max(contrast(bg, WHITE), contrast(bg, INK)) < 4.5) bg = bg.map((v) => Math.round(v * 0.94)) as Rgb;
  const text = contrast(bg, WHITE) >= contrast(bg, INK) ? WHITE : INK;
  return { backgroundColor: `rgb(${bg.join(' ')})`, color: `rgb(${text.join(' ')})` };
}

function readPixels(img: HTMLImageElement): Rgb | null {
  const canvas = document.createElement('canvas');
  canvas.width = SAMPLE_WIDTH;
  canvas.height = SAMPLE_HEIGHT;
  const ctx = canvas.getContext('2d', { willReadFrequently: true });
  if (!ctx) return null;
  ctx.drawImage(img, 0, 0, SAMPLE_WIDTH, SAMPLE_HEIGHT);
  return dominantColor(ctx.getImageData(0, 0, SAMPLE_WIDTH, SAMPLE_HEIGHT).data);
}

/** 미리 뽑아 둔 색. 카카오 표지 서버는 CORS를 허용하지 않아 화면에서는 읽을 수 없다. (npm run cover-colors) */
const stored = coverColors as unknown as Record<string, Rgb | undefined>;

/** 표지 주소마다 한 번만 읽는다. 읽지 못한 것(null)도 기억해 다시 시도하지 않는다. */
const cache = new Map<string, Promise<Rgb | null>>();

function readCoverColor(url: string): Promise<Rgb | null> {
  const known = cache.get(url);
  if (known) return known;
  const result = new Promise<Rgb | null>((resolve) => {
    const img = new Image();
    // 표지 서버가 CORS를 허용할 때만 픽셀을 읽을 수 있다. 허용하지 않으면 onerror로 온다.
    img.crossOrigin = 'anonymous';
    img.onload = () => {
      try {
        resolve(readPixels(img));
      } catch {
        resolve(null);
      }
    };
    img.onerror = () => resolve(null);
    img.src = url;
  });
  cache.set(url, result);
  return result;
}

/** 앞표지의 색: 미리 뽑아 둔 색, 없으면 화면에서 읽은 색. 읽는 동안과 읽지 못했을 때는 fallback */
export function useSpineColor(coverUrl: string, fallback: Rgb): Rgb {
  const known = stored[coverColorKey(coverUrl)];
  const [found, setFound] = useState<{ url: string; color: Rgb | null } | null>(null);
  useEffect(() => {
    if (!coverUrl || known) return;
    let live = true;
    void readCoverColor(coverUrl).then((color) => {
      if (live) setFound({ url: coverUrl, color });
    });
    return () => {
      live = false;
    };
  }, [coverUrl, known]);
  return known || (found?.url === coverUrl && found.color) || fallback;
}
