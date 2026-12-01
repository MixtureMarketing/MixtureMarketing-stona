/**
 * MIX-2533 (verifier note 1 of MIX-2517): the browser side of the 16:9 gate (scripts/audit-proportions.mjs), exported
 * so tests/scripts/proportionsBrowser.test.ts can drive it in a real headless Chrome on a static fixture page.
 * Behaviour is the one the gate had inline (MIX-1732, MIX-2517); the decision stays in scripts/lib/proportions.mjs.
 */
import { CARD_PHOTO_SELECTOR } from './proportions.mjs';

/**
 * Runs IN THE PAGE (passed to page.evaluate, so it must stay self-contained): every visible card photo matched by
 * `sel`, measured by its PARENT frame (the 16:9 box; the photo itself is object-cover), with its src and the
 * /portfolio/<slug> link of the card.
 */
export function collectCards(sel) {
  return [...document.querySelectorAll(sel)]
    .filter((i) => i.getAttribute('aria-hidden') !== 'true')
    .map((i) => {
      const f = i.parentElement.getBoundingClientRect();
      const a =
        i.closest('a') || i.closest('div').parentElement.querySelector('a[href^="/portfolio/"]');
      return {
        ratio: f.width / f.height,
        src: i.currentSrc || i.src,
        href: a && a.getAttribute('href'),
      };
    });
}

/**
 * Waits for the first card photo (fail-closed: no match within `timeout` REJECTS; the gate turns that into
 * "not measured", rc 2), lets the layout settle and measures the cards. Returns [{ ratio, src, href }].
 */
export async function measureCards(page, { timeout = 20000, settleMs = 1000 } = {}) {
  await page.waitForSelector(CARD_PHOTO_SELECTOR, { timeout });
  await new Promise((r) => setTimeout(r, settleMs));
  return page.evaluate(collectCards, CARD_PHOTO_SELECTOR);
}
