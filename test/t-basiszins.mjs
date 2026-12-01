// Eigener Basiszins für Jahre ohne veröffentlichten Wert
let n = 0;
const tx = (date, type, depot, shares, amount) => ({ uuid: 'b' + (++n), date, type, depot, security: 'S', shares, amount, fees: 0, taxes: 0 });
const P = [['2025-12-30', 100], ['2026-12-30', 110], ['2027-02-26', 112]];
const mk = () => ({ securities: [{ uuid: 'S', name: 'ETF', isin: 'IE00TEST0001', currency: 'EUR' }], portfolios: [{ uuid: 'A', name: 'Depot A', accountUuid: 'k' }],
  accounts: [], interest: [], txs: [tx('2025-06-02', 'BUY', 'A', 10, 1000)], dividends: [], prices: new Map([['S', P]]), warnings: [] });
const SET = { veranlagung: 'single', kirchensteuer: false, bundesland: 'default', fundTypes: {}, depots: null };
const mem = obj => { const m = new Map(obj ? [['pp-steuerschaetzer-v1', JSON.stringify(obj)]] : []); return { getItem: k => m.has(k) ? m.get(k) : null, setItem: (k, v) => m.set(k, v) }; };

export default ({ g, check, near }) => {
  const bzOf = g('basiszinsOf'), replay = g('replay'), J = JSON.stringify;
  check('B1: own value for unpublished year', J(bzOf({ basiszins: { 2027: 0.0275 } }, 2027)) === J({ value: 0.0275, own: true }));
  check('B1: published wins over own', J(bzOf({ basiszins: { 2026: 0.05 } }, 2026)) === J({ value: 0.032, own: false }));
  check('B1: nothing known → null', bzOf({}, 2027) === null && bzOf({ basiszins: {} }, 2027) === null);

  let r = replay(mk(), { ...SET, basiszins: { 2027: 0.025 } }, '2027-03-01');
  const f = r.vpForecast[0];
  check('B2: forecast with own rate', f && f.basiszins === 0.025 && f.basiszinsOwn === true && near(f.vp, 19.25), f);
  check('B2: nothing missing', J(r.basiszinsMissing) === '[]' && !r.warnings.some(w => w.includes('Kein Basiszins für 2027')), r.warnings);
  r = replay(mk(), SET, '2027-03-01');
  check('B3: missing year reported', J(r.basiszinsMissing) === '[2027]' && r.vpForecast.length === 0, r.basiszinsMissing);
  check('B3: hint points to the tab', r.warnings.some(w => w.includes('Kein Basiszins für 2027') && w.endsWith(' – im Reiter Vorabpauschale eintragen')), r.warnings);

  const bz = g('LAW').basiszins.values, keep = bz[2026];
  try {
    delete bz[2026];
    r = replay(mk(), { ...SET, basiszins: { 2026: 0.03 } }, '2027-03-01');
    const row = r.vpRows.find(x => x.year === 2026);
    check('B4: closed year uses own rate', row && row.basiszins === 0.03 && row.basiszinsOwn === true && near(row.vp, 21), row);
    check('B4: only 2027 still missing', J(r.basiszinsMissing) === '[2027]', r.basiszinsMissing);
  } finally { bz[2026] = keep; }

  const load = g('loadSettings');
  check('B5: default empty', J(load(mem()).basiszins) === '{}');
  check('B5: invalid and published years dropped', J(load(mem({ basiszins: { 2027: 0.0275, 2026: 0.05, 2017: 0.01, 2028: 0.5, abc: 0.01, 2029: 'x' } })).basiszins) === '{"2027":0.0275}');
  check('B5: non-object dropped', J(load(mem({ basiszins: [1] })).basiszins) === '{}');

  const set = g('setBasiszins');
  check('B6: comma decimal', J(set({}, 2027, '2,75')) === '{"2027":0.0275}');
  check('B6: negative', J(set({}, 2027, '-0,5')) === '{"2027":-0.005}');
  check('B6: empty clears', J(set({ 2027: 0.0275 }, 2027, '')) === '{}');
  check('B6: out of range keeps old', J(set({ 2027: 0.0275 }, 2027, '20')) === '{"2027":0.0275}');
  check('B6: garbage keeps old', J(set({}, 2027, 'abc')) === '{}');

  const rows = g('lawRows')({ veranlagung: 'single', kirchensteuer: false, bundesland: 'default', fundTypes: {}, basiszins: { 2027: 0.0275 } }, 2027);
  check('B7: own rate in law rows', rows.some(x => x.bereich === 'Basiszins' && x.wert === `2027: ${g('fmtPct')(0.0275)} (eigene Eingabe)` && x.status === 'A'), rows.slice(0, 3));
  check('B7: own rows sorted first (newest)', rows[0].wert.startsWith('2027:'), rows[0]);
  const pub = g('lawRows')({ veranlagung: 'single', kirchensteuer: false, bundesland: 'default', fundTypes: {}, basiszins: { 2026: 0.05 } }, 2026);
  check('B7: typed published year not listed', !pub.some(x => x.wert.includes('eigene Eingabe')));
};
