export type Rgb = [number, number, number];

/** 색을 셀 때 표지를 줄이는 크기 */
export const SAMPLE_WIDTH = 24;
export const SAMPLE_HEIGHT = 36;

/** coverColors.json의 열쇠. 주소 끝의 ?timestamp=는 표지를 갱신할 때마다 바뀌므로 뺀다. */
export function coverColorKey(url: string): string {
  return url.split('?')[0];
}

/**
 * RGBA 픽셀에서 가장 넓은 색. 흰 여백과 검은 글자는 덜 세어 그림의 색이 뽑히게 하고, 쨍한 색은 회색 쪽으로 조금 눌러 준다.
 * 화면(캔버스)과 scripts/coverColors.ts가 함께 쓴다.
 */
export function dominantColor(data: ArrayLike<number>): Rgb | null {
  const buckets = new Map<number, { weight: number; n: number; sum: Rgb }>();
  for (let i = 0; i < data.length; i += 4) {
    const [r, g, b] = [data[i], data[i + 1], data[i + 2]];
    const [hi, lo] = [Math.max(r, g, b), Math.min(r, g, b)];
    const key = ((r >> 5) << 6) | ((g >> 5) << 3) | (b >> 5);
    const bucket = buckets.get(key) ?? { weight: 0, n: 0, sum: [0, 0, 0] };
    bucket.weight += lo > 225 ? 0.08 : hi < 24 ? 0.3 : 1 + (hi - lo) / 255;
    bucket.n += 1;
    bucket.sum = [bucket.sum[0] + r, bucket.sum[1] + g, bucket.sum[2] + b];
    buckets.set(key, bucket);
  }
  const top = [...buckets.values()].sort((a, b) => b.weight - a.weight)[0];
  if (!top) return null;
  const mean = top.sum.map((v) => v / top.n);
  const gray = (mean[0] + mean[1] + mean[2]) / 3;
  return mean.map((v) => Math.round(gray + (v - gray) * 0.8)) as Rgb;
}
