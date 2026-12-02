// Einkommensteuertarif (§ 32a EStG), Solidaritätszuschlag mit Freigrenze, Kirchensteuer – Günstigerprüfung
export default ({ g, check }) => {
  const est = g('einkommensteuer'), soli = g('soliTarif'), kist = g('kistTarif'), tj = g('tarifJahr'), LAW = g('LAW');
  const pts = {
    2024: [[11784, 0], [15000, 548], [17005, 991], [17006, 991], [30000, 4412], [66760, 17402], [66761, 17403], [100000, 31363], [277826, 106050], [300000, 116028]],
    2025: [[12096, 0], [15000, 485], [17443, 1015], [17444, 1015], [30000, 4303], [68481, 17850], [100000, 31088], [277826, 105775], [300000, 115753]],
    2026: [[12348, 0], [12349, 0], [15000, 435], [16000, 633], [17799, 1034], [17800, 1035], [30000, 4217], [69878, 18213], [69879, 18213], [100000, 30864], [277826, 105551], [300000, 115529]],
  };
  for (const [y, list] of Object.entries(pts)) check(`T1: ESt ${y} per zone`, list.every(([x, e]) => est(x, +y, false) === e), list.map(([x]) => est(x, +y, false)));
  // Zonen schließen aneinander an: ein Tippfehler in einem Koeffizienten gäbe einen Sprung
  for (const [y, t] of Object.entries(LAW.tarif.values)) check(`T2: ${y} continuous at zone borders`,
    [t.gfb, t.z2, t.z3, t.z4].every(b => { const d = est(b + 1, +y, false) - est(b, +y, false); return d >= 0 && d <= 1; }));
  check('T3: splitting = 2 × tax on half', est(26000, 2026, true) === 190 && est(26001, 2026, true) === 190);
  check('T3: zvE rounded down', est(16000.99, 2026, false) === 633);
  check('T4: soli below/at Freigrenze', soli(20350, 2026, false) === 0 && soli(40700, 2026, true) === 0);
  check('T4: soli Milderungszone, cents cut', soli(20351, 2026, false) === 0.11 && soli(25000, 2026, false) === 553.35 && soli(41000, 2026, true) === 35.7,
    [soli(20351, 2026, false), soli(25000, 2026, false), soli(41000, 2026, true)]);
  check('T4: soli full 5.5 %', soli(40000, 2026, false) === 2200);
  check('T5: Freigrenzen', [2024, 2025, 2026].map(y => g('param')('soliFreigrenze', y)).join() === '18130,19950,20350');
  const latest = Math.max(...Object.keys(LAW.tarif.values).map(Number));
  const t26 = tj(2026);
  check('T6: stored year', t26.year === 2026 && t26.status === 'G' && t26.fallback === false && t26.hint === '', t26);
  const f = tj(2030);
  check('T6: fallback with hint', f.year === latest && f.status === 'A' && f.fallback && f.hint === `Tarif 2030 nicht hinterlegt – mit dem Tarif ${latest} gerechnet`, f);
  let err = null; try { est(10000, 2023, false); } catch (e) { err = e; }
  check('T6: before oldest year', tj(2023) === null && !!err);
  const K = (k, b = 'default') => ({ kirchensteuer: k, bundesland: b });
  check('T7: Kirchensteuer 9 % / 8 % / none', kist(633, K(true), 2026) === 56.97 && kist(633, K(true, 'bayern'), 2026) === 50.64 && kist(633, K(false), 2026) === 0,
    [kist(633, K(true), 2026), kist(633, K(true, 'bayern'), 2026)]);
  check('T8: every tariff year has source, https url and status', Object.keys(LAW.tarif.values).every(y => LAW.tarif.source[y] && /^https:\/\//.test(LAW.tarif.url[y]) && ['G', 'E'].includes(LAW.tarif.status[y])));
};
