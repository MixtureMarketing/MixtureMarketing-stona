// MIX-1864 r3: łata kopii e2e-cta-prod.mjs -> e2e-zrzuty.mjs (zrzuty każdego kroku, log /api, opis kroku).
import fs from 'node:fs';
const f = process.argv[2];
let t = fs.readFileSync(f, 'utf8');
const rep = (a, b) => { if (!t.includes(a)) { console.error('BRAK: ' + a.slice(0, 80)); process.exit(1); } t = t.replace(a, b); };
// 1) log odpowiedzi /api/ (status + krótki opis bez danych osobowych) do s.api
rep(`    popups: [],
  };
  await page.setViewport(vp.viewport);`, `    popups: [],
    api: [],
  };
  page.on('response', async (res) => {
    const u = new URL(res.url());
    if (!u.pathname.startsWith('/api/')) return;
    let opis = '';
    try {
      const j = JSON.parse(await res.text());
      opis = Object.entries(j || {})
        .map(([k, v]) => (k === 'error' || k === 'message' || k === 'code' || k === 'ok' ? \`\${k}=\${String(v).slice(0, 80)}\` : Array.isArray(v) ? \`\${k}[\${v.length}]\` : \`\${k}:\${typeof v}\`))
        .join(' ')
        .slice(0, 200);
    } catch { opis = '(nie JSON)'; }
    session.api.push(\`\${res.request().method()} \${u.pathname} -> \${res.status()} \${opis}\`);
  });
  page.on('requestfailed', (q) => {
    const u = new URL(q.url());
    if (u.pathname.startsWith('/api/')) session.api.push(\`\${q.method()} \${u.pathname} -> FAIL \${q.failure()?.errorText}\`);
  });
  await page.setViewport(vp.viewport);`);
// 2) zrzut pełnej strony po każdym kroku lejka (także po kroku nieudanym jest zrzut oryginalny)
rep(`        actual: actual ?? 'ok',
      });
      return true;`, `        actual: actual ?? 'ok',
      });
      await shotFull(s, \`\${name}-\${vpName}-\${label}\`);
      return true;`);
rep(`/** Kliknięcie realnym wejściem`, `/** MIX-1864: zrzut całej strony + opis kroku (pytania, pasek ceny, podgląd, alerty) do OPISY. */
const OPISY = [];
async function shotFull(s, name) {
  const file = path.join(SHOTS, \`\${String(++shotNo).padStart(4, '0')}-\${name.replace(/[^a-z0-9]+/gi, '_').slice(0, 90)}.png\`);
  const opis = await s.page.evaluate(() => {
    const main = document.querySelector('main') || document.body;
    const vis = (e) => !!(e.offsetWidth || e.offsetHeight || e.getClientRects().length);
    const krok = (document.body.innerText.match(/Krok (\\d+) z (\\d+)/) || [])[0] || null;
    const grupy = [...main.querySelectorAll('[role=radiogroup], [role=group], fieldset')].filter(vis);
    const pytania = grupy.map((g) => (g.getAttribute('aria-label') || g.querySelector('legend, h2, h3')?.innerText || '').trim().slice(0, 60));
    const pola = [...main.querySelectorAll('input:not([type=hidden]), select, textarea')].filter(vis).length;
    const sel = (q) => [...document.querySelectorAll(q)].filter(vis).map((e) => e.innerText.trim().replace(/\\s+/g, ' ').slice(0, 120));
    return {
      krok,
      pytania,
      pola,
      pasekCeny: sel('[data-testid*=price i], [data-testid*=live i], [aria-live]').filter(Boolean).slice(0, 3),
      podglad: sel('[data-testid*=config i], [data-testid*=preview i]').slice(0, 2),
      alerty: sel('[role=alert]').filter(Boolean).slice(0, 3),
      ladowanie: /Ładuję kalkulator/.test(document.body.innerText),
      h1: document.querySelector('h1')?.innerText.trim().slice(0, 80) || null,
    };
  }).catch((e) => ({ blad: String(e.message || e) }));
  try {
    await s.page.screenshot({ path: file, fullPage: true });
  } catch { /* bez zrzutu */ }
  OPISY.push({ viewport: s.vpName, zrzut: path.basename(file), nazwa: name, ...opis, api: s.api.splice(0) });
  return file;
}

/** Kliknięcie realnym wejściem`);
// 3) zrzut po odpowiedzi na każdy krok (przed „Dalej”)
rep(`        if (t[0] === t[1]) break;
        const next = await findEl(s, 'button', /^Dalej$/);
        await realClick(s, next);`, `        await shotFull(s, \`wycena-\${s.vpName}-odpowiedzi-krok-\${t[0]}z\${t[1]}\`);
        if (t[0] === t[1]) break;
        const next = await findEl(s, 'button', /^Dalej$/);
        await realClick(s, next);`);
// 4) zapis opisów obok results.json
rep(`    path.join(OUT, 'results.json'),`, `    path.join(OUT, 'opisy.json'),
    JSON.stringify(OPISY, null, 1),
  );
  await fs.writeFile(
    path.join(OUT, 'results.json'),`);
fs.writeFileSync(f, t);
console.log('lata OK');
