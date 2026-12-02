/**
 * Cloudflare Pages Function: GET /api/admin/zdrowie_audytu (MIX-2531, SPEC-MIX-1315 Z11).
 *
 * Raport tygodniowy zdrowia audytu na żywo: ostatnie 7 zwinięć dobowych (doba UTC) i
 * `psiErrorAbove5pct` (odsetek błędów PSI z 7 dób ŚCIŚLE powyżej 5 % = sygnał opcji B, spec §3).
 * Strażnik: `admin/_middleware.ts` (Bearer + sesja + rola admin; brak sesji 401, inna rola 403).
 * Do tego własna kontrola roli tutaj (fail-closed): bez `data.user.role === 'admin'` = 403,
 * gdyby middleware kiedyś nie objął tej ścieżki.
 */
import { serverError } from '../_shared/errors';
import { raportTygodniowy } from '../audit/_zdrowie';

interface Env {
  DB: D1Database;
}

export const onRequestGet: PagesFunction<Env> = async (context) => {
  const user = (context.data as { user?: { role?: unknown } } | undefined)?.user;
  if (!user || user.role !== 'admin') {
    return new Response(JSON.stringify({ error: 'Admin access required' }), {
      status: 403,
      headers: { 'Content-Type': 'application/json' },
    });
  }
  try {
    const raport = await raportTygodniowy(context.env.DB);
    return new Response(JSON.stringify(raport), {
      status: 200,
      headers: { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' },
    });
  } catch (err) {
    return serverError(err, 'admin/zdrowie_audytu');
  }
};
