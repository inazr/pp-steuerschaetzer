// Sparerpauschbetrag ausnutzen: welche Lots verkaufen (und sofort zurückkaufen), damit steuerpflichtige Gewinne
// genau den freien Betrag füllen. Je Depot × Wertpapier darf nur in FIFO-Reihenfolge verkauft werden.
const floor8 = x => Math.floor(x * 1e8 + 1e-6) / 1e8;

// Steuerpflichtiger Gewinn je Stück; null = Lot ist steuerfrei (Bestandsschutz)
function taxableGainPerShare(lot, price, settings, data) {
  const ft = FUND_TYPES[fundTypeOf(settings, secByUuid(data, lot.security))];
  if (ft.bestandsschutz && lot.buyDate < ft.bestandsschutz) return null;
  return gainParts(lot, price, ft).taxable;
}

// Offene Lots je Depot × Wertpapier in FIFO-Reihenfolge
function fifoQueues(lots) {
  const m = new Map();
  for (const l of lots) { const k = l.depot + '|' + l.security; if (!m.has(k)) m.set(k, []); m.get(k).push(l); }
  return [...m.values()];
}
// n Stück vom FIFO-Kopf h abziehen; ist der Lot damit verbraucht, auf den nächsten schalten (true)
function advanceHead(h, n) {
  h.left = round8(h.left - n);
  if (h.left > EPS) return false;
  h.i++; h.left = h.i < h.lots.length ? h.lots[h.i].shares : 0;
  return true;
}

// Je aktiver Bank ein Greedy-Durchlauf (höchster stpfl. Gewinn je Stück an den FIFO-Spitzen der Bank-Depots).
// Ein Gewinn verbraucht bei Einzelaktien erst den Aktientopf, dann den allgemeinen Topf, dann den Freistellungsauftrag;
// sonst allgemeiner Topf, dann FSA. Gemeinsamer Modus: ein gemeinsamer FSA-Rest über alle Banken (Töpfe je Bank).
// leftStart je Bank: freier FSA zu Beginn ihres Durchlaufs (gemeinsam: was frühere Banken übrig ließen).
function optimizeAllowance(result, data, settings, year) {
  const led = ledger(result, data, settings, year), active = led.banks.filter(b => b.active);
  // Spec §4a: Fonds-Lots vor 2009 sind über den 100.000-€-Freibetrag ohnehin frei, solange er reicht – sie gehören in den
  // Abschnitt „Altbestand-Freibetrag nutzen“; als FIFO-Spitze blockieren sie ihre Queue wie ein Bestandsschutz-Lot
  const altFree = altFreibetrag(result, data, settings, year, led).left >= 0.01;
  let poolLeft = led.banks.length ? led.banks[0].fsaLeft : 0, altSkipped = false;
  const banks = [], rows = [];
  for (const b of active) {
    const st = { aktien: b.pots.aktien, allg: b.pots.allg };
    let left = led.pooled ? poolLeft : b.fsaLeft;
    const leftStart = left;
    const start = { ...st }, potsUsed = { aktien: 0, allg: 0 }, brows = [];
    const lots = (result.lots || []).filter(l => b.depots.includes(l.depot));
    const heads = fifoQueues(lots).map(q => ({ lots: q, i: 0, left: q[0].shares, price: (result.latest.get(q[0].security) || [])[1] }))
      .filter(h => h.price > 0);
    // Hinweis in Reiter 3: Queues mit einem Vor-2009-Lot vorn bleiben hier außen vor (s. „Altbestand-Freibetrag nutzen“)
    if (altFree && heads.some(h => h.lots[0].alt && h.lots[0].alt.pre2009)) altSkipped = true;
    while (left >= 0.01) {
      let best = null, bestGain = 0;
      for (const h of heads) {
        if (h.i >= h.lots.length) continue;
        if (altFree && h.lots[h.i].alt && h.lots[h.i].alt.pre2009) continue;
        const gain = taxableGainPerShare(h.lots[h.i], h.price, settings, data);
        if (gain !== null && gain > bestGain) { best = h; bestGain = gain; }
      }
      if (!best) break;
      const lot = best.lots[best.i];
      const stock = potKind(settings, secByUuid(data, lot.security)) === 'aktie';
      const cap = (stock ? st.aktien : 0) + st.allg + left;
      const n = Math.min(best.left, floor8(cap / bestGain));
      if (n <= 0) break;
      const gainTaxable = round2(n * bestGain);
      let g = gainTaxable;
      if (stock) { const a = Math.min(st.aktien, g); st.aktien = round2(st.aktien - a); potsUsed.aktien = round2(potsUsed.aktien + a); g -= a; }
      const c = Math.min(st.allg, g); st.allg = round2(st.allg - c); potsUsed.allg = round2(potsUsed.allg + c); g -= c;
      left = round2(Math.max(0, left - g));
      brows.push({ bank: b.key, lot, shares: n, price: best.price, gross: round2(n * best.price), gainTaxable });
      if (!advanceHead(best, n)) break; // Lot nicht verbraucht: Freibetrag/Topf ist ausgeschöpft
    }
    if (led.pooled) poolLeft = left;
    const hint = start.allg > 0 ? `Verluste von ${fmtEur(start.allg)} werden zuerst verrechnet. Alternative: bis 15.12. Verlustbescheinigung beantragen, dann wirkt der Freistellungsauftrag sofort.` : '';
    banks.push({ key: b.key, label: b.label, fsa: b.fsa, used: b.used, usedActual: b.usedActual, reserved: b.reserved, fsaLeft: b.fsaLeft, potsStart: start, rows: brows,
      harvested: round2(brows.reduce((s, r) => s + r.gainTaxable, 0)), potsUsed, fsaUsed: round2(leftStart - left), leftStart, hint });
    rows.push(...brows);
  }
  const total = led.pooled ? led.spb : round2(active.reduce((s, b) => s + b.fsa, 0));
  // used = tatsächlich genutzt (wie die Bank); reserved = für erwartete Ausschüttungen; remaining nach Reservierung
  const usedAll = round2(active.reduce((s, b) => s + b.used, 0)), used = round2(active.reduce((s, b) => s + b.usedActual, 0));
  const reserved = round2(active.reduce((s, b) => s + b.reserved, 0));
  const remaining = led.pooled ? round2(Math.max(0, led.spb - usedAll)) : round2(active.reduce((s, b) => s + b.fsaLeft, 0));
  // gemeinsamer Modus: taxOf rundet den Topf je Schritt, die genutzten Beträge liegen zusammen nie über spb
  // free = tatsächlich frei (wie die Bank): Kopfzeile und Verkaufsplanung
  return { banks, pooled: led.pooled, total, used, reserved, remaining, free: round2(remaining + reserved), rows, harvested: round2(rows.reduce((s, r) => s + r.gainTaxable, 0)), altSkipped };
}

// Abschnitt „Altbestand-Freibetrag nutzen“ (Spec §4): Fonds-Lots vor 2009 an den FIFO-Spitzen verkaufen (und zurückkaufen),
// bis der Rest des 100.000-€-Freibetrags (left, Gewinn nach Teilfreistellung – BMF 21.05.2019 Rz. 56.101) gefüllt ist. Läuft nach dem FSA-Vorschlag `alloc`: dessen
// Stücke sind verbraucht, seine Gewinne stehen schon im Jahr der Bank. bankTax = ΔSteuer wie im Planer (netYear/taxOf je
// Bank, Jahressaldo gegen den Stand nach dem Vorschlag); refund = erwartete Erstattung (altRefunds wie altFreibetrag,
// Δ je Zeile), höchstens der Bankabzug der Zeile.
const ALT_HINT = 'Die Bank behält Steuer ein; sie kommt über die Steuererklärung (Anlage KAP-INV) zurück, frühestens mit dem Steuerbescheid. Bis dahin fehlt das Geld. Lohnt sich vor allem bei hohen Gewinnen; Ordergebühren und Spread beachten.';
function optimizeAltFreibetrag(result, data, settings, year, alloc) {
  const led = ledger(result, data, settings, year), rate = led.rate;
  const af = altFreibetrag(result, data, settings, year, led), left = af.left;
  const bankOf = new Map(led.banks.flatMap(b => b.depots.map(d => [d, b])));
  const lots = (result.lots || []).filter(l => bankOf.has(l.depot));
  // banks: Labels aus dem Ledger für den CSV-Export (csvBank wie beim FSA-Vorschlag und Verkaufsplan)
  const banks = led.banks.map(b => ({ key: b.key, label: b.label }));
  const empty = hint => ({ left, rows: [], harvested: 0, used: 0, bankTax: 0, refund: 0, hint, banks });
  if (!lots.some(l => l.alt && l.alt.pre2009)) return empty('Kein Fonds-Altbestand von vor 2009 im Bestand.');
  if (left < 0.01) return empty('Der Altbestand-Freibetrag ist bereits ausgeschöpft.');

  // Jahr je Bank mit den Zeilen des FSA-Vorschlags als Ereignisse
  const secOf = lot => secByUuid(data, lot.security);
  const kindOf = lot => potKind(settings, secOf(lot));
  const planned = new Map(led.banks.map(b => [b.key, []]));
  const usedShares = new Map();
  for (const r of (alloc && alloc.rows) || []) {
    usedShares.set(r.lot, (usedShares.get(r.lot) || 0) + r.shares);
    const b = bankOf.get(r.lot.depot);
    if (b) planned.get(b.key).push({ kind: kindOf(r.lot), amount: r.gainTaxable });
  }
  const basePos = new Map(led.banks.map(b => [b.key, netYear(b.potsStart, b.eventsYear).positive]));
  const posOf = () => Object.fromEntries(led.banks.map(b =>
    [b.key, b.positiveEff + netYear(b.potsStart, b.eventsYear.concat(planned.get(b.key))).positive - basePos.get(b.key)]));
  let cur = taxOf(posOf(), led.fsa, rate);
  const planAlt = [];
  const refundAt = cap => { const x = altRefunds(rate, cap, af.leftStart, af.yearAlt100k.concat(planAlt), af.yearBfh); return x.refund100k + x.refundBfh; };
  let refundCur = refundAt(cur.taxable);

  // FIFO-Spitzen nach Abzug der Stücke des Vorschlags
  const heads = fifoQueues(lots).map(q => {
    let i = 0, rest = q[0].shares - (usedShares.get(q[0]) || 0);
    while (rest <= EPS && ++i < q.length) rest = q[i].shares - (usedShares.get(q[i]) || 0);
    return { lots: q, i, left: round8(rest), price: (result.latest.get(q[0].security) || [])[1] };
  }).filter(h => h.price > 0 && h.i < h.lots.length);
  const rawOf = h => {
    const lot = h.lots[h.i];
    return lot.alt && lot.alt.pre2009 ? gainParts(lot, h.price, FUND_TYPES[fundTypeOf(settings, secOf(lot))]) : null;
  };

  const rows = [];
  let rem = left;
  while (rem >= 0.01) {
    let best = null, bp = null;
    for (const h of heads) {
      if (h.i >= h.lots.length) continue;
      const gp = rawOf(h);
      if (gp && gp.raw > 0 && gp.taxable > 0 && (!bp || gp.raw > bp.raw)) { best = h; bp = gp; }
    }
    if (!best) break;
    const lot = best.lots[best.i], b = bankOf.get(lot.depot);
    const n = Math.min(best.left, floor8(rem / bp.taxable));
    if (n <= 0) break;
    const raw = round2(n * bp.raw), used = round2(n * bp.taxable); // used = Gewinn nach Teilfreistellung = Verbrauch des Freibetrags
    planned.get(b.key).push({ kind: 'sonst', amount: n * bp.taxable });
    planAlt.push({ amount: used });
    const next = taxOf(posOf(), led.fsa, rate), refundNext = refundAt(next.taxable);
    const bankTax = round2(Math.max(0, next.tax - cur.tax));
    rows.push({ lot, bank: b.key, shares: n, price: best.price, gross: round2(n * best.price), raw, used, bankTax,
      refund: round2(Math.min(bankTax, Math.max(0, refundNext - refundCur))) });
    cur = next; refundCur = refundNext;
    rem = round2(rem - used);
    if (!advanceHead(best, n)) break; // Lot nicht verbraucht: Freibetrag ist gefüllt
  }
  const sum = k => round2(rows.reduce((s, r) => s + r[k], 0));
  return { left, rows, harvested: sum('raw'), used: sum('used'), bankTax: sum('bankTax'), refund: sum('refund'),
    hint: rows.length ? ALT_HINT : 'Keine Fonds-Lots von vor 2009 mit Gewinn an der FIFO-Spitze.', banks };
}

// Abschnitt „Grundfreibetrag nutzen (Günstigerprüfung)“: nach dem FSA-Vorschlag `alloc` und „Altbestand-Freibetrag nutzen“
// `altAlloc` (deren Stücke sind verbraucht, ihre Gewinne stehen schon im Jahr der Bank) weitere Gewinne realisieren, bis das
// übrige zu versteuernde Einkommen (settings.zve[year]) und die Kapitalerträge der Veranlagung K den Grundfreibetrag erreichen.
// Nach Tarif kosten sie dann nichts; die Bank zieht trotzdem ab, zurück über die Günstigerprüfung (refund = bankTax).
// Gefüllt wird über K selbst (Binärsuche je Schritt auf dem 1e-8-Raster): Verlusttöpfe, Sparerpauschbetrag und
// Altbestand-Freibetrag machen K stückweise linear in der Stückzahl. Ohne Eingabe oder ohne Tarif: null.
const GRUND_HINT = 'Die Bank behält Steuer ein; sie kommt mit dem Steuerbescheid zurück, wenn du die Günstigerprüfung beantragst (Anlage KAP, Zeile 4). Bis dahin fehlt das Geld. Ordergebühren und Spread beachten.';
function optimizeGrundfreibetrag(result, data, settings, year, alloc, altAlloc) {
  const zvE = (settings.zve || {})[year], tj = tarifJahr(year);
  if (typeof zvE !== 'number' || !Number.isFinite(zvE) || !tj) return null;
  const led = ledger(result, data, settings, year), rate = led.rate, fsa = led.fsa;
  const af = altFreibetrag(result, data, settings, year, led);
  const bankOf = new Map(led.banks.flatMap(b => b.depots.map(d => [d, b])));
  const banks = led.banks.map(b => ({ key: b.key, label: b.label }));
  const secOf = lot => secByUuid(data, lot.security);

  // Stücke und Gewinne der Vorschläge davor
  const planned = new Map(led.banks.map(b => [b.key, []])), usedShares = new Map(), planAlt = [];
  const take = (lot, shares, ev) => {
    usedShares.set(lot, (usedShares.get(lot) || 0) + shares);
    const b = bankOf.get(lot.depot);
    if (b) planned.get(b.key).push(ev);
  };
  for (const r of (alloc && alloc.rows) || []) take(r.lot, r.shares, { kind: potKind(settings, secOf(r.lot)), amount: r.gainTaxable });
  for (const r of (altAlloc && altAlloc.rows) || []) { take(r.lot, r.shares, { kind: 'sonst', amount: r.used }); planAlt.push({ amount: r.used }); }

  // positiveEff je Bank mit den geplanten Ereignissen (ein „genutzt“-Override bleibt Sockel, wie im Planer), K wie kapErtraege
  const basePos = new Map(led.banks.map(b => [b.key, netYear(b.potsStart, b.eventsYear, EXACT).positive]));
  const posOf = extra => Object.fromEntries(led.banks.map(b => {
    const evs = b.eventsYear.concat(planned.get(b.key), extra && extra.bank === b.key ? [extra.ev] : []);
    return [b.key, b.positiveEff + netYear(b.potsStart, evs, EXACT).positive - basePos.get(b.key)];
  }));
  const Kof = pos => {
    const a = altRefunds(rate, taxOf(pos, fsa, rate, EXACT).taxable, af.leftStart, af.yearAlt100k.concat(planAlt), af.yearBfh);
    return Math.max(0, Object.values(pos).reduce((s, v) => s + v, 0) - led.spb - a.base100k - a.baseBfh);
  };
  let pos = posOf(), cur = taxOf(pos, fsa, rate, EXACT);
  const K0 = Kof(pos), gfb = LAW.tarif.values[tj.year].gfb * (settings.veranlagung === 'joint' ? 2 : 1);
  const room = round2(Math.max(0, gfb - zvE - K0)), target = K0 + room;
  // Fonds-Lots vor 2009 gehören zum Altbestand-Abschnitt, solange dort Freibetrag frei ist (wie optimizeAllowance)
  const altFree = af.left - planAlt.reduce((s, x) => s + x.amount, 0) >= 0.01;

  // FIFO-Spitzen nach Abzug der Stücke der Vorschläge
  const lots = (result.lots || []).filter(l => bankOf.has(l.depot));
  const heads = fifoQueues(lots).map(q => {
    let i = 0, rest = q[0].shares - (usedShares.get(q[0]) || 0);
    while (rest <= EPS && ++i < q.length) rest = q[i].shares - (usedShares.get(q[i]) || 0);
    return { lots: q, i, left: round8(rest), price: (result.latest.get(q[0].security) || [])[1] };
  }).filter(h => h.price > 0 && h.i < h.lots.length);

  const rows = [];
  let Kcur = K0;
  while (room >= 0.01 && Kcur < target - 1e-9) {
    let best = null, bestGain = 0;
    for (const h of heads) {
      if (h.i >= h.lots.length) continue;
      const lot = h.lots[h.i];
      if (altFree && lot.alt && lot.alt.pre2009) continue; // blockiert die Queue (FIFO)
      const gain = taxableGainPerShare(lot, h.price, settings, data);
      if (gain !== null && gain > bestGain) { best = h; bestGain = gain; }
    }
    if (!best) break;
    const lot = best.lots[best.i], b = bankOf.get(lot.depot), kind = potKind(settings, secOf(lot));
    const ev = n => ({ year, date: '', owner: lot.depot, kind, amount: n * bestGain });
    const ok = n => Kof(posOf({ bank: b.key, ev: ev(n) })) <= target + 1e-9;
    const whole = ok(best.left);
    let n = best.left;
    if (!whole) { // größte Stückzahl, bei der K das Ziel nicht übersteigt
      let lo = 0, hi = Math.round(best.left * 1e8);
      while (hi - lo > 1) { const m = Math.floor((lo + hi) / 2); if (ok(m / 1e8)) lo = m; else hi = m; }
      n = lo / 1e8;
    }
    if (n <= 0) break;
    planned.get(b.key).push(ev(n));
    pos = posOf();
    const next = taxOf(pos, fsa, rate, EXACT), bankTax = round2(next.tax - cur.tax);
    rows.push({ bank: b.key, lot, shares: n, price: best.price, gross: round2(n * best.price), gainTaxable: round2(n * bestGain), bankTax, refund: bankTax });
    cur = next; Kcur = Kof(pos);
    if (!whole || !advanceHead(best, n)) break; // Lot nicht verbraucht: Raum ist gefüllt
  }
  const sum = k => round2(rows.reduce((s, r) => s + r[k], 0));
  const hint = room < 0.01 ? 'Kein Raum unter dem Grundfreibetrag: übriges Einkommen und Kapitalerträge erreichen ihn schon.'
    : rows.length ? GRUND_HINT : 'Keine Lots mit steuerpflichtigem Gewinn an der FIFO-Spitze.';
  return { zvE, K: round2(K0), gfb, room, rows, harvested: sum('gainTaxable'), bankTax: sum('bankTax'), refund: sum('refund'), hint, tarifHint: tj.hint, banks };
}

// Dezember-Effekt (§ 18 Abs. 2 InvStG): Verkauf + Rückkauf im Monat m → die zurückgekauften Anteile tragen nur (13 − m)/12 der
// Vorabpauschale des laufenden Jahres. Sie fließt am ersten Werktag des Folgejahres zu, also bleibt dort mehr Freistellungsauftrag frei.
// rows: [{ lot, shares }] (Zeilen der Vorschläge). Rechnet mit der Prognose je Lot aus replay, keine eigene Formel.
function decemberEffect(result, data, settings, year, rows, today) {
  const lots = new Map((result.vpForecastLots || []).map(f => [f.lotId, f]));
  if (!(result.vpForecast || []).length || !lots.size) return { months: [] };
  const shares = new Map();
  for (const r of rows || []) if (r.lot && lots.has(r.lot.id)) shares.set(r.lot.id, (shares.get(r.lot.id) || 0) + r.shares);
  const vpBefore = round2(result.vpForecast.reduce((s, r) => s + r.vp, 0));
  const taxableByDepot = {};
  for (const r of result.vpForecast) taxableByDepot[r.depot] = (taxableByDepot[r.depot] || 0) + r.taxable;
  // Die vorgeschlagenen Verkäufe gehören zum laufenden Jahr: ihre Gewinne verbrauchen Verlusttöpfe, die dann im Folgejahr fehlen
  const sold = [];
  for (const r of rows || []) {
    const g = r.gainTaxable != null ? r.gainTaxable : (gp => gp === null ? null : gp * r.shares)(taxableGainPerShare(r.lot, r.price, settings, data));
    if (g === null || !Number.isFinite(g)) continue;
    sold.push({ year, date: today, owner: r.lot.depot, kind: potKind(settings, secByUuid(data, r.lot.security)), amount: round2(g) });
  }
  const planned = { ...result, income: [...(result.income || []), ...sold] };
  const base = ledgerNextYear(planned, data, settings, year);
  const start = +today.slice(0, 4) === year ? +today.slice(5, 7) : 1;
  const months = [];
  for (let m = start; m <= 12; m++) {
    let gross = 0, taxable = 0;
    const redByDepot = {};
    for (const [id, n] of shares) {
      const f = lots.get(id), red = Math.max(0, f.vpPS - f.vpFullPS * (13 - m) / 12) * n;
      gross += red; taxable += red * (1 - f.tfs);
      redByDepot[f.depot] = (redByDepot[f.depot] || 0) + red * (1 - f.tfs);
    }
    const vpForecast = Object.entries(taxableByDepot).map(([depot, t]) => ({ depot, taxable: round2(Math.max(0, t - (redByDepot[depot] || 0))) }));
    const after = ledgerNextYear({ ...planned, vpForecast }, data, settings, year);
    months.push({ month: m, vpBefore, vpAfter: round2(vpBefore - gross), taxableReduction: round2(taxable),
      taxSaved: round2(Math.max(0, base.taxAfter - after.taxAfter)),
      next: { pooled: base.pooled, remainingBefore: base.remaining, remainingAfter: after.remaining,
        banks: base.banks.map(b => ({ key: b.key, label: b.label, before: b.fsaLeft, after: (after.banks.find(x => x.key === b.key) || {}).fsaLeft })) } });
  }
  return { months };
}
