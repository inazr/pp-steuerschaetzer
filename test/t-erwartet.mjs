// Erwartete Ausschüttungen: Schätzung aus dem Vorjahr, Prognose, Reservierung
let n = 0;
const tx = (date, type, depot, shares, amount, security = 'S') => ({ uuid: 'x' + (++n), date, type, depot, security, shares, amount, fees: 0, taxes: 0 });
const div = (date, depots, gross, shares, security = 'S') => ({ uuid: 'v' + (++n), date, depots, security, gross, shares });
const SECS = [{ uuid: 'S', name: 'ETF', isin: 'IE00TEST0001', currency: 'EUR' }, { uuid: 'T', name: 'Siemens AG', isin: 'DE0007236101', currency: 'EUR' }];
const P = [['2025-12-30', 100], ['2026-11-30', 110]];
const mk = (txs, dividends) => ({ securities: SECS,
  portfolios: [{ uuid: 'A', name: 'Depot A', accountUuid: 'k' }, { uuid: 'B', name: 'Depot B', accountUuid: 'm' }, { uuid: 'C', name: 'Depot C', accountUuid: 'n' }],
  accounts: ['k', 'm', 'n'].map(u => ({ uuid: u, name: 'Konto ' + u, currency: 'EUR' })), interest: [], txs, dividends, prices: new Map([['S', P], ['T', P]]), warnings: [] });
const SET = { veranlagung: 'single', kirchensteuer: false, bundesland: 'default', fundTypes: {}, depots: ['A'], bankOf: {}, fsa: {}, genutzt: {}, vortrag: {}, zinsen: {}, altFb: {} };
const BUY = [tx('2024-06-03', 'BUY', 'A', 100, 9000)];
const Q25 = ['2025-03-20', '2025-06-19', '2025-09-18', '2025-12-18'].map(d => div(d, ['A'], 40, 100));   // 0,40 je Stück
const Q26 = ['2026-03-19', '2026-06-18', '2026-09-17'].map(d => div(d, ['A'], 50, 100));                 // 0,50 je Stück

export default ({ g, check, near }) => {
  const replay = g('replay'), J = JSON.stringify;
  const run = (txs, divs, today, set = SET) => replay(mk(txs, divs), set, today);
  const ED = r => r.expectedDivs || [];

  // E1: Quartalszahler, Dezember-Termin steht noch aus
  let r = run(BUY, [...Q25, ...Q26], '2026-12-01');
  const x = ED(r)[0] || {};
  check('E1: one expected payment', ED(r).length === 1, ED(r));
  check('E1: date and basis', x.date === '2026-12-18' && x.basisDate === '2025-12-18' && x.depot === 'A' && x.security === 'S', x);
  check('E1: last year per share × shares now', near(x.ps, 0.4, 1e-9) && x.shares === 100 && near(x.gross, 40) && near(x.taxable, 28) && x.tfs === 0.3 && x.incomeYear === 2026, x);
  check('E1: expected income event', J(r.expectedIncome) === J([{ year: 2026, date: '2026-12-18', owner: 'A', kind: 'div', amount: 28, expected: true }]), r.expectedIncome);
  check('E1: income stays factual', r.income.every(i => !i.expected), r.income);

  // E2: Prognose der Vorabpauschale: 224 Basisertrag, 150 gezahlt + 40 erwartet → 34 statt 74
  const f = r.vpForecast[0];
  check('E2: forecast lowered by expected distribution', f && near(f.vp, 34) && near(f.ausschuettungen, 190) && near(f.ausschuettungenErwartet, 40), f);
  check('E2: forecast per lot uses it too', near(r.vpForecastLots[0].vpPS, 0.34, 1e-9), r.vpForecastLots[0]);

  // E3: diesjährige Zahlung kam schon (13 Tage früher als im Vorjahr)
  r = run(BUY, [...Q25, ...Q26, div('2026-12-05', ['A'], 50, 100)], '2026-12-10');
  check('E3: payment already came a bit earlier → none expected', ED(r).length === 0 && !(r.vpForecast[0].ausschuettungenErwartet > 0), ED(r));

  // E4: verspätet – bis 20 Tage noch erwartet, danach nicht mehr
  const L25 = [...Q25.slice(0, 3), div('2025-11-20', ['A'], 40, 100)];
  r = run(BUY, [...L25, ...Q26], '2026-12-01');
  check('E4: late up to 20 days still expected', ED(r).length === 1 && ED(r)[0].date === '2026-11-20', ED(r));
  r = run(BUY, [...L25, ...Q26], '2026-12-15');
  check('E4: later than 20 days dropped', ED(r).length === 0, ED(r));

  // E5: Januar-Gutschrift (02.01.2026 für 2025) → erwartet am ersten Werktag 2027 (02.01.2027 ist ein Samstag)
  const J25 = [...Q25.slice(0, 3), div('2026-01-02', ['A'], 40, 100)];
  r = run(BUY, [...J25, ...Q26], '2026-12-01');
  check('E5: January credit expected on first working day next year', ED(r).length === 1 && ED(r)[0].date === '2027-01-04' && ED(r)[0].incomeYear === 2027, ED(r));
  check('E5: still lowers this year\'s forecast', near(r.vpForecast[0].ausschuettungenErwartet, 40), r.vpForecast[0]);

  // E6: zwei Banken buchen dieselbe Ausschüttung (ein Termin), Depot C ohne eigene Buchung
  const SET3 = { ...SET, depots: ['A', 'B', 'C'] };
  const T6 = [tx('2024-06-03', 'BUY', 'A', 100, 9000), tx('2024-06-03', 'BUY', 'B', 50, 4500), tx('2026-02-02', 'BUY', 'C', 10, 1000)];
  const D6 = [div('2025-12-18', ['A'], 40, 100), div('2025-12-19', ['B'], 21, 50)];
  r = run(T6, D6, '2026-12-01', SET3);
  const by = d => ED(r).find(e => e.depot === d) || {};
  check('E6: one entry per depot', ED(r).length === 3, ED(r));
  check('E6: own bank amount per depot', near(by('A').ps, 0.4, 1e-9) && near(by('A').taxable, 28) && near(by('B').ps, 0.42, 1e-9) && near(by('B').taxable, 14.7), [by('A'), by('B')]);
  check('E6: depot without own booking takes the smallest', near(by('C').ps, 0.4, 1e-9) && near(by('C').taxable, 2.8), by('C'));

  // E7: dieses Jahr gekauft, keine Vorjahreszahlung in der Datei
  r = run([tx('2026-02-02', 'BUY', 'A', 100, 9000)], Q26, '2026-12-01');
  check('E7: no history → nothing expected', ED(r).length === 0, ED(r));
  check('E7: hint names the fund', r.warnings.includes('ETF hat dieses Jahr ausgeschüttet, für das Vorjahr steht keine Ausschüttung in der Datei – für den Rest des Jahres ist nichts reserviert.'), r.warnings);

  // E10: Einzelaktie – reserviert, aber keine Vorabpauschale
  r = run([tx('2024-06-03', 'BUY', 'A', 10, 1000, 'T')], [div('2025-05-15', ['A'], 20, 10, 'T')], '2026-05-01');
  check('E10: single stock dividend expected', ED(r).length === 1 && ED(r)[0].security === 'T' && near(ED(r)[0].taxable, 20) && ED(r)[0].tfs === 0, ED(r));
  check('E10: no forecast row for a stock', !r.vpForecast.some(v => v.security === 'T'), r.vpForecast);

  // E11: dieses Jahr komplett verkauft
  r = run([...BUY, tx('2026-10-01', 'SELL', 'A', 100, 11000)], [...Q25, ...Q26], '2026-12-01');
  check('E11: sold out → nothing expected, no hint', ED(r).length === 0 && !r.warnings.some(w => w.includes('hat dieses Jahr ausgeschüttet')), ED(r));

  // E12: im Januar ist fast das ganze Vorjahresmuster erwartet
  r = run(BUY, Q25, '2026-01-10');
  check('E12: in January the whole pattern is expected', ED(r).length === 4, ED(r).map(e => e.date));

  // E13: Monatszahler – November kam (einen Tag früher), Dezember steht aus
  const M25 = Array.from({ length: 12 }, (_, i) => div(`2025-${String(i + 1).padStart(2, '0')}-15`, ['A'], 10, 100));
  const M26 = Array.from({ length: 11 }, (_, i) => div(`2026-${String(i + 1).padStart(2, '0')}-14`, ['A'], 10, 100));
  r = run(BUY, [...M25, ...M26], '2026-12-01');
  check('E13: monthly payer → only December', ED(r).length === 1 && ED(r)[0].date === '2026-12-15', ED(r).map(e => e.date));

  // E14: Jahrestag
  check('E14: anniversary', g('nextYearDate')('2025-12-18') === '2026-12-18' && g('nextYearDate')('2024-02-29') === '2025-02-28');

  // E15: withExpected hängt an und lässt das Ergebnis unverändert
  r = run(BUY, [...Q25, ...Q26], '2026-12-01');
  const n0 = r.income.length, w = g('withExpected')(r);
  check('E15: withExpected appends, keeps the original', w.income.length === n0 + r.expectedIncome.length && r.income.length === n0 && w.income.some(i => i.expected), w.income.length);
};
