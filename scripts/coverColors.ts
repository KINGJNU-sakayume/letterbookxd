// 카탈로그 표지의 대표 색을 뽑아 src/data/coverColors.json에 적는다 (통계 화면의 책등 색).
// 표지 서버가 CORS를 허용하지 않아 브라우저에서는 읽을 수 없으므로 미리 뽑아 둔다.
// 책을 더했거나 표지를 바꿨을 때 `npm run cover-colors`. 이미 있는 색은 다시 받지 않는다 (--all이면 전부).
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import jpeg from 'jpeg-js';
import { normalizeCatalog } from '../src/catalog/model';
import { SAMPLE_HEIGHT, SAMPLE_WIDTH, coverColorKey, dominantColor, type Rgb } from '../src/components/stats/dominantColor';

const FILE = 'src/data/coverColors.json';
const catalog = normalizeCatalog(JSON.parse(readFileSync('src/data/catalog.json', 'utf8')));
const before: Record<string, Rgb> = existsSync(FILE) && !process.argv.includes('--all') ? JSON.parse(readFileSync(FILE, 'utf8')) : {};

/** 칸마다 평균을 내어 작은 RGBA로 줄인다 (캔버스의 drawImage와 같은 일) */
function shrink({ data, width, height }: { data: Uint8Array; width: number; height: number }): number[] {
  const out: number[] = [];
  for (let y = 0; y < SAMPLE_HEIGHT; y++) {
    for (let x = 0; x < SAMPLE_WIDTH; x++) {
      const [x0, x1] = [Math.floor((x * width) / SAMPLE_WIDTH), Math.ceil(((x + 1) * width) / SAMPLE_WIDTH)];
      const [y0, y1] = [Math.floor((y * height) / SAMPLE_HEIGHT), Math.ceil(((y + 1) * height) / SAMPLE_HEIGHT)];
      const sum = [0, 0, 0];
      for (let py = y0; py < y1; py++) {
        for (let px = x0; px < x1; px++) for (let c = 0; c < 3; c++) sum[c] += data[(py * width + px) * 4 + c];
      }
      const n = (x1 - x0) * (y1 - y0);
      out.push(...sum.map((v) => v / n), 255);
    }
  }
  return out;
}

// 지금 카탈로그에 있는 표지만 남긴다
const urls = new Map(catalog.editions.filter((e) => e.cover_url).map((e) => [coverColorKey(e.cover_url), e.cover_url]));
const colors: Record<string, Rgb> = {};
let added = 0;
for (const [key, url] of [...urls].sort(([a], [b]) => (a < b ? -1 : 1))) {
  if (before[key]) {
    colors[key] = before[key];
    continue;
  }
  try {
    const res = await fetch(url, { signal: AbortSignal.timeout(15000) });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    const color = dominantColor(shrink(jpeg.decode(new Uint8Array(await res.arrayBuffer()), { useTArray: true })));
    if (color) {
      colors[key] = color;
      added += 1;
    }
  } catch (err) {
    console.log(`- 건너뜀 ${url}: ${err instanceof Error ? err.message : err}`);
  }
}
const lines = Object.entries(colors).map(([k, v]) => `  ${JSON.stringify(k)}: ${JSON.stringify(v)}`);
writeFileSync(FILE, `{\n${lines.join(',\n')}\n}\n`);
console.log(`표지 색 ${lines.length}개 · 새로 뽑음 ${added}`);
