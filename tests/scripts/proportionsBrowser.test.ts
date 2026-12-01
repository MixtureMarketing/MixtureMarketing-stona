import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { Browser, Page } from 'puppeteer';
import { evaluate, exitCode, TARGET } from '../../scripts/lib/proportions.mjs';
import { measureCards } from '../../scripts/lib/proportions-browser.mjs';

// MIX-2533 (verifier note 1 of MIX-2517): the browser side of the 16:9 gate (measureCards / collectCards, used by
// scripts/audit-proportions.mjs) runs in a REAL headless Chrome (puppeteer, as the gate) on a static fixture page
// that copies the card markup of components/features/portfolio/PortfolioGrid.tsx: 16:9 frame with the photo
// (img[data-card-photo], object-cover) and a 24x24 client logo in the card body. The fake driver of
// proportionsGate.test.ts skips the function passed to page.evaluate, so mutants inside it survived there.
// No Chrome = tests SKIPPED (ctx.skip, as prodSafe.test.ts), never silently passed.

const VPS = [
  {
    name: '375x812',
    width: 375,
    height: 812,
    isMobile: true,
    hasTouch: true,
    deviceScaleFactor: 1,
  },
  { name: '1280x800', width: 1280, height: 800, deviceScaleFactor: 1 },
];
const VP_NAMES = VPS.map((v) => v.name);
const CARD = 'https://cdn.sanity.io/images/p/d/abc-2000x3000.jpg?w=800&h=450&fit=crop';
const HERO = 'https://cdn.sanity.io/images/p/d/abc-2000x3000.jpg?w=1600&h=900&fit=crop';
const LOGO = 'https://cdn.sanity.io/images/p/d/logo-96x96.png?w=48&h=48';

type Card = {
  slug: string;
  /** CSS of the photo frame: aspect-ratio (default 16/9) or a fixed px box. */
  frame?: string;
  /** false = the photo has NO data-card-photo (old markup, case c). */
  photo?: boolean;
  /** true = data-card-photo sits on the 24 px logo, not on the photo (the MIX-1322 pattern). */
  tagLogo?: boolean;
};

const card = ({ slug, frame = 'aspect-ratio:16/9', photo = true, tagLogo = false }: Card) => `
  <div class="card" style="display:flex;flex-direction:column;height:100%;position:relative">
    <div class="frame" style="position:relative;${frame};overflow:hidden;background:#eee">
      <img src="${CARD}" alt="Projekt ${slug}" width="800" height="450"${photo && !tagLogo ? ' data-card-photo=""' : ''}
        style="width:100%;height:100%;object-fit:cover;display:block" loading="lazy">
    </div>
    <div class="body" style="padding:24px">
      <h3><a href="/portfolio/${slug}/">Projekt ${slug}</a></h3>
      <div style="display:flex;align-items:center;gap:8px">
        <img src="${LOGO}" alt="" width="24" height="24" data-testid="client-logo"${tagLogo ? ' data-card-photo=""' : ''}
          style="height:24px;width:24px;flex-shrink:0;object-fit:contain">
        <p style="margin:0;font-size:14px">KLIENT ${slug}</p>
      </div>
    </div>
  </div>`;

const pageHtml = (cards: Card[]) => `<!doctype html><html><head><meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1"><title>Portfolio</title>
  <style>
    body { margin: 0; font-family: sans-serif; }
    .vt-lista { display: grid; grid-template-columns: 1fr; gap: 32px; padding: 16px; }
    @media (min-width: 768px) { .vt-lista { grid-template-columns: 1fr 1fr; } }
    @media (min-width: 1024px) { .vt-lista { grid-template-columns: 1fr 1fr 1fr; } }
  </style></head>
  <body><h1>Portfolio</h1><div class="vt-lista">${cards.map(card).join('')}</div></body></html>`;

let browser: Browser | null = null;
let launchError = '';
beforeAll(async () => {
  try {
    const puppeteer = (await import('puppeteer')).default;
    browser = await puppeteer.launch({ headless: true, args: ['--no-sandbox'] });
  } catch (e) {
    launchError = String(e).slice(0, 160);
  }
}, 60000);
afterAll(async () => {
  await browser?.close();
});

type Measured = { ratio: number; src: string; href: string | null }[];
/** One viewport, as the gate: open the page, measure the cards, map a rejection to "not measured". */
async function measureAt(vp: (typeof VPS)[number], cards: Card[], timeout = 3000) {
  const page: Page = await browser!.newPage();
  try {
    await page.setViewport(vp);
    // Static fixture: no network at all (the photo URLs never load; the frame size comes from layout).
    await page.setRequestInterception(true);
    page.on('request', (r) =>
      (r.url().startsWith('data:') ? r.continue() : r.abort()).catch(() => {}),
    );
    await page.setContent(pageHtml(cards), { waitUntil: 'load' });
    const row = {
      vp: vp.name,
      error: null as string | null,
      cardRatios: [] as number[],
      cardSrc: null as string | null,
      hero: { ratio: TARGET, src: HERO },
    };
    let measured: Measured = [];
    try {
      measured = (await measureCards(page, { timeout, settleMs: 50 })) as Measured;
      row.cardRatios = measured.map((c) => c.ratio);
      row.cardSrc = measured.find((c) => c.href)?.src ?? null;
    } catch (e) {
      row.error = `not measured: ${String((e as Error).message).slice(0, 160)}`;
    }
    return { row, measured };
  } finally {
    await page.close();
  }
}

const GOOD: Card[] = [{ slug: 'a' }, { slug: 'b' }, { slug: 'c' }, { slug: 'd' }];
const off = (m: Measured) => m.filter((c) => Math.abs(c.ratio - TARGET) > 0.01).map((c) => c.href);

describe('MIX-2533: 16:9 gate, browser side in real headless Chrome (static fixture)', () => {
  it('(a) 16:9 card photos + 24x24 client logos: every photo measured, logo not, 0 reasons, rc 0', async (ctx) => {
    if (!browser) return ctx.skip(`Chrome not available: ${launchError}`);
    const rows = [];
    for (const vp of VPS) {
      const { row, measured } = await measureAt(vp, GOOD);
      expect(measured.map((c) => c.href)).toEqual(GOOD.map((c) => `/portfolio/${c.slug}/`));
      for (const c of measured) expect(c.ratio).toBeCloseTo(TARGET, 3);
      expect(row.cardSrc).toBe(CARD);
      rows.push(row);
    }
    const reasons = evaluate(rows, VP_NAMES);
    expect(reasons).toEqual([]);
    expect(exitCode(reasons, rows, VPS.length)).toBe(0);
  }, 60000);

  it('(b) one card photo 4:3: exactly 1 reason per viewport, for that card only, rc 1', async (ctx) => {
    if (!browser) return ctx.skip(`Chrome not available: ${launchError}`);
    const cards = GOOD.map((c) => (c.slug === 'c' ? { ...c, frame: 'aspect-ratio:4/3' } : c));
    const rows = [];
    for (const vp of VPS) {
      const { row, measured } = await measureAt(vp, cards);
      expect(measured).toHaveLength(4);
      expect(off(measured)).toEqual(['/portfolio/c/']);
      const reasons = evaluate([row], [vp.name]);
      expect(reasons).toHaveLength(1);
      expect(reasons[0]).toMatch(new RegExp(`^${vp.name}: card ratio 1\\.333\\d outside 1\\.7778`));
      rows.push(row);
    }
    const reasons = evaluate(rows, VP_NAMES);
    expect(reasons).toHaveLength(2);
    expect(exitCode(reasons, rows, VPS.length)).toBe(1);
  }, 60000);

  it('(c) cards in .vt-lista without data-card-photo: fail-closed "not measured", rc 2, no silent pass', async (ctx) => {
    if (!browser) return ctx.skip(`Chrome not available: ${launchError}`);
    const cards = GOOD.map((c) => ({ ...c, photo: false }));
    const rows = [];
    for (const vp of VPS) {
      const { row } = await measureAt(vp, cards, 1500);
      expect(row.error).toMatch(
        /^not measured: .*Waiting for selector .*\.vt-lista img\[data-card-photo\]/,
      );
      expect(row.cardRatios).toEqual([]);
      rows.push(row);
    }
    const reasons = evaluate(rows, VP_NAMES);
    expect(reasons).toHaveLength(2);
    for (const r of reasons) expect(r).toMatch(/: not measured: /);
    expect(exitCode(reasons, rows, VPS.length)).toBe(2);
  }, 60000);

  it('(d) attribute on a 24 px logo row is measured as a card and refused (MIX-1322 pattern, no filtering)', async (ctx) => {
    if (!browser) return ctx.skip(`Chrome not available: ${launchError}`);
    const cards = [...GOOD, { slug: 'e', tagLogo: true }];
    for (const vp of VPS) {
      const { row, measured } = await measureAt(vp, cards);
      expect(measured).toHaveLength(5);
      expect(off(measured)).toEqual(['/portfolio/e/']);
      const reasons = evaluate([row], [vp.name]);
      expect(reasons).toHaveLength(1);
      expect(reasons[0]).toMatch(/card ratio \d+\.\d{4} outside 1\.7778/);
    }
  }, 60000);

  it('(e) tolerance at the edge: frame 1.79 (0.012 off) refused, twin 1.785 (0.007 off) passes', async (ctx) => {
    if (!browser) return ctx.skip(`Chrome not available: ${launchError}`);
    const vp = VPS[1];
    const near = await measureAt(vp, [{ slug: 'a', frame: 'width:358px;height:200px' }]);
    expect(near.measured[0].ratio).toBeCloseTo(1.79, 4);
    expect(evaluate([near.row], [vp.name])).toEqual([
      `${vp.name}: card ratio 1.7900 outside 1.7778 +-0.01`,
    ]);
    const twin = await measureAt(vp, [{ slug: 'a', frame: 'width:357px;height:200px' }]);
    expect(twin.measured[0].ratio).toBeCloseTo(1.785, 4);
    expect(evaluate([twin.row], [vp.name])).toEqual([]);
  }, 60000);
});
