// Einstellungen im Browser speichern. Nie Buchungen, Kurse oder Lots – nur Steuer-Einstellungen, Fondstypen je ISIN,
// abgewählte Depots (nur UUIDs) und Bankzuordnung, Freistellungsaufträge und Überschreibungen je Bank.
const STORE_KEY = 'pp-steuerschaetzer-v1';
const SETTINGS_KEYS = ['veranlagung', 'kirchensteuer', 'bundesland', 'genutzt', 'fundTypes', 'gebuehrFix', 'gebuehrProz', 'depotsOff', 'bankOf', 'fsa', 'vortrag', 'zinsen', 'altFb', 'basiszins', 'zve', 'settingsVersion'];
const defaultSettings = () => ({ veranlagung: 'single', kirchensteuer: false, bundesland: 'default', genutzt: {}, fundTypes: {}, gebuehrFix: 0, gebuehrProz: 0, depotsOff: [], bankOf: {}, fsa: {}, vortrag: {}, zinsen: {}, altFb: {}, basiszins: {}, zve: {} });
const isObj = v => !!v && typeof v === 'object' && !Array.isArray(v);

function loadSettings(storage) {
  const s = defaultSettings();
  try {
    const raw = JSON.parse(storage.getItem(STORE_KEY) || '{}');
    for (const k of SETTINGS_KEYS) if (k in raw) s[k] = raw[k];
  } catch { /* defekter Speicher: Standardwerte */ }
  // Einfache Werte prüfen: ein beschädigter Speicher darf nicht zu NaN in der Rechnung führen
  if (s.veranlagung !== 'joint') s.veranlagung = 'single';
  if (!['default', 'bayern', 'baden_wuerttemberg'].includes(s.bundesland)) s.bundesland = 'default';
  s.kirchensteuer = s.kirchensteuer === true;
  for (const k of ['gebuehrFix', 'gebuehrProz']) if (!(typeof s[k] === 'number' && Number.isFinite(s[k]) && s[k] >= 0)) s[k] = 0;
  if (!isObj(s.fundTypes)) s.fundTypes = {};
  // bis 0.2 eine Zahl ohne Jahr, bis 0.3 Schlüssel `Jahr|Depots`: keiner Bank zuordenbar, verwerfen
  if (!isObj(s.genutzt) || !(s.settingsVersion >= 4)) s.genutzt = {};
  s.settingsVersion = 4;
  for (const k of ['bankOf', 'fsa', 'vortrag', 'zinsen', 'altFb', 'basiszins', 'zve']) if (!isObj(s[k])) s[k] = {};
  // Eigener Basiszins: nur Jahre ab 2018 ohne veröffentlichten Wert, Anteil in [−5 %; 10 %]
  s.basiszins = Object.fromEntries(Object.entries(s.basiszins).filter(([y, v]) => /^\d{4}$/.test(y) && +y >= 2018
    && !(y in LAW.basiszins.values) && typeof v === 'number' && Number.isFinite(v) && v >= BZ_MIN && v <= BZ_MAX));
  // Übriges zu versteuerndes Einkommen je Jahr (Günstigerprüfung): Euro in [0; ZVE_MAX]
  s.zve = Object.fromEntries(Object.entries(s.zve).filter(([y, v]) => /^\d{4}$/.test(y) && validZve(v)));
  // altFb bis 0.5-Entwurf ohne Jahr (nur Depots): nicht datierbar, verwerfen
  s.altFb = Object.fromEntries(Object.entries(s.altFb).filter(([k]) => /^\d{4}\|/.test(k)));
  s.depotsOff = Array.isArray(s.depotsOff) ? s.depotsOff.filter(u => typeof u === 'string') : [];
  return s;
}
function saveSettings(storage, s) {
  try { storage.setItem(STORE_KEY, JSON.stringify(Object.fromEntries(SETTINGS_KEYS.map(k => [k, s[k]])))); }
  catch { /* privater Modus / voll: nicht speichern */ }
}

// Neues Objekt mit Jahreswert je Bank (`Jahr|bankKey`, für genutzt); null löscht.
// Einträge anderer Jahre fallen weg, damit der Speicher nicht wächst.
function setYearBank(obj, year, bankKey, value) {
  const out = {};
  for (const [k, v] of Object.entries(obj || {})) if (k.startsWith(year + '|')) out[k] = v;
  if (value === null) delete out[`${year}|${bankKey}`]; else out[`${year}|${bankKey}`] = value;
  return out;
}
// Vortrag zum 1.1. je Feld ('aktien' | 'allg'): gespeichert wird nur, was eingetippt ist (sonst null = berechnet);
// ohne eingetipptes Feld fällt der Eintrag weg. Alle anderen Jahre bleiben (Einträge früherer Jahre wirken auf die Fortschreibung).
function setVortragField(obj, year, bankKey, field, value) {
  const cur = (obj || {})[`${year}|${bankKey}`], e = { aktien: null, allg: null };
  for (const f of ['aktien', 'allg']) if (cur && typeof cur[f] === 'number') e[f] = cur[f];
  e[field] = value;
  return setKey(obj, `${year}|${bankKey}`, e.aktien === null && e.allg === null ? null : e);
}
// Neues Objekt mit Eintrag je Schlüssel (fsa, bankOf, zinsen); null löscht.
function setKey(obj, key, value) {
  const out = { ...(obj || {}) };
  if (value === null) delete out[key]; else out[key] = value;
  return out;
}

// Eigener Basiszins je Jahr aus einer Eingabe in Prozent („2,75“ → 0,0275). Leer löscht das Jahr; nicht lesbare Werte
// oder Werte außerhalb von −5 % … 10 % ändern nichts (das Feld zeigt nach dem Neuzeichnen wieder den gespeicherten Wert).
const BZ_MIN = -0.05, BZ_MAX = 0.10;
function setBasiszins(obj, year, text) {
  const t = String(text ?? '').trim();
  if (t === '') return setKey(obj, String(year), null);
  const v = round8(Number(t.replace(',', '.')) / 100);
  return Number.isFinite(v) && v >= BZ_MIN && v <= BZ_MAX ? setKey(obj, String(year), v) : { ...(obj || {}) };
}

// Übriges zu versteuerndes Einkommen eines Jahres (Günstigerprüfung): null löscht das Jahr; Werte außerhalb 0 … ZVE_MAX
// ändern nichts (das Feld zeigt nach dem Neuzeichnen wieder den gespeicherten Wert).
const ZVE_MAX = 10000000;
const validZve = v => typeof v === 'number' && Number.isFinite(v) && v >= 0 && v <= ZVE_MAX;
function setZve(obj, year, value) {
  if (value === null) return setKey(obj, String(year), null);
  return validZve(value) ? setKey(obj, String(year), round2(value)) : { ...(obj || {}) };
}

// Bank-Zuordnung (bankOf) ohne Ketten: Ziele sind immer Gründer. Wird X einer Bank T zugeordnet, folgen alle, die
// X zugeordnet waren, mit zu T; „eigene Bank“ (null oder X selbst) löscht nur den Eintrag von X.
// Zur Auswahl stehen nur Banken der aktuellen Ansicht, T ist also Gründer: ein Eintrag von T ist veraltet (zeigt auf ein
// Depot, das hier keine Bank gründet, s. founder() in bankMembers) und fällt weg – sonst wanderte T später ab, ohne X.
function assignBank(bankOf, member, target) {
  if (!target || target === member) return setKey(bankOf, member, null);
  const out = {};
  for (const [k, v] of Object.entries(bankOf || {})) out[k] = v === member ? target : v;
  delete out[target];
  out[member] = target;
  return out;
}

// Depotauswahl: gespeichert werden die abgewählten UUIDs, damit neue Depots automatisch an sind
function selectedDepots(settings, fileUuids) {
  const off = new Set(settings.depotsOff || []), on = fileUuids.filter(u => !off.has(u));
  return on.length ? on : [...fileUuids];
}
// Abgewählte dieser Datei plus gespeicherte UUIDs anderer Dateien
function nextDepotsOff(settings, fileUuids, checked) {
  const inFile = new Set(fileUuids), on = new Set(checked);
  return [...(settings.depotsOff || []).filter(u => !inFile.has(u)), ...fileUuids.filter(u => !on.has(u))];
}

// Geratene Fondstypen der übergebenen Wertpapiere als explizite Wahl übernehmen; vorhandene Wahl bleibt
function confirmFundTypes(settings, secs) {
  const out = { ...(settings.fundTypes || {}) };
  for (const s of secs) if (fundTypeGuessed(settings, s)) out[s.isin || s.uuid] = guessFundType(s);
  return out;
}
