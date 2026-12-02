// „Grundfreibetrag nutzen“ (Günstigerprüfung): Gewinne realisieren, bis übriges Einkommen und Kapitalerträge den
// Grundfreibetrag erreichen. Fondstyp „sonstige“: Gewinn je Stück = Kurs − Einstand.
const sec = (uuid, isin, name) => ({ uuid, name, isin, currency: 'EUR' });
const data = { securities: [sec('S', 'IS', 'ETF'), sec('T', 'IT', 'Siemens AG')], portfolios: [{ uuid: 'A', name: 'A' }, { uuid: 'B', name: 'B' }], accounts: [], interest: [], txs: [], dividends: [], prices: new Map(), warnings: [] };
const SET = { veranlagung: 'single', kirchensteuer: false, bundesland: 'default', genutzt: {}, fundTypes: { IS: 'sonstige' }, depots: ['A'], bankOf: {}, fsa: {}, vortrag: {}, zinsen: {}, altFb: {}, zve: { 2026: 5000 } };
const lot = (id, shares, cost, extra = {}) => ({ id, depot: 'A', security: 'S', buyDate: '2024-01-02', shares, cost, vpCum: 0, divPS: {}, ...extra });
const lP = shares => lot(9, shares, 150, { buyDate: '2005-01-03', origCost: 100, alt: { price: 150, gainPS: 50, pre2009: true } }); // Kurs 200 → 50 je Stück
const res = (lots, price = 150, extra = {}) => ({ lots, vpRows: [], income: [], veranlagung: [], vpForecast: [], errors: [], warnings: [],
  latest: new Map([['S', ['2026-11-20', price]], ['T', ['2026-11-20', 150]]]), ...extra });
const run = (g, r, set = SET, alt) => {
  const a = g('optimizeAllowance')(r, data, set, 2026);
  return { a, x: g('optimizeGrundfreibetrag')(r, data, set, 2026, a, alt || g('optimizeAltFreibetrag')(r, data, set, 2026, a)) };
};
const brief = x => x && { room: x.room, harvested: x.harvested, bankTax: x.bankTax, hint: x.hint, rows: x.rows.map(r => [r.bank, r.lot.id, r.shares, r.gainTaxable, r.bankTax]) };

export default ({ g, check, near }) => {
  let { x } = run(g, res([lot(1, 400, 100)]));
  check('R1: fills exactly the room', x.room === 7348 && x.rows.length === 1 && near(x.rows[0].shares, 146.96, 1e-8) && near(x.rows[0].gainTaxable, 7348)
    && near(x.rows[0].bankTax, 1938.04, 0.011) && x.rows[0].refund === x.rows[0].bankTax && near(x.harvested, 7348) && near(x.refund, x.bankTax, 0.001), brief(x));
  check('R1: tariff stays 0 after the harvest', g('guenstigerCalc')(5000, 7348, 2026, SET).tariffKap === 0);

  ({ x } = run(g, res([{ ...lot(1, 100, 50), security: 'T', buyDate: '2005-01-03' }])));
  check('R2: Bestandsschutz blocks', x.rows.length === 0 && x.hint === 'Keine Lots mit steuerpflichtigem Gewinn an der FIFO-Spitze.', brief(x));

  ({ x } = run(g, res([lot(1, 100, 100)]), { ...SET, zve: { 2026: 0 } }));
  check('R3: shares of the FSA proposal not taken twice', x.rows.length === 1 && near(x.rows[0].shares, 80, 1e-8) && near(x.rows[0].gainTaxable, 4000), brief(x));

  ({ x } = run(g, res([lot(1, 400, 100)], 150, { income: [{ year: 2026, date: '2026-12-15', owner: 'A', kind: 'div', amount: 1500, expected: true }] })));
  check('R4: expected distributions shrink the room', x.room === 6848, brief(x));

  ({ x } = run(g, res([lot(1, 400, 100)]), { ...SET, zve: { 2026: 20000 } }));
  check('R5: no room', x.room === 0 && x.rows.length === 0 && x.hint === 'Kein Raum unter dem Grundfreibetrag: übriges Einkommen und Kapitalerträge erreichen ihn schon.', brief(x));

  check('R6: opt-in', run(g, res([lot(1, 400, 100)]), { ...SET, zve: { 2025: 5000 } }).x === null);

  ({ x } = run(g, res([lot(1, 400, 100)]), { ...SET, veranlagung: 'joint', zve: { 2026: 10000 } }));
  check('R7: joint doubles the Grundfreibetrag', x.room === 14696 && x.rows.length === 1 && near(x.rows[0].shares, 293.92, 1e-8), brief(x));

  ({ x } = run(g, res([lot(1, 100, 100), { ...lot(2, 100, 60), depot: 'B' }]), { ...SET, depots: ['A', 'B'], fsa: { A: 1000, B: 0 }, zve: { 2026: 0 } }));
  check('R8: room shared across banks, best gain first', x.rows.length === 2 && x.rows[0].bank === 'B' && near(x.rows[0].shares, 100, 1e-8) && near(x.rows[0].gainTaxable, 9000)
    && near(x.rows[0].bankTax, 2373.75, 0.011) && x.rows[1].bank === 'A' && near(x.rows[1].shares, 66.96, 1e-8) && near(x.rows[1].gainTaxable, 3348) && near(x.rows[1].bankTax, 883.04, 0.011), brief(x));

  let a;
  ({ a, x } = run(g, res([lot(1, 400, 100)]), { ...SET, genutzt: { '2026|A': 1000 }, vortrag: { '2026|A': { aktien: null, allg: 2000 } } }));
  check('R9: leftover loss pot is filled first', a.rows.length === 0 && x.room === 7348 && near(x.harvested, 9348) && near(x.bankTax, 1938.04, 0.011), brief(x));

  ({ x } = run(g, res([lP(100)], 200), SET, { rows: [] }));
  check('R10: pre-2009 lot skipped while the Altbestand-Freibetrag has room', x.rows.length === 0, brief(x));
  ({ x } = run(g, res([lP(100)], 200), { ...SET, altFb: { '2026|A': 0 } }));
  check('R10: pre-2009 lot eligible once the Altbestand-Freibetrag is used up', x.rows.length === 1 && x.rows[0].lot.id === 9 && near(x.rows[0].shares, 80, 1e-8) && near(x.rows[0].gainTaxable, 4000), brief(x));
  // Verkaufsplanung: Änderung der Erstattung über die Günstigerprüfung, nie im Netto
  const plan = (r, set, target) => g('planNetSale')(r, data, set, 2026, target);
  let p = plan(res([lot(1, 400, 100)]), SET, 10000);
  check('P1: refund mirrors the bank tax inside the 0 % band', near(p.refundGuenstiger, p.tax, 0.02) && p.refundGuenstiger > 600, [p.refundGuenstiger, p.tax]);
  const p0 = plan(res([lot(1, 400, 100)]), { ...SET, zve: {} }, 10000);
  check('P2: no input → null', p0.refundGuenstiger === null, p0.refundGuenstiger);
  check('P3: net and rows unchanged by the input', p.net === p0.net && p.rows.length === p0.rows.length, [p.net, p0.net]);
  p = plan(res([lot(1, 100, 200)], 150, { income: [{ year: 2026, date: '2026-06-01', owner: 'A', kind: 'sonst', amount: 6000 }] }), SET, 1500);
  check('P4: a loss lowers the refund', p.refundGuenstiger < 0 && near(p.refundGuenstiger, p.tax, 0.02), [p.refundGuenstiger, p.tax]);
  // Review I1: ein eingetippter genutzter Betrag bleibt Sockel; die Plan-Gewinne zählen voll für K (wie im Planer selbst)
  for (const used of [500, 1000]) {
    p = plan(res([lot(1, 400, 100)]), { ...SET, genutzt: { '2026|A': used } }, 10000);
    check(`P5: typed genutzt ${used} keeps the refund equal to the bank tax in the 0 % band`, p.tax > 600 && near(p.refundGuenstiger, p.tax, 0.02), [p.refundGuenstiger, p.tax]);
  }
};
