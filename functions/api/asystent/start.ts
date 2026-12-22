// MIX-3274: /api/asystent/start. Cala obsluga w _asystent/sklad.ts.
import { obsluzAsystenta, type SrodowiskoAsystenta } from '../_asystent/sklad';

export const onRequest: PagesFunction<SrodowiskoAsystenta> = (ctx) => obsluzAsystenta(ctx);
