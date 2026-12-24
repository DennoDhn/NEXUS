// Interpretation and export of measured data. Statements name their basis; nothing is invented.
let ouis, ble;
export function loadVendors(v) { ouis = new Map(); for (const l of v.oui.split('\n')) { const [n, list] = l.split('\t'); for (const o of list.split(' ')) ouis.set(o, n); } ble = v.ble; }
export function vendor(mac) {
  if (parseInt(mac.slice(1, 2), 16) & 2) return { name: 'Zufällige Adresse', random: true };
  const k = mac.replaceAll(':', '').toUpperCase();
  return { name: ouis?.get(k.slice(0, 9)) ?? ouis?.get(k.slice(0, 7)) ?? ouis?.get(k.slice(0, 6)) ?? null };
}
export const company = c => c < 0 ? null : ble?.[c] ?? `Firmenkennung ${c.toString(16).padStart(4, '0')}`;
const has = (m, n) => (m >>> n & 1) === 1;
export function security(a) {
  if (!a.rsn && !a.wpa1) return a.privacy ? { text: 'WEP (gebrochen)', level: 2 } : has(a.akm, 18) ? { text: 'Offen mit OWE', level: 0 } : { text: 'Offen, unverschlüsselt', level: 2 };
  const sae = has(a.akm, 8) || has(a.akm, 24), psk = has(a.akm, 2) || has(a.akm, 6) || has(a.akm, 4), ent = has(a.akm, 1) || has(a.akm, 5) || has(a.akm, 3) || has(a.akm, 12), owe = has(a.akm, 18);
  if (!a.rsn) return { text: 'WPA (veraltet)', level: 2 };
  const text = owe ? 'OWE' : sae && psk ? 'WPA2/WPA3' : sae ? 'WPA3' : ent ? 'Enterprise' : psk ? 'WPA2' : 'RSN, Typ unbekannt';
  return a.wpa1 ? { text: text + ' + altes WPA', level: 1 } : { text, level: 0 };
}
export function camera(d) {
  const why = [];
  const maker = [d.vendor, d.mfr, d.model, d.dev].filter(Boolean).join(' ');
  if (/hikvision|dahua|reolink|axis communications|amcrest|foscam|ezviz|imou|arlo|wyze|hanwha|uniview|instar|mobotix|vivotek/i.test(maker)) why.push('Hersteller baut vor allem Kameras');
  if (/ip.?cam|camera|kamera/i.test(`${d.model} ${d.dev}`)) why.push('Gerät nennt sich selbst Kamera');
  if (d.ports?.some(p => p === 554 || p === 8554)) why.push('Videodienst (RTSP) erreichbar');
  return why;
}
/** Latest state per device plus how often it was seen. */
export function summarize(rows) {
  const maps = { ap: new Map(), bt: new Map(), host: new Map() }, key = { ap: 'bssid', bt: 'addr', host: 'mac' };
  for (const r of rows) { const k = key[r.data.t]; if (!k) continue; const m = maps[r.data.t], o = m.get(r.data[k]); m.set(r.data[k], { ...r.data, first: o?.first ?? r.at, last: r.at, seen: (o?.seen ?? 0) + 1 }); }
  return Object.fromEntries(Object.entries(maps).map(([k, m]) => [k, [...m.values()]]));
}
const PRIVATE = new Set(['ssid', 'name', 'dev']);
export function buildExport(rows, { shared, app }) {
  const names = new Map(), alias = (kind, v) => { const k = kind + v; if (!names.has(k)) names.set(k, `${kind}-${names.size + 1}`); return names.get(k); };
  const clean = d => {
    const o = {};
    for (const [k, v] of Object.entries(d)) {
      if (/^(bssid|addr|mac)$/.test(k)) { o[k] = shared ? alias('Geraet', v) : v; o.vendor = vendor(v).name; if (k !== 'mac' || !shared) o.address_random = !!vendor(v).random; }
      else if (k === 'ssid') o[k] = shared && v ? alias('Netz', v) : v;
      else if (shared && PRIVATE.has(k)) { if (v) o[k + '_present'] = true; }
      else o[k] = v;
    }
    if (d.t === 'ap') o.security = security(d).text;
    if (d.t === 'bt') o.company_name = company(d.company);
    return o;
  };
  return {
    format: 'nexus-export', version: 1, app, created: new Date().toISOString(), pseudonymised: !!shared,
    task: 'Werte diese Messdaten einer eigenen Umgebung aus. Trenne strikt: 1. gemessene Fakten mit Beleg (Feld und Wert), 2. Schlussfolgerungen mit Begründung, 3. offene Fragen. Rate keine Gerätetypen. Schließe mit höchstens fünf konkreten Empfehlungen, die wichtigste zuerst.',
    notes: { source: 'M5StickC Plus, nur 2,4 GHz. Empfangspegel in dBm als [min, Mittel, max]. Fehlende Geräte sind kein Beweis für Abwesenheit.', akm: 'Bitmaske der RSN-AKM-Typen: 2=PSK, 8=SAE, 18=OWE, 1/5=802.1X', times: 'at = Ankunft auf dem iPhone, Millisekunden seit 1970', types: 'ap = WLAN-Zugang, bt = Bluetooth-Gerät, host = Gerät im eigenen Netz, all_begin/all_end = Beginn und Ende einer Gesamtanalyse (complete=0: abgebrochen), heap/heap_load = freier Speicher des Sticks, coex/through/soak/loss = Messungen der Verbindung' },
    records: rows.map(r => ({ session: shared ? alias('Lauf', r.session) : r.session, seq: r.seq, at: r.at, ...clean(r.data) })),
  };
}
