// Günstigerprüfung (§ 32d Abs. 6 EStG): Einkommensteuertarif § 32a EStG mit Splitting (Abs. 5), Solidaritätszuschlag mit
// Freigrenze und Milderungszone (§§ 3, 4 SolZG) und Kirchensteuer auf die tarifliche Einkommensteuer (§ 51a EStG).
// Werte je Jahr in LAW.tarif / LAW.soliFreigrenze (law.js). Reine Funktionen.

// Hinterlegtes Tarifjahr für year: das jüngste Jahr ≤ year. Rückfall auf ein älteres Jahr ist eine Annahme (Status A) mit
// Hinweis; vor dem ältesten Jahr gibt es keinen Tarif (null).
function tarifJahr(year) {
  const ys = Object.keys(LAW.tarif.values).map(Number).filter(y => y <= year);
  if (!ys.length) return null;
  const y = Math.max(...ys), fallback = y !== year;
  return { year: y, status: fallback ? 'A' : LAW.tarif.status[y], fallback, hint: fallback ? `Tarif ${year} nicht hinterlegt – mit dem Tarif ${y} gerechnet` : '' };
}

// Steuer nach § 32a Abs. 1 für ein auf volle Euro abgerundetes zvE x mit den Werten t eines Jahres, auf volle Euro abgerundet
// (+1e-6 gegen Gleitkomma-Reste knapp unter einer ganzen Zahl)
function estGrund(x, t) {
  let v;
  if (x <= t.gfb) v = 0;
  else if (x <= t.z2) { const y = (x - t.gfb) / 1e4; v = (t.a2 * y + t.b2) * y; }
  else if (x <= t.z3) { const z = (x - t.z2) / 1e4; v = (t.a3 * z + t.b3) * z + t.c3; }
  else if (x <= t.z4) v = t.r4 * x - t.c4;
  else v = t.r5 * x - t.c5;
  return Math.max(0, Math.floor(v + 1e-6));
}

// Tarifliche Einkommensteuer in vollen Euro; joint: Splitting = das Zweifache der Steuer auf die (abgerundete) Hälfte
function einkommensteuer(zvE, year, joint) {
  const tj = tarifJahr(year);
  if (!tj) throw new Error(`Kein Tarif für ${year}`);
  const t = LAW.tarif.values[tj.year], x = Math.floor(Math.max(0, zvE) + 1e-9);
  return joint ? 2 * estGrund(Math.floor(x / 2), t) : estGrund(x, t);
}

// Solidaritätszuschlag auf die tarifliche Einkommensteuer: 0 bis zur Freigrenze, darüber 5,5 %, höchstens 11,9 % des
// Betrags über der Freigrenze; Bruchteile eines Cents bleiben außer Ansatz
function soliTarif(est, year, joint) {
  const fg = param('soliFreigrenze', year) * (joint ? 2 : 1);
  if (est <= fg) return 0;
  const v = Math.min(param('soli', year) * est, LAW.soliFreigrenze.milderung * (est - fg));
  return Math.floor(v * 100 + 1e-6) / 100;
}

// Kirchensteuer auf die tarifliche Einkommensteuer (8 % bzw. 9 % je Bundesland, wie taxRate); 0 ohne Kirchensteuer
function kistTarif(est, settings, year) {
  if (!settings.kirchensteuer) return 0;
  const kt = param('kirchensteuer', year);
  return round2(est * (kt[settings.bundesland] ?? kt.default));
}

// Vergleich eines Jahres: übriges zu versteuerndes Einkommen zvE (ohne Kapitalerträge), Kapitalerträge der Veranlagung K.
// Abgeltungsweg: Steuer auf zvE (ESt + Soli + KiSt) plus Abgeltungsteuer auf K (taxRate, Soli dort ohne Freigrenze);
// Tarifweg: Steuer auf zvE + K. base = Steuer auf zvE allein (auf beiden Wegen gleich); flatKap/tariffKap = Steuer auf K
// je Weg. null, wenn für das Jahr kein Tarif hinterlegt ist (vor dem ältesten Jahr).
function guenstigerCalc(zvE, K, year, settings) {
  const tj = tarifJahr(year);
  if (!tj) return null;
  const joint = settings.veranlagung === 'joint';
  const steuer = x => { const e = einkommensteuer(x, tj.year, joint); return round2(e + soliTarif(e, tj.year, joint) + kistTarif(e, settings, tj.year)); };
  const base = steuer(zvE), flat = round2(base + round2(taxRate(settings, year) * K)), tariff = steuer(zvE + K);
  const saving = round2(Math.max(0, flat - tariff));
  return { year, tarifYear: tj.year, tarifStatus: tj.status, hint: tj.hint, zvE, K, base, flat, tariff,
    flatKap: round2(flat - base), tariffKap: round2(tariff - base), saving, lohnt: saving > 0.005 };
}
