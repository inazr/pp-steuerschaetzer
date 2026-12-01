// Hinweis bei Einlieferung / ungepaartem Übertrag ohne Wert
let n = 0;
const tx = (date, type, depot, shares, amount, extra = {}) => ({ uuid: 'e' + (++n), date, type, depot, security: 'S', shares, amount, fees: 0, taxes: 0, ...extra });
const SECS = [{ uuid: 'S', name: 'ETF', isin: 'IE00TEST0001', currency: 'EUR' }, { uuid: 'T', name: 'Siemens AG', isin: 'DE0007236101', currency: 'EUR' }];
const P = [['2025-01-02', 100]];
const mk = txs => ({ securities: SECS, portfolios: [{ uuid: 'A', name: 'Depot A', accountUuid: 'k' }, { uuid: 'B', name: 'Depot B', accountUuid: 'k' }],
  accounts: [], interest: [], txs, dividends: [], prices: new Map([['S', P], ['T', P]]), warnings: [] });
const SET = { veranlagung: 'single', kirchensteuer: false, bundesland: 'default', fundTypes: {}, depots: null };

export default ({ g, check }) => {
  const w = (txs, set = SET) => g('replay')(mk(txs), set, '2025-06-01').warnings;
  const HEAD = 'Einlieferung ohne Wert am 03.02.2025: ETF in Depot A – Einstand 0 €, Gewinn und Steuer fallen zu hoch aus. Einstandswert in Portfolio Performance eintragen.';
  let ws = w([tx('2025-02-03', 'DELIVERY_INBOUND', 'A', 10, 0)]);
  check('D1: delivery at 0 € warns', ws.includes(HEAD), ws);
  ws = w([tx('2025-02-03', 'DELIVERY_INBOUND', 'A', 10, 0, { security: 'T' })]);
  check('D2: single stock adds corporate-action note', ws.some(x => x.startsWith('Einlieferung ohne Wert am 03.02.2025: Siemens AG in Depot A')
    && x.endsWith(' Bei Kapitalmaßnahmen (z. B. Abspaltung, Gratisaktien) kann 0 € richtig sein (§ 20 Abs. 4a EStG).')), ws);
  check('D3: unselected depot stays silent', !w([tx('2025-02-03', 'DELIVERY_INBOUND', 'A', 10, 0)], { ...SET, depots: ['B'] }).some(x => x.includes('ohne Wert')));
  check('D4: delivery with value stays silent', !w([tx('2025-02-03', 'DELIVERY_INBOUND', 'A', 10, 500)]).some(x => x.includes('ohne Wert')));
  ws = w([tx('2025-02-03', 'TRANSFER_IN', 'A', 10, 0, { transferKey: 'x' })]);
  check('D5: unpaired transfer in at 0 € warns', ws.some(x => x.startsWith('Übertrag ohne Gegenbuchung und ohne Wert am 03.02.2025: ETF in Depot A – Einstand 0 €')), ws);
  ws = w([tx('2025-01-10', 'BUY', 'A', 10, 1000), tx('2025-02-03', 'TRANSFER_OUT', 'A', 10, 0, { transferKey: 'y' }), tx('2025-02-03', 'TRANSFER_IN', 'B', 10, 0, { transferKey: 'y' })]);
  check('D6: paired transfer stays silent', !ws.some(x => x.includes('ohne Wert')), ws);
};
