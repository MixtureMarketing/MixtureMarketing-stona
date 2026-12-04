"""MIX-2733: mutanty (uruchamiany na stacji/chmurze przez bieg_testow.py, cwd = repo)."""
import pathlib
import subprocess
import sys

Z9 = 'tests/components/auditZ9.test.tsx'
CMS = 'tests/components/cmsSnapshotCanonical.test.tsx'
DL = 'tests/components/auditWizardDeepLink.test.tsx'
WIZ = 'components/features/audit/AuditWizard.tsx'

M = [
    ('M1', Z9, '[ts.SyntaxKind.MinusToken, ts.SyntaxKind.PlusToken].includes(p.operator)', '[].includes(p.operator)', Z9),
    ('M2', Z9, '      ts.isAsExpression(p) ||\n      ts.isSatisfiesExpression(p) ||\n', '', Z9),
    ('M3', Z9, "['String', 'Number'].includes(p.expression.text)", '[].includes(p.expression.text)', Z9),
    ('M4', Z9, 'if (ts.isTemplateSpan(p) && p.expression === c) {', 'if (false && ts.isTemplateSpan(p)) {', Z9),
    ('M5', Z9, '(napisowy(p.left) || napisowy(p.right));', 'false;', Z9),
    ('M6', Z9, 'if (wywolanieMetody(p.parent, METODY_TABLICY, p)) wyzej(p.parent.parent);', 'if (false) wyzej(p.parent.parent);', Z9),
    ('M7', Z9, 'if (wywolanieMetody(p, METODY_NA_NAPIS, c)) {', 'if (false) {', Z9),
    ('M8', Z9, "return cel?.gdzie === 'atrybut' && ATRYBUTY_TRESCI.has(cel.nazwa);", 'return false && cel;', Z9),
    ('M9', Z9, 'ATRYBUTY_TRESCI.has(nazwa) && /[\\p{L}\\p{N}]/u.test(tekst)) out.push', 'ATRYBUTY_TRESCI.has(nazwa) && /\\p{L}/u.test(tekst)) out.push', Z9),
    ('M10', Z9, 'const d = stalaZLiteralem(n);', 'const d = null as ts.VariableDeclaration | null;', Z9),
    ('M11', Z9, 'if (ts.isFunctionLike(p) && p.parameters.some((q) => wiaze(q.name))) return null;', '', Z9),
    ('M12', Z9, 'const stala = (s.declarationList.flags & ts.NodeFlags.Const) !== 0;', 'const stala = true;', Z9),
    ('M13', Z9, 'const wyjatekWazny = (w: WyjatekZnaku) => w.powod.trim().length > 0;', 'const wyjatekWazny = (w: WyjatekZnaku) => w.powod.length >= 0;', Z9),
    ('M14', Z9, '(napisowy(p.left) || napisowy(p.right));', 'true;', Z9),
    ('M15', Z9, 'if (dzieckoJsx(n) && /[\\p{L}\\p{N}]/u.test(tekst)) dodaj(tekst.trim());', 'if (false) dodaj(tekst.trim());', Z9),
    ('M16', CMS, '    canonicalWBledzie: true,\n', '', CMS),
    ('M17', CMS, '      await poKlatkachHelmeta();\n      expect(document', '      expect(document', CMS),
    ('M18', CMS, '    await poKlatkachHelmeta();\n    expect(canonical()).toBeNull();\n  });', '    expect(canonical()).toBeNull();\n  });', CMS),
    ('M19', WIZ, "      trackAuditEvent('audit_result', { score: result.client.total_score });", '      void 0;', DL),
    # Swiadek przyczyny K1: audit_result opozniony o 30 ms (jak efekt pasywny pod obciazeniem).
    ('W1', WIZ, "      trackAuditEvent('audit_result', { score: result.client.total_score });",
     "      setTimeout(() => trackAuditEvent('audit_result', { score: result.client.total_score }), 30);", DL),
    ('W2', WIZ, "      trackAuditEvent('audit_result', { score: result.client.total_score });",
     "      setTimeout(() => trackAuditEvent('audit_result', { score: result.client.total_score }), 30);", DL),
]
# W2 = W1 + stary wzorzec testu (samo findByTestId, bez czekania na audit_result).
W2_TEST = ("  await screen.findByTestId('wynik-ogolny');\n  await waitFor(() => expect(named('audit_result')).toHaveLength(1));\n",
           "  await screen.findByTestId('wynik-ogolny');\n")


def vitest(plik):
    r = subprocess.run(['npx', 'vitest', 'run', plik], capture_output=True, text=True)
    out = (r.stdout + r.stderr).replace('\x1b', '')
    linie = [x for x in out.splitlines() if 'Tests ' in x or ' FAIL ' in x or 'FAIL' in x[:8]]
    return r.returncode, linie[:6]


for plik in (Z9, CMS, DL):
    rc, linie = vitest(plik)
    print(f'BAZA {plik} rc={rc} {" | ".join(linie)}', flush=True)
for mid, plik, stare, nowe, test in M:
    p = pathlib.Path(plik)
    oryg = p.read_text(encoding='utf8')
    assert oryg.count(stare) == 1, (mid, stare)
    p.write_text(oryg.replace(stare, nowe), encoding='utf8')
    t = None
    if mid == 'W2':
        t = pathlib.Path(DL)
        to = t.read_text(encoding='utf8')
        assert to.count(W2_TEST[0]) == 1
        t.write_text(to.replace(W2_TEST[0], W2_TEST[1]), encoding='utf8')
    try:
        rc, linie = vitest(test)
    finally:
        p.write_text(oryg, encoding='utf8')
        if t is not None:
            t.write_text(to, encoding='utf8')
    print(f'MUT {mid} {plik} rc={rc} {"zabity" if rc else "przezyl"} {" | ".join(linie)}', flush=True)
r = subprocess.run(['git', 'status', '--porcelain', '--untracked-files=no'], capture_output=True, text=True)
print('DIRTY_END', repr(r.stdout.strip()))
sys.exit(0)
