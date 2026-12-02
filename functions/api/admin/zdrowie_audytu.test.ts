// MIX-2531 (SPEC-MIX-1315 Z11): raport tygodniowy zdrowia audytu tylko dla admina.
// Ścieżka jak na produkcji: admin/_middleware → zdrowie_audytu (brak sesji 401, inna rola 403),
// plus własna kontrola roli w punkcie końcowym (fail-closed bez middleware).
import { describe, it, expect } from 'vitest';
import { onRequest as adminMiddleware } from './_middleware';
import { onRequestGet as zdrowieAudytu } from './zdrowie_audytu';
import { fnContext } from '../../../tests/helpers/fakeD1';
import { d1Sqlite } from '../../../tests/helpers/d1Sqlite';

type Handler = (ctx: never) => Promise<Response> | Response;

/** D1: sesja z `users` z zadaną rolą (null = brak ważnej sesji) + prawdziwe tabele zdrowia. */
function dbZSesja(rola: string | null) {
  const { DB, db } = d1Sqlite(['0012_audyt_zdrowie.sql']);
  db.prepare(
    `INSERT INTO audyt_zdrowie_dzien (dzien, przebiegi, z_psi, bledy_psi, bledy_psi_proc, p95_ms,
      psi_wywolania, places_wywolania, koszt_usd, policzono)
     VALUES ('2026-11-30', 20, 20, 2, 10, 4000, 21, 0, 0, 'x')`,
  ).run();
  return {
    prepare: (sql: string) => {
      if (/FROM users/.test(sql)) {
        const stmt = {
          bind: () => stmt,
          first: async () => (rola === null ? null : { id: 1, role: rola }),
        };
        return stmt;
      }
      return DB.prepare(sql);
    },
  };
}

async function przezMiddleware(rola: string | null, headers: Record<string, string>) {
  const ctx = fnContext({ env: { DB: dbZSesja(rola) }, headers }) as {
    next: () => Promise<Response>;
    data: Record<string, unknown>;
  };
  let doszlo = false;
  ctx.next = async () => {
    doszlo = true;
    return (await (zdrowieAudytu as Handler)(ctx as never)) as Response;
  };
  const res = (await (adminMiddleware as Handler)(ctx as never)) as Response;
  return { res, doszlo };
}

describe('admin/zdrowie_audytu — strażnik', () => {
  it('bez nagłówka Authorization → 401, punkt końcowy nie rusza', async () => {
    const { res, doszlo } = await przezMiddleware('admin', {});
    expect(res.status).toBe(401);
    expect(doszlo).toBe(false);
  });
  it('token bez ważnej sesji → 403', async () => {
    const { res, doszlo } = await przezMiddleware(null, { Authorization: 'Bearer x' });
    expect(res.status).toBe(403);
    expect(doszlo).toBe(false);
  });
  it('sesja z inną rolą (client) → 403', async () => {
    const { res, doszlo } = await przezMiddleware('client', { Authorization: 'Bearer x' });
    expect(res.status).toBe(403);
    expect(doszlo).toBe(false);
  });
  it('admin → 200 z ostatnimi dobami i psiErrorAbove5pct', async () => {
    const { res, doszlo } = await przezMiddleware('admin', { Authorization: 'Bearer x' });
    expect(doszlo).toBe(true);
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body.rollups).toHaveLength(1);
    expect(body.rollups[0]).toMatchObject({
      dzien: '2026-11-30',
      p95_ms: 4000,
      bledy_psi_proc: 10,
    });
    expect(body.psiErrorPct7d).toBe(10);
    expect(body.psiErrorAbove5pct).toBe(true);
  });
  it('punkt końcowy wywołany bez middleware (brak data.user) → 403 (fail-closed)', async () => {
    const res = (await (zdrowieAudytu as Handler)(
      fnContext({ env: { DB: dbZSesja('admin') } }) as never,
    )) as Response;
    expect(res.status).toBe(403);
  });
  it('punkt końcowy z użytkownikiem innej roli → 403', async () => {
    const res = (await (zdrowieAudytu as Handler)(
      fnContext({ env: { DB: dbZSesja('admin') }, user: { id: 2, role: 'client' } }) as never,
    )) as Response;
    expect(res.status).toBe(403);
  });
});
