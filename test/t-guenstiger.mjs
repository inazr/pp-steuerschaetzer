// Günstigerprüfung je Jahr (§ 32d Abs. 6 EStG) und Einstellung zve
const data = { securities: [{ uuid: 'S', name: 'ETF', isin: 'IS', currency: 'EUR' }], portfolios: [{ uuid: 'A', name: 'A' }], accounts: [], interest: [], txs: [], dividends: [], prices: new Map(), warnings: [] };
const SET = { veranlagung: 'single', kirchensteuer: false, bundesland: 'default', genutzt: {}, fundTypes: { IS: 'sonstige' }, depots: ['A'], bankOf: {}, fsa: {}, vortrag: {}, zinsen: {}, altFb: {}, zve: { 2026: 10000 } };
const res = (income, veranlagung = []) => ({ lots: [], vpRows: [], income, veranlagung, vpForecast: [], errors: [], warnings: [], latest: new Map() });
const sale = amount => ({ year: 2026, date: '2026-06-01', owner: 'A', kind: 'sonst', amount });
const mem = obj => { const m = new Map([['pp-steuerschaetzer-v1', JSON.stringify(obj)]]); return { getItem: k => m.get(k) ?? null, setItem: (k, v) => m.set(k, v) }; };

export default ({ g, check, near }) => {
  const gp = (income, set = SET, ver) => g('guenstiger')(res(income, ver), data, set, 2026), J = JSON.stringify;
  let x = gp([sale(7000)]);
  check('G1: example 10 000 + 6 000', x.K === 6000 && x.flatKap === 1582.5 && x.tariffKap === 633 && x.saving === 949.5 && x.lohnt && x.tarifYear === 2026 && x.hint === '', x);
  x = gp([sale(7000)], { ...SET, zve: { 2026: 60000 } });
  check('G2: high income → no saving', x.saving === 0 && !x.lohnt && x.flat === 15815.5 && x.tariff === 16610, x);
  x = gp([sale(8000)], { ...SET, veranlagung: 'joint', zve: { 2026: 20000 } });
  check('G3: joint, splitting, SPB 2 000', x.K === 6000 && x.tariffKap === 190 && x.saving === 1392.5, x);
  x = gp([sale(7000)], { ...SET, kirchensteuer: true });
  check('G4: church tax on both routes', near(x.flatKap, 1679.71, 0.001) && near(x.tariffKap, 689.97, 0.001) && near(x.saving, 989.74, 0.001), x);
  x = gp([sale(7100)], SET, [{ kind: 'alt100k', year: 2026, depot: 'A', date: '2026-06-01', amount: 2100 }]);
  check('G5: Altbestand-Freibetrag not in K', x.base100k === 2100 && x.K === 4000, x);
  x = gp([sale(-3000)]);
  check('G6: loss → K 0', x.K === 0 && x.saving === 0 && !x.lohnt, x);
  check('G7: opt-in', gp([sale(7000)], { ...SET, zve: {} }) === null && gp([sale(7000)], { ...SET, zve: { 2025: 9000 } }) === null);
  x = gp([sale(6000)], { ...SET, zve: { 2026: 20000 } });
  check('G8: band crosses a tariff zone', x.K === 5000 && x.flatKap === 1318.75 && x.tariffKap === 1280 && x.saving === 38.75, x);
  const latest = Math.max(...Object.keys(g('LAW').tarif.values).map(Number));
  x = g('guenstigerCalc')(10000, 6000, 2030, SET);
  check('G9: missing tariff year → fallback + hint', x.tarifYear === latest && x.tarifStatus === 'A' && x.hint === `Tarif 2030 nicht hinterlegt – mit dem Tarif ${latest} gerechnet`, x);
  check('G10: before oldest tariff → null', g('guenstigerCalc')(10000, 6000, 2023, SET) === null);
  const ar = (cap, bfh) => g('altRefunds')(0.26375, cap, 100000, [{ amount: 2100 }], bfh);
  check('G11: altRefunds bases', ar(6100, 0).base100k === 2100 && ar(1000, 500).base100k === 1000 && ar(1000, 500).baseBfh === 0
    && ar(3000, 500).baseBfh === 500 && ar(2400, 500).baseBfh === 300, [ar(6100, 0), ar(1000, 500), ar(2400, 500)]);
  // Einstellung zve
  const load = g('loadSettings'), set = g('setZve');
  check('S1: default {}', J(load(mem({})).zve) === '{}');
  check('S2: invalid entries dropped', J(load(mem({ zve: { 2026: 9000, 2025: -1, 2024: 1e8, abc: 5, 2023: 'x', 2022: 0 } })).zve) === '{"2022":0,"2026":9000}');
  check('S3: set, clear, out of range keeps', J(set({}, 2026, 9000)) === '{"2026":9000}' && J(set({ 2026: 9000 }, 2026, null)) === '{}'
    && J(set({ 2026: 9000 }, 2026, 2e7)) === '{"2026":9000}' && J(set({}, 2026, -5)) === '{}');
  check('S4: non-object dropped', J(load(mem({ zve: [1] })).zve) === '{}');
};
