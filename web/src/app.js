import { encode, encodeHold, parseIrFile, parsePronto, toIrFile, PROTOCOLS, keyInfo, sortKeys, powerVariants } from './ir.js';
import { checkBackup, behind, KINDS, counterpart } from './sync.js';
import { Courier, pairCode, rawKey, dbList } from './courier.js';
import * as store from './store.js';
import { Device } from './device.js';
import { vendor, company, security, assess, standard, camera, runs, collect, compare, channels, label, report, buildExport, loadVendors } from './data.js';
const APP = '__VERSION__', PACK = globalThis.NX_PACK ?? null;
if (globalThis.NX_VENDORS) loadVendors(globalThis.NX_VENDORS);
const local = location.hostname === '192.168.4.1' || globalThis.NX_STICK, canBle = !!navigator.bluetooth, KIND = local ? 's' : canBle ? 'b' : 'w';
const $ = s => document.querySelector(s);
/** All foreign text goes through text nodes, never through HTML. */
function h(tag, props, ...kids) {
  const e = document.createElement(tag);
  for (const [k, v] of Object.entries(props ?? {})) if (v === undefined) continue; else if (k.startsWith('on')) e.addEventListener(k.slice(2), v); else if (k in e && k !== 'list') e[k] = v; else e.setAttribute(k, v);
  e.append(...kids.flat(Infinity).filter(x => x !== null && x !== undefined && x !== false)); return e;
}
const btn = (text, onclick, cls = '', more = {}) => h('button', { onclick, className: cls, type: 'button', ...more }, text);
const card = (title, ...kids) => h('section', {}, h('h2', {}, title), kids), dim = (...t) => h('p', { className: 'dim' }, t), row = (...k) => h('div', { className: 'row' }, k);
const table = list => h('table', {}, list.filter(x => x && x[1] !== undefined && x[1] !== '' && x[1] !== null && x[1] !== false).map(([a, b]) => h('tr', {}, h('td', {}, a), h('td', {}, b))));
const shut = {}, fold = (key, title, ...kids) => h('details', { open: !!shut[key], ontoggle: e => { shut[key] = e.target.open; } }, h('summary', {}, title), kids);     // stays open when the page is drawn again
let toastTimer; function toast(t) { const e = $('#toast'); e.textContent = t; e.hidden = false; clearTimeout(toastTimer); toastTimer = setTimeout(() => e.hidden = true, 5000); }
const guard = fn => async (...a) => { try { await fn(...a); } catch (e) { toast(e.message || String(e)); } };
const time = t => new Date(t).toLocaleString('de-DE', { dateStyle: 'short', timeStyle: 'short' }), many = (n, one, more) => `${n} ${n === 1 ? one : more}`, DAY = 86400000;

let tab = 'start', page = null, rows = [], list = [], remotes = [], notes = new Map(), busy = null, step = null, found = {}, info = null, openRemote = null, editing = false, place = { self: { n: 0 }, seen: {} }, others = [], savedN = 0, frozen = false, partners = {}, sync = {}, disk = {}, profile = 2;
let scope = 'last', kind = 'ap', query = '', onlyOwn = false;
const isOk = d => !!d.key && partners[d.id] === d.key;                                // consent belongs to a key, not only to a name
const missing = () => behind(place, others), trusted = () => others.find(d => d.id !== place.self.id && isOk(d));
const unsaved = () => Math.max(0, place.self.n - Math.max(savedN, trusted()?.s?.[place.self.id] ?? 0));                // neither in a backup nor in the other browser
const toggles = {};
const courier = new Courier({ dev: new EventTarget(), store, app: APP, check: r => check(r), free: () => !busy, merged: async r => { await reload(); if (r.added || r.remotes || r.copies) toast(`Abgeglichen: ${r.added} Einträge und ${r.remotes + r.copies} Fernbedienungen oder Notizen übernommen`); } });
const dev = new Device({ bluetooth: !local, store: store.addRecords, me: async () => { const k = await courier.key(), { self } = await store.state(); return { id: self.id, kind: KIND, sec: k.sec, pub: rawKey(k.pub) }; },
  sticks: { get: async p => (await store.kvGet('sticks'))?.[p], add: async p => store.kvSet('sticks', { ...await store.kvGet('sticks'), [p]: Date.now() }) } });
courier.attach(dev);
globalThis.nx = { courier, dev, rows: () => rows, runs: () => list };                   // for tests and the browser console
const active = () => dev.state === 'on' && !busy;
dev.addEventListener('state', () => {
  if (dev.state === 'on') { if (busy && !dev.busy && dev.session !== busy.session) { busy.fail?.(new Error('Der Stick wurde neu gestartet. Die Messung ist unvollständig')); busy = null; }
    if (dev.busy && !busy) busy = { label: LABELS[dev.busy] ?? 'Messung', cmd: dev.busy, session: dev.session }; changed(); }       // the measurement went on while the phone was away
  soft();
});
dev.addEventListener('boot', () => store.kvSet('boots', Object.fromEntries(Object.entries(dev.boot).slice(-30))).catch(() => {}));
dev.addEventListener('storage-error', () => toast('Speichern fehlgeschlagen. Die Daten bleiben auf dem Stick, bis es klappt. Schließe den Browser ganz und öffne ihn neu. Hilft das nicht, prüfe den freien Speicher des iPhones.'));
const LABELS = { all: 'ALL-IN', wifi: 'WLAN', bt: 'Bluetooth', net: 'Heimnetz', batt: 'Akkumessung' }, STEPS = { wifi: 'WLAN', bt: 'Bluetooth', net: 'Heimnetz', names: 'Heimnetz, Gerätenamen' };
let drawTimer; const later = () => { clearTimeout(drawTimer); drawTimer = setTimeout(soft, 150); };
function setInfo(r) { info = { ...r.data, at: r.at }; store.kvSet('info', info).catch(() => {}); }
dev.addEventListener('record', e => {
  const r = e.detail, d = r.data; rows.push(r); changed();
  if (d.t === 'info') setInfo(r);
  if (d.t in { ap: 1, bt: 1, host: 1 }) found[d.t] = (found[d.t] ?? 0) + 1;
  if (d.t === 'batt' && d.state === 'unplug_now') toast('Jetzt USB-Kabel abziehen');
  if (d.t === 'ir' && d.rc) toast(`Infrarot fehlgeschlagen (Code ${d.rc})`);
  if (d.t === 'net' && d.error) toast(d.error === 'join_failed' ? `Anmeldung im Heimnetz fehlgeschlagen${{ 15: ': Passwort falsch', 201: ': Netz nicht gefunden', 202: ': Passwort falsch', 204: ': Passwort falsch', 205: ': Router hat abgelehnt' }[d.reason] ?? ''}` : 'Das Heimnetz geht nur über die Bluetooth-Verbindung');
  if (d.t === 'done') { list = runs(rows); if (d.cmd === busy?.cmd && r.session === dev.session) { const b = busy; busy = null; step = null; scope = LABELS[d.cmd] ? 'last' : scope; b.done?.(); } }
  later();
});
dev.addEventListener('live', guard(async e => {
  const d = e.detail.data;
  if (d.t === 'info') { setInfo(e.detail); later(); }
  if (d.t === 'step') { step = d; later(); }
  if (d.t === 'rest') toast(d.error ? 'Vor dem Ausschalten gesicherte Messungen ließen sich nicht lesen' : `${d.records} Einträge aus der Zeit vor dem Ausschalten übernommen${d.overwritten ? '. Ältere wurden vorher überschrieben' : ''}`);
  if (d.t === 'dbs') { others = dbList(d.list); await store.kvSet('others', others); later(); }          // the stick knows only id and number of changes of each database, no contents
}));
const bus = globalThis.BroadcastChannel && new BroadcastChannel('nexus'); let changeTimer;
function changed() { clearTimeout(changeTimer); changeTimer = setTimeout(guard(announce), 2000); }
async function announce() {
  place = await store.state(); bus?.postMessage(1); soft();
  if (sync.on || busy) { changed(); return; }
  if (dev.state !== 'on') return;
  sync = { on: true };
  try { const r = await courier.run(); sync = { at: Date.now(), ...r }; }
  catch (e) { sync = { error: e.message === 'busy' || dev.state !== 'on' ? '' : e.message }; if (e.message === 'busy') changed(); }
  place = await store.state(); soft();
}
if (bus) bus.onmessage = () => { clearTimeout(drawTimer); drawTimer = setTimeout(guard(async () => { if (!editing) await reload(); }), 300); };
async function run(cmd, name, opt = {}) {
  if (dev.state !== 'on') throw new Error('Zuerst mit dem Stick verbinden');
  if (busy) throw new Error('Es läuft schon eine Messung');
  found = {}; step = null;
  const finished = new Promise((ok, no) => { busy = { label: name, cmd: /^[a-z]+/.exec(cmd)[0], session: dev.session, done: ok, fail: no, ...opt }; }); draw();
  try { await dev.send(cmd); } catch (e) { busy = null; draw(); throw e; }
  return finished;
}
const connect = guard(async () => {
  if (dev.state !== 'off' || dev.wanted) return dev.disconnect();
  try { await dev.connect(); } catch (e) { dev.wanted = false; soft(); if (e.name !== 'NotFoundError') throw e; }
});
// ---- start
const PROFILES = [[1, 'Schnell', 'etwa 10 Sekunden, ein Durchgang'], [2, 'Standard', 'etwa 30 Sekunden, drei Durchgänge'], [3, 'Detailliert', 'etwa 90 Sekunden, sechs Durchgänge. Findet auch schwache und seltene Geräte']];
const choice = (items, value, set) => h('div', { className: 'seg', role: 'group' }, items.map(([v, t]) => btn(t, () => { set(v); draw(); }, '', { ariaPressed: String(v === value) })));
function allIn() {
  if (busy) {
    const part = step ? Math.round(100 * step.i / step.n) : 0, seen = [found.ap && many(found.ap, 'WLAN', 'WLANs'), found.bt && `${found.bt} Bluetooth`, found.host && many(found.host, 'Heimgerät', 'Heimgeräte')].filter(Boolean).join(', ');
    return card(`${busy.label} läuft`, h('p', { role: 'status' }, step ? `${STEPS[step.what] ?? ''}${step.what === 'net' ? `, Adresse ${step.i} von 254` : step.what === 'names' ? '' : `, Schritt ${step.i} von ${step.n}`}` : 'Wird vorbereitet …', seen && `. Gefunden: ${seen}`), h('progress', { max: 100, value: part, ariaLabel: 'Fortschritt' }),
      dim(dev.state === 'on' ? 'Jeder Eintrag wird sofort gespeichert. Bricht die Verbindung ab, misst der Stick weiter und liefert den Rest nach.' : 'Verbindung unterbrochen. Der Stick misst weiter, NEXUS verbindet neu.'), btn('Beenden und Ergebnis behalten', guard(() => dev.send('stop')), 'bad', { disabled: dev.state !== 'on' }));
  }
  const f = h('form', { onsubmit: guard(async e => { e.preventDefault(); const w = e.target.ssid?.value, p = e.target.pw?.value ?? ''; if (e.target.pw) e.target.pw.value = ''; await run(`all ${profile}${w ? `\t${w}\t${p}` : ''}`, 'ALL-IN'); }) },
    choice(PROFILES, profile, v => { profile = v; }), dim(PROFILES[profile - 1][2], '.'),
    !local && fold('home', 'Eigenes Heimnetz mit untersuchen', homeFields()), h('button', { className: 'main', disabled: !active() }, 'ALL-IN starten'));
  return card('Untersuchung', dim(local ? 'Misst die WLAN-Umgebung. Bluetooth und Heimnetz gehen nur über die Bluetooth-Verbindung.' : 'Misst WLAN und Bluetooth im Wechsel. Infrarot wird dabei nie gesendet.'), f);
}
const homeFields = need => [dim('Nur für dein eigenes oder ein ausdrücklich freigegebenes Netz. Das Passwort wird nirgends gespeichert.'), h('label', {}, 'WLAN-Name', h('input', { name: 'ssid', maxLength: 32, required: !!need, autocapitalize: 'off', autocomplete: 'off' })), h('label', {}, 'Passwort', h('input', { name: 'pw', type: 'password', maxLength: 63, autocomplete: 'off' }))];
const RATE = [['ok', 'Qualität gut'], ['warn', 'Qualität eingeschränkt'], ['bad', 'Fehlgeschlagen']], rate = q => h('span', { className: RATE[q.level][0] }, RATE[q.level][1]);
const runName = r => notes.get(r.id)?.name || r.title, runAt = r => `${time(r.at)}${r.late ? ' (Zeit unsicher)' : ''}`;
const go = p => () => { page = p; tab = p.diag ? 'daten' : 'funde'; draw(); scrollTo(0, 0); };
function lastCard() {
  const r = list[0]; if (!r || busy) return null; const before = list.find(x => x !== r && x.cmd === r.cmd);
  return card('Letztes Ergebnis', dim(`${runName(r)}, ${runAt(r)}. `, rate(r.q)), h('ul', {}, report(r).map(t => h('li', {}, t))), row(btn('Einzelheiten', go({ run: r.id })), before && btn('Mit vorheriger vergleichen', go({ a: before.id, b: r.id }))));
}
function backupCard() {
  const n = unsaved(), old = !lastBackup || Date.now() - lastBackup > 7 * DAY; if (!n || !rows.length && !remotes.length || !old && n < 500 && KIND !== 's') return null;
  return card('Sicherung empfohlen', h('p', {}, `${many(n, 'Änderung liegt', 'Änderungen liegen')} nur in diesem Browser.${lastBackup ? ` Letzte Sicherung: ${time(lastBackup)}.` : ''} iOS kann Browserdaten löschen${KIND === 's' ? ', in Safari nach sieben Tagen ohne Besuch' : ''}. Eine Sicherung in der App „Dateien“ schützt davor.`), btn('Jetzt sichern', guard(backup), 'main'));
}
const views = {
  start() {
    return [
      dev.state === 'asking' && card('Am Stick bestätigen', h('p', {}, 'Der Stick zeigt „Neues Gerät zulassen?“. Vergleiche den Code und drücke am Stick Taste A.'), h('p', { className: 'code' }, dev.code), dim('Das ist einmal je Browser nötig. Zeigt der Stick einen anderen Code, drücke Taste B.')),
      !local && !canBle && card('So verbindest du den Stick', h('p', {}, h('b', {}, 'Bluetooth: '), 'Öffne diese Seite auf dem iPhone in der kostenlosen App „Bluefy“. Safari erlaubt Webseiten kein Bluetooth.'), h('p', {}, h('b', {}, 'WLAN mit Safari: '), 'Halte beim Einschalten des Sticks Taste A. Verbinde das iPhone mit dem WLAN, das auf dem Stick steht, und öffne ', h('a', { href: 'http://192.168.4.1/' }, 'http://192.168.4.1'), '.'), dim('Hier kannst du Sicherungen zusammenführen, ansehen und exportieren.')),
      consentCard(), allIn(), lastCard(), placeWarning(), backupCard(),
      card('Stick', info ? table([['Akku', info.power_ok ? `${info.vbat.toFixed(2).replace('.', ',')} V${info.usb ? ', USB angeschlossen' : info.vbat < 3.45 ? ', schwach' : ''}` : 'nicht lesbar'], ['Firmware', `${info.fw}${info.fw !== APP ? ` (App ${APP}, bitte beide aktualisieren)` : ''}`], ['Stand', time(info.at)]]) : dim('Noch keine Angaben. Verbinde den Stick.'),
        row(btn('Aktualisieren', guard(() => dev.send('info')), '', { disabled: !active() }), btn('Ausschalten', guard(async () => { if (confirm('Stick ausschalten?')) { dev.wanted = false; await dev.send('off'); } }), 'bad', { disabled: !active() }))),
    ];
  },
  funde() { return page ? pageView() : findings(); },
  ir() { return openRemote ? remoteView() : remoteList(); },
  daten() { return page?.diag ? diagView() : dataView(); },
};
// ---- findings
const inScope = () => scope === 'all' ? list : scope === 'last' ? list.slice(0, 1) : list.filter(r => r.id === scope);
const KINDSEL = [['ap', 'WLAN'], ['bt', 'Bluetooth'], ['host', 'Heimnetz']];
const title = (t, d) => notes.get(d.id)?.name || label(t, d);
function item(t, d) {
  const n = notes.get(d.id), v = vendor(d.id), cam = t === 'bt' ? [] : camera({ ...d, vendor: v.name }), s = t === 'ap' && security(d);
  return h('button', { type: 'button', className: 'item', onclick: go({ t, id: d.id }) }, h('span', { className: 'r' }, t === 'host' ? d.ip : `${d.rssi[1]} dBm`), h('b', {}, title(t, d)), n?.own && h('span', { className: 'tag' }, 'eigenes'),
    h('span', { className: 'dim' }, t === 'ap' ? [h('span', { className: ['ok', 'warn', 'bad'][s.level] }, s.text), `, Kanal ${d.ch}, ${standard(d)}`, `, ${[d.mfr, d.model].filter(Boolean).join(' ') || v.name || 'Hersteller unbekannt'}`] : t === 'bt' ? [d.name && company(d.companies[0]), d.look, ...d.services, { public: 'feste Adresse', static: 'feste Zufallsadresse', private: 'wechselnde Adresse', temporary: 'kurzlebige Adresse', random: 'Zufallsadresse' }[d.kind]].filter(Boolean).join(', ') : [v.name ?? 'Hersteller unbekannt', d.ports.length && `Ports ${d.ports.join(', ')}`, ...d.services].filter(Boolean).join(', ')),
    cam.length > 0 && h('span', { className: 'warn' }, `Mögliche Kamera: ${cam.join(', ')}`));
}
function channelChart(aps) {
  const c = channels(aps), max = Math.max(1, ...c.map(x => x.n));
  return h('figure', {}, h('figcaption', { className: 'dim' }, 'Zugänge je Kanal'), h('div', { className: 'bars', role: 'img', ariaLabel: c.filter(x => x.n).map(x => `Kanal ${x.c}: ${x.n}`).join(', ') }, c.map(x => h('div', { title: `Kanal ${x.c}: ${x.n} Zugänge, mit Nachbarkanälen ${x.near}` }, h('span', {}, x.n || ''), h('i', { style: `height:${Math.round(56 * x.n / max)}px` }), h('small', {}, x.c)))));
}
function findings() {
  if (!list.length) return [card('Noch keine Funde', h('p', {}, 'Starte unter „Start“ eine Untersuchung.')), !local && homeCard()];
  const c = collect(inScope()), box = h('div', { className: 'list' }), count = h('p', { className: 'dim', role: 'status' }), sort = { ap: (a, b) => b.rssi[1] - a.rssi[1], bt: (a, b) => b.rssi[1] - a.rssi[1], host: (a, b) => a.ip.split('.').at(-1) - b.ip.split('.').at(-1) }[kind];
  const fill = () => {
    const w = query.toLowerCase().split(/\s+/).filter(Boolean), all = c[kind].sort(sort), hit = all.filter(d => (!onlyOwn || notes.get(d.id)?.own) && w.every(x => [title(kind, d), label(kind, d), d.id, d.ip, vendor(d.id).name, d.mfr, d.model, kind === 'ap' && `${security(d).text} kanal ${d.ch}`, ...d.services ?? [], ...(d.companies ?? []).map(company), notes.get(d.id)?.text].filter(Boolean).join(' ').toLowerCase().includes(x)));
    count.textContent = hit.length === all.length ? `${all.length} gefunden` : `${hit.length} von ${all.length}`; box.replaceChildren(...hit.slice(0, 150).map(d => item(kind, d)), hit.length > 150 ? h('p', { className: 'dim' }, 'Mehr als 150 Treffer. Grenze die Suche ein.') : '');
  };
  fill();
  return [
    card('Funde', h('label', {}, 'Quelle', h('select', { onchange: e => { scope = e.target.value; draw(); } }, [['last', `Letzte Untersuchung, ${time(list[0].at)}`], ['all', `Alle ${list.length} Untersuchungen`], ...list.slice(1, 40).map(r => [r.id, `${runName(r)}, ${time(r.at)}`])].map(([v, t]) => h('option', { value: v, selected: v === scope }, t)))),
      choice(KINDSEL.map(([k, t]) => [k, `${t} (${c[k].length})`]), kind, v => { kind = v; }),
      h('label', {}, 'Suchen', h('input', { type: 'search', value: query, placeholder: 'Name, Hersteller, Kanal, Adresse', oninput: e => { query = e.target.value; fill(); } })),
      h('label', { className: 'check' }, h('input', { type: 'checkbox', checked: onlyOwn, onchange: e => { onlyOwn = e.target.checked; fill(); } }), 'Nur eigene Geräte'),
      kind === 'ap' && c.ap.length > 0 && channelChart(c.ap), kind === 'bt' && dim('Viele Geräte wechseln ihre Adresse regelmäßig. Die Zahl der Adressen ist daher höher als die Zahl der Geräte.'), count, box),
    kind === 'host' && !local && homeCard(),
  ];
}
const homeCard = () => busy ? allIn() : card('Heimnetz untersuchen', h('form', { onsubmit: guard(async e => { e.preventDefault(); const f = e.target, cmd = `net\t${f.ssid.value}\t${f.pw.value}`; f.pw.value = ''; await run(cmd, 'Heimnetz'); }) }, homeFields(true), h('button', { disabled: !active() }, 'Geräte suchen')));
const back = () => btn('Zurück', () => { page = null; draw(); }, 'quiet');
function pageView() { return page.run ? runView() : page.b ? compareView() : deviceView(); }
function noteForm(id, more, fields) {
  const n = notes.get(id) ?? {};
  return h('form', { onsubmit: guard(async e => { e.preventDefault(); const f = e.target; await store.putDoc({ id: `n:${id}`, name: f.title2.value.trim(), text: f.text.value.trim(), ...more(f) }); await loadDocs(); changed(); draw(); toast('Gespeichert'); }) },
    h('label', {}, 'Eigener Name', h('input', { name: 'title2', value: n.name ?? '', maxLength: 60 })), fields?.(n), h('label', {}, 'Notiz', h('textarea', { name: 'text', rows: 2, maxLength: 1000, value: n.text ?? '' })), h('button', {}, 'Speichern'));
}
const TYPES = ['Router', 'Repeater', 'Access Point', 'Kamera', 'Fernseher', 'Telefon', 'Computer', 'Drucker', 'Smart Home', 'Audiogerät', 'Anderes'];
function deviceView() {
  const { t, id } = page, d = collect(list)[t].find(x => x.id === id); if (!d) return [back()]; const v = vendor(id), s = t === 'ap' && assess(d), cam = t === 'bt' ? [] : camera({ ...d, vendor: v.name }), yes = x => x ? 'ja' : 'nein';
  return [back(),
    card(title(t, d), table([['Adresse', id], ['Hersteller laut Adresse', v.name ?? 'nicht verzeichnet'], ['Gesehen', `in ${many(d.seen, 'Untersuchung', 'Untersuchungen')}, zuletzt ${time(d.last)}`]]), cam.length > 0 && h('p', { className: 'warn' }, `Mögliche Kamera: ${cam.join(', ')}. Das ist ein Hinweis, kein Beweis.`)),
    s && card('Bewertung', h('ul', {}, s.map(([l, a, b]) => h('li', { className: ['ok', 'warn', 'bad'][l] }, a, h('span', { className: 'dim' }, ` (${b})`)))), dim('Gilt für die angekündigten Einstellungen. Passwort und Sicherheitslücken wurden nicht geprüft.')),
    card('Gemessen', table(t === 'host' ? [['IP-Adresse', d.ip], ['Offene Ports', d.ports.join(', ') || 'keiner der 16 geprüften'], ['Router', d.gateway ? 'ja' : '']] : [['Pegel, Mittel', `${d.rssi[1]} dBm`], ['Pegel, kleinster bis größter', `${d.rssi[0]} bis ${d.rssi[2]} dBm`], ['Schwankung', d.sd !== undefined && `±${d.sd} dB`.replace('.', ',')], ['Empfangene Pakete', d.n], ['In Durchgängen', d.passes]])),
    card('Vom Gerät angekündigt', table(t === 'ap' ? [['Name', d.ssid || (d.hidden ? 'verborgen' : '')], ['Kanal', `${d.ch}, ${d.width} MHz`], ['Standard', standard(d)], ['Hersteller', d.mfr], ['Modell', d.model], ['Gerätename', d.dev], ['Räumliche Streams', d.streams || ''], ['Läuft seit', d.up_s > 60 && `etwa ${d.up_s > 172800 ? `${Math.floor(d.up_s / 86400)} Tagen` : `${Math.ceil(d.up_s / 3600)} Stunden`}`], ['Land', d.cc], ['Roaming (802.11k/v/r)', [d.k, d.v, d.r].map(yes).join(' / ')]]
      : t === 'bt' ? [['Name', d.name], ['Firma', d.companies.map(company).join(', ')], ['Art', d.look], ['Dienste', d.services.join(', ')], ['Dienstkennungen', d.uuids.join(', ')], ['Sendeleistung', d.tx !== undefined && `${d.tx} dBm`], ['Verbindbar', yes(d.connectable)], ['Funkbake', d.beacon]]
      : [['Namen', d.names.join(', ')], ['Hersteller', d.mfr], ['Modell', d.model], ['Dienste', d.services.join(', ')]]), t === 'host' && !d.names.length && !d.services.length && dim('Das Gerät hat sich nicht selbst vorgestellt.')),
    d.history.length > 1 && card('Verlauf', table(d.history.slice(-12).reverse().map(x => [time(x.at), t === 'host' ? x.ip : `${x.rssi[1]} dBm${t === 'ap' ? `, Kanal ${x.ch}, ${x.sec}` : ''}`]))),
    t === 'bt' && !['public', 'static'].includes(d.kind) ? card('Eigenes Gerät', dim('Diese Adresse wechselt regelmäßig. Ein Name würde bald nicht mehr passen und ist deshalb nicht möglich.'))
      : card('Eigenes Gerät', noteForm(id, f => ({ own: f.own.checked, type: f.type.value }), n => [h('label', { className: 'check' }, h('input', { type: 'checkbox', name: 'own', checked: !!n.own }), 'Das ist mein Gerät'), h('label', {}, 'Geräteart', h('select', { name: 'type' }, h('option', { value: '' }, 'Nicht angegeben'), TYPES.map(x => h('option', { selected: x === n.type }, x))))])),
  ];
}
function runView() {
  const r = list.find(x => x.id === page.run); if (!r) return [back()]; const l = r.rows.findLast(x => x.data.t === 'line')?.data, w = r.rows.findLast(x => x.data.t === 'wifi')?.data, i = list.indexOf(r);
  return [back(),
    card(runName(r), dim(`${r.title}, ${runAt(r)}${r.end ? `, Dauer ${Math.max(1, Math.round((r.end - r.at) / 1000))} s` : ''}`), h('ul', {}, report(r).map(t => h('li', {}, t))), btn('Funde ansehen', () => { scope = r.id; page = null; draw(); scrollTo(0, 0); }, 'main')),
    card('Qualität', h('p', {}, rate(r.q)), r.q.notes.length > 0 && h('ul', {}, r.q.notes.map(t => h('li', {}, t))), dim(`Nicht geprüft: ${r.q.missing.join(', ')}.`), table([['WLAN-Durchgänge', w && `${w.passes} in ${(w.ms / 1000).toFixed(1).replace('.', ',')} s`], ['Ausgewertete WLAN-Pakete', w?.mgmt_frames], ['Router erreichbar', l?.sent && `${Math.round(100 - 100 * l.lost / l.sent)} %, ${l.ms[1]} ms`], ['Firmware', r.fw]])),
    list.length > 1 && card('Vergleichen', h('label', {}, 'Mit', h('select', { onchange: e => { const o = list.find(x => x.id === e.target.value); if (o) go(o.at < r.at ? { a: o.id, b: r.id } : { a: r.id, b: o.id })(); } }, h('option', { value: '' }, 'Untersuchung wählen'), list.filter(x => x !== r).slice(0, 40).map(x => h('option', { value: x.id }, `${runName(x)}, ${time(x.at)}`))))),
    card('Name und Notiz', noteForm(r.id, () => ({}))), exportCard([r]),
    btn('Untersuchung löschen', guard(async () => { if (!confirm('Diese Untersuchung in diesem Browser löschen?')) return; await store.dropRecords(r.keys); page = null; scope = 'last'; await reload(); bus?.postMessage(1); toast('Gelöscht'); }), 'bad')];
}
function compareView() {
  const a = list.find(r => r.id === page.a), b = list.find(r => r.id === page.b); if (!a || !b) return [back()]; const c = compare(a, b);
  const part = (t, name, l, extra) => l.length > 0 && [h('h3', {}, `${name} (${l.length})`), h('div', { className: 'list' }, l.slice(0, 60).map(d => h('button', { type: 'button', className: 'item', onclick: go({ t, id: d.id }) }, h('b', {}, title(t, d)), h('span', { className: 'dim' }, extra ? extra(d) : t === 'host' ? d.ip : `${d.rssi[1]} dBm`))))];
  return [back(), card('Vergleich', h('p', {}, `${runName(a)}, ${runAt(a)}`, h('br'), `mit ${runName(b)}, ${runAt(b)}`), dim('Miss am selben Ort mit demselben Profil. „Nicht mehr empfangen“ heißt nicht, dass ein Gerät weg ist. Pegel gelten erst ab 10 dB Unterschied als verändert.'), (a.arg !== b.arg || a.q.level > 0 || b.q.level > 0) && h('p', { className: 'warn' }, 'Die beiden Untersuchungen sind nur bedingt vergleichbar: Profil oder Qualität unterscheiden sich.')),
    Object.keys(c).length ? KINDSEL.filter(([t]) => c[t]).map(([t, name]) => card(name, part(t, 'Neu', c[t].added), part(t, 'Nicht mehr empfangen', c[t].gone), part(t, 'Verändert', c[t].changed, d => d.changes.join('; ')), dim(`${c[t].same} in beiden.${t === 'bt' ? ' Wechselnde Adressen zählen nicht.' : ''}`))) : card('Nichts Vergleichbares', h('p', {}, 'Die beiden Untersuchungen haben nichts Gemeinsames gemessen.'))];
}
// ---- data
function exportCard(which) {
  const own = h('input', { type: 'checkbox', disabled: ![...notes.values()].some(n => n.own) }), make = shared => save(`nexus-${shared ? 'geteilt' : 'voll'}-${stamp()}.json`, JSON.stringify(buildExport(which ?? list, { shared, own: own.checked, notes, app: APP, diag: which ? [] : rows.filter(r => ['info', 'storage', 'loss_result', 'heap_load', 'through', 'coex_end', 'soak_end', 'crash', 'batt', 'energy', 'bench'].includes(r.data.t)) })));
  return card(which ? 'Exportieren' : 'Export für ChatGPT oder Claude', dim('Mit Messwerten, Einstellungen, Qualität, Grenzen und einer lesbaren Zusammenfassung. Zum Weitergeben ersetzt NEXUS Namen und Adressen durch Platzhalter. WLAN-Passwörter sind nie enthalten.'), h('label', { className: 'check' }, own, 'Eigene Geräte mit Namen und Adresse zeigen'), row(btn('Zum Weitergeben', guard(() => make(true)), 'main', { disabled: !list.length }), btn('Vollständig, nur für mich', guard(() => make(false)), '', { disabled: !list.length })));
}
function dataView() {
  const mb = disk.usage ? `${(disk.usage / 1048576).toFixed(1).replace('.', ',')} MB` : '';
  return [
    card('Sichern', h('p', {}, lastBackup ? `Letzte Sicherung: ${time(lastBackup)}. ` : 'Noch keine Sicherung. ', unsaved() ? h('span', { className: 'warn' }, `${many(unsaved(), 'Änderung ist', 'Änderungen sind')} nur hier gespeichert.`) : rows.length || lastBackup ? 'Alles gesichert.' : 'Es gibt auch noch nichts zu sichern.'),
      dim('Eine Sicherung enthält alles, auch echte Namen und Adressen. Wähle im Teilen-Menü „In Dateien sichern“. Beim Zusammenführen kommt nur Fehlendes dazu.'),
      row(btn('Alles sichern', guard(backup), 'main'), filePick('Sicherung zusammenführen', '.json,application/json,text/plain', async f => restore(await f.text()))),
      fold('paste', 'Sicherung als Text einfügen', h('form', { onsubmit: guard(async e => { e.preventDefault(); const t = e.target.text, v = t.value; t.value = ''; await restore(v); }) }, h('label', {}, 'Kopierter Sicherungstext', h('textarea', { name: 'text', rows: 4, required: true, autocapitalize: 'off', spellcheck: false })), h('button', {}, 'Zusammenführen')))),
    exportCard(),
    card(`Untersuchungen (${list.length})`, h('div', { className: 'list' }, list.slice(0, shut.hist ? 500 : 6).map(r => h('button', { type: 'button', className: 'item', onclick: go({ run: r.id }) }, h('b', {}, runName(r)), h('span', { className: 'dim' }, runAt(r), ', ', rate(r.q))))), list.length > 6 && !shut.hist && btn('Alle zeigen', () => { shut.hist = true; draw(); }), !list.length && dim('Noch keine.')),
    placeCard(),
    card('Speicher', table([['Angelegt', born ? time(born) : ''], ['Belegt', mb], ['Einträge', rows.length], ['Schutz vor automatischem Löschen', disk.persisted === true ? 'vom Browser zugesagt' : 'vom Browser nicht zugesagt']]), row(btn('Technische Messreihe', go({ diag: 1 })), btn('Alle Messdaten löschen', guard(async () => { if (confirm('Alle Messdaten in diesem Browser löschen? Fernbedienungen, Notizen und andere Speicherorte bleiben unverändert.')) { await store.clearRecords(); scope = 'last'; await reload(); bus?.postMessage(1); } }), 'bad'))),
    card('Über', dim(`NEXUS ${APP}. Keine Cloud, keine Konten. Diese Seite darf laut ihrer Sicherheitsregel ${local ? 'nur den Stick' : 'keinen Server'} kontaktieren.${globalThis.NX_VENDORS ? ' Herstellernamen: IEEE-Liste (oui-data, BSD-2-Clause) und Bluetooth-Firmenliste (Nordic Semiconductor, BSD-artige Lizenz).' : ''}${PACK ? ' Infrarot-Profile: Flipper-IRDB (nur CC0-Dateien), SmartIR (© 2019 Vassilis Panos) und infrared-protocols (© 2026 Home Assistant Team), beide MIT-Lizenz, dazu eigene Grundprofile.' : ''}`)),
  ];
}
const decide = (d, yes) => guard(async () => {
  partners = { ...partners, [d.id]: yes ? d.key : false }; await store.kvSet('partners', partners); sync = {};
  if (yes) changed(); else if (dev.state === 'on') { await dev.send(`maildel ${d.id} ${place.self.id}`); await dev.send(`maildel ${place.self.id} ${d.id}`); }
  draw();
});
function consentCard() {
  const d = counterpart(place.self, others); if (!d || !courier.pair || partners[d.id] === false || isOk(d)) return null;
  return card('Automatisch abgleichen?', h('p', {}, `NEXUS hat auch in „${KINDS[d.k]}“ Daten gespeichert. Der Stick kann neue Einträge, Notizen und Fernbedienungen zwischen beiden überbringen. Er bewahrt sie dafür verschlüsselt auf und löscht sie nach der Übergabe.`),
    partners[d.id] && h('p', { className: 'warn' }, 'Der Schlüssel des anderen Browsers hat sich geändert.'),
    h('p', {}, 'Stimme nur zu, wenn das dein eigenes iPhone ist. Die Frage kommt einmal in jedem der beiden Browser, und beide zeigen denselben Vergleichscode: ', h('b', {}, pairCode(courier.pair.pub, d.key))), row(btn('Ja, abgleichen', decide(d, true), 'main'), btn('Nein', decide(d, false))));
}
function syncText() {
  if (sync.error) return h('span', { className: 'warn' }, `Abgleich nicht möglich: ${sync.error}`);
  if (sync.on) return 'Abgleich läuft …';
  const t = trusted(), open = t ? place.self.n - (t.s?.[place.self.id] ?? 0) : 0;
  return open > 0 ? sync.at ? `${open} Änderungen liegen auf dem Stick bereit, bis du NEXUS im anderen Browser verbindest.${sync.more ? ' Der Rest folgt beim nächsten Mal, weil der Zwischenspeicher voll ist.' : ''}` : `${open} Änderungen sind noch nicht drüben. Verbinde den Stick.` : 'Von hier ist alles im anderen Browser angekommen.';
}
function placeWarning() {
  const m = missing(); if (!m.length) return null;
  return card('Daten an mehreren Orten', m.map(d => h('p', { className: 'warn' }, isOk(d) ? `In „${KINDS[d.k]}“ liegen ${d.missing} neue Änderungen. Sie kommen automatisch, sobald du den Stick dort und danach wieder hier verbindest.` : d.sameKind ? `Der Stick kennt eine zweite NEXUS-Datenbank in „${KINDS[d.k]}“ mit mindestens ${d.missing} Änderungen, die hier fehlen. Entweder hat der Browser seinen Speicher geleert, oder sie liegt auf einem anderen Gerät.` : `In „${KINDS[d.k] ?? 'einem anderen Browser'}“ liegen mindestens ${d.missing} Änderungen, die hier fehlen.`)),
    btn('Speicherorte ansehen', () => { tab = 'daten'; page = null; draw(); $('#orte')?.scrollIntoView(); }));
}
function placeCard() {
  const m = new Map(missing().map(d => [d.id, d.missing])), here = others.some(d => d.id === place.self.id);
  const c = card('Zugelassene Geräte', h('p', {}, 'Du bist hier: ', h('b', {}, KINDS[KIND]), here ? ', am Stick zugelassen.' : '. '), dim('Nur diese Browser dürfen Messungen abholen und den Stick steuern. Jeder hat einen eigenen Speicher, den nur er selbst lesen kann.'),
    others.filter(d => d.id !== place.self.id).map(d => h('div', { className: 'item' }, h('b', {}, KINDS[d.k] ?? 'Anderer Browser'), h('span', { className: m.has(d.id) ? 'warn' : 'ok' }, m.has(d.id) ? `Mindestens ${m.get(d.id)} Änderungen fehlen hier` : 'Hier vollständig enthalten'), isOk(d) && h('span', { className: 'dim' }, syncText()), h('span', { className: 'dim' }, `Kennung ${d.id}`),
      row(d.k !== KIND && d.k !== 'w' && (isOk(d) ? btn('Abgleich beenden', decide(d, false)) : partners[d.id] === false && btn('Wieder abgleichen', guard(async () => { const { [d.id]: _, ...rest } = partners; partners = rest; await store.kvSet('partners', partners); tab = 'start'; draw(); scrollTo(0, 0); }))),
        btn('Zulassung entziehen', guard(async () => { if (!confirm('Diesem Browser den Zugang zum Stick entziehen? Seine Daten bleiben bei ihm. Neu zugelassen wird er nur mit Taste A am Stick.')) return; await dev.send(`dbdel ${d.id}`); toast('Entzogen'); }), 'bad', { disabled: !active() })))),
    row(others.length > 1 && btn('Zwischenspeicher leeren', guard(async () => { await dev.send('maildel all'); toast('Geleert. Beim nächsten Abgleich wird neu übertragen'); }), '', { disabled: !active() }),
      btn('Neues WLAN-Passwort', guard(async () => { if (!confirm('Der Stick erzeugt ein neues Passwort für sein eigenes WLAN und startet neu. Das iPhone fragt dann danach. Fortfahren?')) return; await dev.send('wifipass'); }), '', { disabled: !active() })));
  c.id = 'orte'; return c;
}
const stamp = () => new Date().toISOString().slice(0, 16).replace(/[:T]/g, '-');
const lastBlock = (t, end) => { const e = rows.findLastIndex(r => r.data.t === end); if (e < 0) return []; const out = []; for (let i = e - 1; i >= 0 && rows[i].data.t !== end; i--) if (rows[i].data.t === t && rows[i].session === rows[e].session) out.push(rows[i].data); return out; };
function diagView() {
  const on = active(), last = t => rows.findLast(r => r.data.t === t)?.data, out = [], soak = last('soak_end'), th = last('through'), crash = last('crash'), kb = b => `${(b / 1024).toFixed(1).replace('.', ',')} KB`;
  for (const x of ['wifi', 'bt', 'through', 'coex', 'soak']) { const d = rows.findLast(r => r.data.t === 'heap_load' && r.data.tag === x)?.data; if (d) out.push([`Kleinster freier Speicher, ${({ wifi: 'WLAN', bt: 'Bluetooth', through: 'Übertragung', coex: 'WLAN + Übertragung', soak: 'Dauerlauf' })[x]}`, `${kb(d.min_free)}, Block ${kb(d.min_largest)}`]); }
  if (soak) out.push([`Speicherverlust nach ${soak.rounds} Durchgängen`, kb(-soak.free_change)]);
  if (th?.kbit_s) out.push(['Übertragungsrate', `${th.kbit_s} kbit/s`]);
  const cx = lastBlock('coex', 'coex_end'); if (cx.length) { const m = b => { const l = cx.filter(c => c.busy === b); return (l.reduce((n, c) => n + c.aps, 0) / l.length || 0).toFixed(1).replace('.', ','); }; out.push(['Gefundene WLANs, Leitung ruhig / voll', `${m(0)} / ${m(1)}`]); }
  if (nxLoss) out.push([`Abrisstest, ${nxLoss.cuts} Trennungen`, nxLoss.missing ? `${nxLoss.missing} von ${nxLoss.n} verloren` : `alle ${nxLoss.n} Einträge da`]);
  if (crash) out.push(['Letzter Absturz', `${crash.task}, ${crash.pc}`]);
  return [back(), busy && allIn(),
    card('Technische Messreihe', dim('Prüft Speicher, Übertragung und Verhalten bei Abrissen. Lass die App im Vordergrund. Der Ablauf dauert rund fünf Minuten und trennt die Verbindung absichtlich.'), btn('Messreihe starten', guard(series), 'main', { disabled: !on })),
    out.length > 0 && card('Ergebnisse', table(out)),
    card('Akkulaufzeit', dim('Stick voll laden, starten und dann USB abziehen. Er protokolliert, bis der Akku leer ist. Taste B beendet die Messung.'), row(btn('Bereitschaft', guard(() => run('batt 0', 'Akkumessung')), '', { disabled: !on }), btn('Mit WLAN-Messungen', guard(() => run('batt 1', 'Akkumessung')), '', { disabled: !on }), btn('Protokoll lesen', guard(() => run('battlog', 'Akkuprotokoll')), '', { disabled: !on })))];
}
let nxLoss = null, lastBackup = null, born = null;
async function lossTest(n = 300, cuts = 5) {
  const from = rows.length, p = run(`loss ${n}`, 'Abrisstest');
  for (let i = 0; i < cuts; i++) { await sleep(900); dev.drop(); for (let k = 0; k < 200 && dev.state !== 'on'; k++) await sleep(100); if (dev.state !== 'on') throw new Error('Verbindung kam nach der Trennung nicht zurück'); }
  await Promise.race([p, sleep(90000)]);
  const got = new Set(rows.slice(from).filter(r => r.data.t === 'loss').map(r => r.data.i)); busy = null;
  nxLoss = { n, cuts, missing: n - got.size, at: Date.now() }; await store.kvSet('loss', nxLoss);
  await store.addRecords([{ session: dev.session, seq: 0, at: Date.now(), data: { t: 'loss_result', ...nxLoss } }]); await reload(); await dev.send(`note loss n=${n} cuts=${cuts} missing=${nxLoss.missing} resyncs=${dev.rx.stats.resyncs} source_drops=${dev.rx.stats.droppedAtSource} app=${APP}`).catch(() => {}); return nxLoss;
}
globalThis.nx.lossTest = lossTest; globalThis.nx.run = run;
/** What this browser says about its own storage, measured, for the test report. */
async function storageTest() {
  const s = navigator.storage, t0 = performance.now(), probe = crypto.getRandomValues(new Uint32Array(1))[0]; await store.kvSet('probe', probe); const ok = await store.kvGet('probe') === probe, ms = Math.round(performance.now() - t0);
  const persisted = await s?.persisted?.().catch(() => null) ?? null, est = await s?.estimate?.().catch(() => null);
  await store.addRecords([{ session: dev.session ?? 'local', seq: 0, at: Date.now(), data: { t: 'storage', kind: KIND, ok, ms, persisted, since: born, entries: rows.length, quota_mb: est ? Math.round(est.quota / 1048576) : null, used_kb: est ? Math.round(est.usage / 1024) : null, secure: isSecureContext, zip: !!globalThis.CompressionStream, agent: navigator.userAgent, app: APP } }]);
  await reload();
}
globalThis.nx.storageTest = storageTest;
async function series() { await storageTest(); for (const [c, l] of [['wifi 2', 'WLAN'], !local && ['bt 10', 'Bluetooth'], ['through 10', 'Übertragung'], ['coex 3', 'WLAN + Übertragung'], ['soak 10', 'Dauerlauf']].filter(Boolean)) await run(c, l); await lossTest(); toast('Messreihe fertig. Sie ist im vollständigen Export enthalten.'); }
const sleep = ms => new Promise(r => setTimeout(r, ms));
let leave = null;
async function save(name, text) {
  const file = new File([text], name, { type: 'application/json' });
  if (navigator.canShare?.({ files: [file] })) { try { await navigator.share({ files: [file] }); return true; } catch (e) { if (e.name === 'AbortError') return false; } }
  if (isSecureContext || !/iPhone|iPad/.test(navigator.userAgent)) { const a = h('a', { href: URL.createObjectURL(file), download: name }); document.body.append(a); a.click(); a.remove(); setTimeout(() => URL.revokeObjectURL(a.href), 60000); return true; }
  // The page from the stick is no secure origin, so there is no share sheet. Offer download and copying.
  frozen = true;
  return new Promise(ok => {
    const t = h('textarea', { value: text, rows: 8, readOnly: true }), end = v => { frozen = false; draw(); ok(v); }; leave = () => ok(false);
    $('main').replaceChildren(card(name, h('p', {}, `${(text.length / 1024).toFixed(0)} KB. Lade die Datei oder kopiere den Text und füge ihn in der anderen App unter „Daten“ ein.`), t,
      h('div', { className: 'row', style: 'margin:10px 0' }, btn('Als Datei laden', () => { const a = h('a', { href: URL.createObjectURL(file), download: name }); document.body.append(a); a.click(); a.remove(); }), btn('Text kopieren', () => { t.focus(); t.setSelectionRange(0, text.length); toast(document.execCommand('copy') ? 'Kopiert' : 'Kopieren nicht möglich. Bitte im Feld „Alles auswählen“ wählen'); })),
      h('p', {}, 'Ist die Datei gespeichert oder der Text eingefügt?'), h('div', { className: 'row' }, btn('Ja, erledigt', () => end(true), 'main'), btn('Abbrechen', () => end(false)))));
  });
}
async function backup() {
  const d = await store.dump(APP); if (!await save(`nexus-sicherung-${KIND}-${stamp()}.json`, JSON.stringify(d))) return;
  lastBackup = Date.now(); savedN = d.vector[d.from.id]; await store.kvSet('backup', lastBackup); await store.kvSet('savedN', savedN); draw();
}
async function restore(text) {
  let b; try { b = JSON.parse(text); } catch { throw new Error('Der Text ist unvollständig oder keine NEXUS-Sicherung'); }
  const r = await store.merge(checkBackup(b, check)); await reload(); changed();
  toast(`${r.added} Einträge neu, ${r.known} schon vorhanden, Fernbedienungen übernommen: ${r.remotes}${r.copies ? `, als zweite Fassung behalten: ${r.copies}` : ''}`); return r;
}
globalThis.nx.restore = restore; globalThis.nx.store = store;
function filePick(label, accept, fn) { const i = h('input', { type: 'file', accept, hidden: true, onchange: guard(async () => { if (i.files[0]) await fn(i.files[0]); i.value = ''; }) }); return h('span', {}, i, btn(label, () => i.click())); }

// ---- remotes
function check(r) { if (r?.id?.startsWith?.('n:')) { if (['name', 'text', 'type'].some(k => r[k] !== undefined && typeof r[k] !== 'string')) throw new Error('Notiz ist beschädigt'); return; }
  if (typeof r.id !== 'string' || typeof r.name !== 'string' || !Array.isArray(r.buttons)) throw new Error('Fernbedienung ist beschädigt'); for (const b of r.buttons) encode(b.signal); }
const saveRemote = async r => { await store.putDoc(r); await loadDocs(); if (openRemote?.id === r.id) openRemote = remotes.find(x => x.id === r.id) ?? r; changed(); draw(); };
const newRemote = (name, buttons, more = {}) => ({ id: crypto.getRandomValues(new Uint32Array(2)).join('-'), name, buttons: sortKeys(buttons).map(b => ({ name: b.name, signal: b.signal, fav: false })), ...more });
async function press(r, b, held = false) {
  if (dev.state !== 'on') throw new Error('Zuerst mit dem Stick verbinden');
  if (busy) throw new Error('Während einer Messung wird kein Infrarot gesendet');
  toggles[r.id] = 1 - (toggles[r.id] ?? 0); const opt = { toggle: toggles[r.id] };
  await dev.sendIr(held && encodeHold(b.signal, opt) || encode(b.signal, opt));
}
/** A tap sends once. Held down, the stick repeats by itself until the finger is lifted or the connection ends, ten seconds at most. */
function key(r, b, label = keyInfo(b.name).label) {
  let timer, held;
  const stop = () => { clearTimeout(timer); if (held === 1) { held = 2; dev.release().catch(() => {}); } e.classList.remove('sent'); };
  const e = btn(label, guard(async () => { if (held) { held = 0; return; } e.classList.add('sent'); setTimeout(() => e.classList.remove('sent'), 200); await press(r, b); }), '', {
    onpointerdown: () => { held = 0; timer = setTimeout(() => { held = 1; e.classList.add('sent'); guard(() => press(r, b, true))(); }, 450); }, onpointerup: stop, onpointerleave: stop, onpointercancel: stop, oncontextmenu: x => x.preventDefault() });
  return e;
}
const CATS = { TVs: 'Fernseher', ACs: 'Klimageräte', Audio_and_Video_Receivers: 'Verstärker und Anlagen', Projectors: 'Beamer', LED_Lighting: 'LED-Licht', SoundBars: 'Soundbars und Lautsprecher', Speakers: 'Soundbars und Lautsprecher', Fans: 'Ventilatoren', CD_Players: 'CD, DVD und Blu-ray', DVD_Players: 'CD, DVD und Blu-ray', 'Blu-Ray': 'CD, DVD und Blu-ray', Heaters: 'Heizgeräte und Kamine', Fireplaces: 'Heizgeräte und Kamine', Streaming_Devices: 'Streaming und Empfänger', 'DVB-T': 'Streaming und Empfänger', TV_Tuner: 'Streaming und Empfänger', Monitors: 'Monitore', Touchscreen_Displays: 'Monitore', Digital_Signs: 'Monitore', Air_Purifiers: 'Luftreiniger', Humidifiers: 'Luftreiniger', Vacuum_Cleaners: 'Staubsauger' };
const TOP = ['Samsung', 'LG', 'Sony', 'Philips', 'Panasonic', 'Hisense', 'TCL'], catName = c => CATS[c] ?? 'Sonstiges';
let pick = { cat: 'Fernseher', brand: '' }, finder = null;
function finderView(variants, adopt) {
  if (finder >= variants.length) return h('div', {}, h('p', {}, 'Keiner der bekannten Codes hat gepasst. Vielleicht nutzt das Gerät Funk statt Infrarot. Sonst hilft eine .ir-Datei für dein Modell.'), btn('Von vorn', () => { finder = null; draw(); }));
  const v = variants[finder];
  return h('div', {}, h('p', {}, h('b', {}, `Code ${finder + 1} von ${variants.length}. `), 'Richte den Stick aus ein bis zwei Metern auf das Gerät. Es sollte sich ein- oder ausschalten.'),
    h('div', { className: 'row' }, btn('Code testen', guard(() => press({ id: 'finder' }, v.button)), 'main'), btn('Reagiert', adopt(v.profiles[0])), btn('Nächster Code', () => { finder++; draw(); })));
}
function remoteList() {
  const favs = remotes.flatMap(r => r.buttons.filter(b => b.fav).map(b => [r, b]));
  const adopt = p => guard(async () => { openRemote = newRemote(`${p.brand} ${p.model}`, p.buttons, { source: p.source }); finder = null; await saveRemote(openRemote); });
  const item = p => h('div', { className: 'item' }, h('b', {}, `${p.brand} ${p.model}`), h('div', { className: 'dim' }, `${catName(p.category)}, ${p.buttons.length} Tasten`), btn('Übernehmen', adopt(p)));
  const out = h('div'), search = q => {
    const w = q.toLowerCase().split(/\s+/).filter(Boolean); if (!w.length) { out.replaceChildren(); return; }
    const found = PACK.profiles.filter(p => w.every(x => `${p.brand} ${p.model} ${p.category} ${catName(p.category)}`.toLowerCase().includes(x)));
    out.replaceChildren(...found.slice(0, 40).map(item), found.length ? '' : h('p', { className: 'dim' }, 'Kein Treffer. Du kannst eine passende .ir-Datei importieren.'));
  };
  const picker = () => {
    const cats = [...new Set(PACK.profiles.map(p => catName(p.category)))].sort((a, b) => (b === 'Fernseher') - (a === 'Fernseher') || (a === 'Sonstiges') - (b === 'Sonstiges') || a.localeCompare(b, 'de'));
    const inCat = PACK.profiles.filter(p => catName(p.category) === pick.cat), top = b => { const i = TOP.indexOf(b); return pick.cat === 'Fernseher' && i >= 0 ? i : 99; };
    const brands = [...new Set(inCat.map(p => p.brand))].sort((a, b) => top(a) - top(b) || a.localeCompare(b, 'de')), list = inCat.filter(p => p.brand === pick.brand), variants = powerVariants(list);
    const sel = (label, value, options, set) => h('label', {}, label, h('select', { onchange: e => { set(e.target.value); finder = null; draw(); } }, h('option', { value: '' }, 'Bitte wählen'), options.map(o => h('option', { value: o, selected: o === value }, o))));
    return card('Gerät hinzufügen', sel('Geräteart', pick.cat, cats, v => { pick = { cat: v, brand: '' }; }), sel('Hersteller', pick.brand, brands, v => { pick.brand = v; }),
      list.length > 0 && variants.length > 0 && (finder === null ? h('div', {}, h('p', { className: 'dim' }, 'Modell unbekannt? NEXUS probiert die Ein/Aus-Codes dieses Herstellers nacheinander, jeweils erst nach deinem Tipp.'), btn('Passende Fernbedienung suchen', () => { finder = 0; draw(); }, 'main')) : finderView(variants, adopt)),
      finder === null && list.map(item));
  };
  return [
    favs.length > 0 && card('Favoriten', h('div', { className: 'keys' }, favs.map(([r, b]) => key(r, b, `${keyInfo(b.name).label} (${r.name})`)))),
    card('Meine Geräte', remotes.length ? remotes.map(r => h('div', { className: 'item' }, btn(`${r.name} (${r.buttons.length} Tasten)`, () => { openRemote = r; editing = false; draw(); }, '', { style: 'width:100%;text-align:left' }))) : h('p', { className: 'dim' }, 'Noch keine Fernbedienung angelegt.')),
    PACK && picker(),
    PACK && card('Suchen', h('label', {}, `Marke, Modell oder Geräteart (${PACK.profiles.length} Profile)`, h('input', { type: 'search', oninput: e => search(e.target.value) })), out),
    card('Eigene Profile', h('p', { className: 'dim' }, 'Dateien im Format .ir gibt es für tausende Geräte. Achte bei fremden Sammlungen auf deren Lizenz.'), h('div', { className: 'row' },
      filePick('.ir-Datei importieren', '.ir,.txt,text/plain,application/octet-stream', async f => { const { buttons, skipped } = parseIrFile(await f.text()); if (!buttons.length) throw new Error('Keine nutzbare Taste in der Datei'); openRemote = newRemote(f.name.replace(/\.[^.]+$/, '').replaceAll('_', ' '), buttons); await saveRemote(openRemote); toast(`${buttons.length} Tasten übernommen${skipped.length ? `, ${skipped.length} ungültige ausgelassen` : ''}`); }),
      btn('Leer anlegen', guard(async () => { const n = prompt('Name des Geräts'); if (n) { openRemote = newRemote(n, []); editing = true; await saveRemote(openRemote); } })))),
  ];
}
function remoteView() {
  const r = openRemote, move = (i, d) => { const [b] = r.buttons.splice(i, 1); r.buttons.splice(i + d, 0, b); return saveRemote(r); };
  if (!editing) return [card(r.name, h('div', { className: 'keys' }, r.buttons.map(b => key(r, b)))), h('div', { className: 'row' }, btn('Alle Geräte', () => { openRemote = null; draw(); }), btn('Bearbeiten', () => { editing = true; draw(); }))];
  return [
    card('Bearbeiten', h('label', {}, 'Name', h('input', { value: r.name, onchange: guard(e => { r.name = e.target.value.trim() || r.name; return saveRemote(r); }) })),
      r.buttons.map((b, i) => h('div', { className: 'item' }, h('input', { value: b.name, 'aria-label': 'Tastenname', onchange: guard(e => { b.name = e.target.value.trim() || b.name; return saveRemote(r); }) }), h('div', { className: 'row', style: 'margin-top:6px' }, btn(b.fav ? 'Favorit entfernen' : 'Favorit', guard(() => { b.fav = !b.fav; return saveRemote(r); })), btn('↑', guard(() => move(i, -1)), '', { disabled: !i, ariaLabel: 'Nach vorn' }), btn('↓', guard(() => move(i, 1)), '', { disabled: i === r.buttons.length - 1, ariaLabel: 'Nach hinten' }), btn('Löschen', guard(() => { r.buttons.splice(i, 1); return saveRemote(r); }), 'bad'))))),
    card('Taste hinzufügen', h('form', { onsubmit: guard(async e => { e.preventDefault(); const f = e.target, pronto = f.pronto.value.trim(); const signal = pronto ? parsePronto(pronto) : { type: 'parsed', protocol: f.protocol.value, address: parseInt(f.address.value, 16), command: parseInt(f.command.value, 16) }; encode(signal); r.buttons.push({ name: f.key.value.trim(), signal, fav: false }); await saveRemote(r); }) },
      h('label', {}, 'Name der Taste', h('input', { name: 'key', required: true })), h('label', {}, 'Protokoll', h('select', { name: 'protocol' }, Object.keys(PROTOCOLS).map(p => h('option', {}, p)))), h('label', {}, 'Adresse, hexadezimal', h('input', { name: 'address', value: '0' })), h('label', {}, 'Befehl, hexadezimal', h('input', { name: 'command', value: '0' })), h('label', {}, 'Oder ein Pronto-Code', h('input', { name: 'pronto', placeholder: '0000 006D …' })), h('button', {}, 'Hinzufügen'))),
    remotes.some(x => x.id !== r.id && x.buttons.length) && card('Taste aus einem anderen Gerät', h('form', { onsubmit: guard(async e => { e.preventDefault(); const [id, i] = e.target.from.value.split('|'), o = remotes.find(x => x.id === id), b = o.buttons[+i]; r.buttons.push({ name: `${keyInfo(b.name).label} ${o.name}`, signal: structuredClone(b.signal), fav: false }); await saveRemote(r); }) },
      h('label', {}, 'Taste', h('select', { name: 'from' }, remotes.filter(x => x.id !== r.id).map(x => h('optgroup', { label: x.name }, x.buttons.map((b, i) => h('option', { value: `${x.id}|${i}` }, keyInfo(b.name).label)))))), h('button', {}, 'Übernehmen'))),
    h('div', { className: 'row' }, btn('Fertig', () => { editing = false; draw(); }, 'main'), btn('Als .ir exportieren', guard(() => save(`${r.name}.ir`, toIrFile(r.buttons)))), btn('Gerät löschen', guard(async () => { if (confirm(`„${r.name}“ löschen?`)) { await store.delDoc(r.id); changed(); openRemote = null; editing = false; await reload(); } }), 'bad')),
  ];
}
// ---- shell
function draw() {
  $('#state').textContent = busy ? `${busy.label} läuft` : { on: 'Verbunden', connecting: 'Verbinde …', asking: 'Warte auf Taste A', off: dev.wanted ? 'Unterbrochen, verbinde neu …' : 'Nicht verbunden' }[dev.state];
  const c = $('#conn'); c.textContent = dev.state === 'off' && !dev.wanted ? 'Verbinden' : 'Trennen'; c.disabled = !local && !canBle; $('#dot').className = dev.state === 'on' ? 'ok' : dev.wanted ? 'warn' : '';
  if (frozen) return;
  const y = scrollY; $('main').replaceChildren(...views[tab]().flat(Infinity).filter(Boolean)); scrollTo(0, y);
  document.querySelectorAll('nav button').forEach(b => b.dataset.tab === tab ? b.setAttribute('aria-current', 'page') : b.removeAttribute('aria-current'));
}
/** Redraw caused by the stick, not by the user: never while something is being typed, chosen or held down. */
function soft() {
  const a = document.activeElement, typing = $('main').contains(a) && /^(INPUT|SELECT|TEXTAREA)$/.test(a.tagName);
  if (typing || tab === 'ir' || $('main form')?.pw?.value) { const keep = frozen; frozen = true; draw(); frozen = keep; } else draw();
}
async function loadDocs() { const d = await store.docs(); remotes = d.filter(x => x.buttons); notes = new Map(d.filter(x => x.id.startsWith('n:')).map(x => [x.id.slice(2), x])); }
async function reload() {
  rows = await store.allRecords(); list = runs(rows); await loadDocs(); nxLoss = await store.kvGet('loss'); lastBackup = await store.kvGet('backup'); savedN = await store.kvGet('savedN') ?? 0; others = await store.kvGet('others') ?? []; partners = await store.kvGet('partners') ?? {}; dev.boot = { ...await store.kvGet('boots'), ...dev.boot };
  await courier.key(); born = await store.kvInit('born', Date.now); place = await store.state(); info = await store.kvGet('info') ?? null; draw();
  const s = navigator.storage; disk = { persisted: await s?.persisted?.().catch(() => null), usage: (await s?.estimate?.().catch(() => null))?.usage };
}
$('#conn').addEventListener('click', connect);
document.querySelectorAll('nav button').forEach(b => b.addEventListener('click', () => { if (frozen) { frozen = false; leave?.(); } if (tab === b.dataset.tab && tab === 'ir') openRemote = null; tab = b.dataset.tab; page = null; editing = false; finder = null; draw(); scrollTo(0, 0); }));
document.addEventListener('visibilitychange', () => { if (!document.hidden && dev.wanted && dev.state === 'off') { dev.tries = 0; dev.again = true; dev.connect().finally(() => { dev.again = false; }); } });   // iOS pauses timers in the background
store.open(KIND).then(async () => { if (!local && isSecureContext) navigator.serviceWorker?.register('sw.js').catch(() => {}); navigator.storage?.persist?.().catch(() => {}); await reload(); document.body.dataset.ready = '1'; }).catch(e => { $('main').textContent = `Speicher nicht verfügbar: ${e.message}. Privates Surfen ausschalten und neu laden.`; });
