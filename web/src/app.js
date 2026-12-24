import { encode, parseIrFile, parsePronto, toIrFile, PROTOCOLS, keyInfo, sortKeys, powerVariants } from './ir.js';
import { checkBackup, behind, KINDS, counterpart } from './sync.js';
import { Courier, pairCode } from './courier.js';
import * as store from './store.js';
import { Device } from './device.js';
import { summarize, vendor, company, security, camera, buildExport, loadVendors } from './data.js';
const APP = '__VERSION__', PACK = globalThis.NX_PACK ?? null;
if (globalThis.NX_VENDORS) loadVendors(globalThis.NX_VENDORS);
const local = location.hostname === '192.168.4.1' || globalThis.NX_STICK, canBle = !!navigator.bluetooth, KIND = local ? 's' : canBle ? 'b' : 'w';
const $ = s => document.querySelector(s);
/** All foreign text goes through text nodes, never through HTML. */
function h(tag, props, ...kids) {
  const e = document.createElement(tag);
  for (const [k, v] of Object.entries(props ?? {})) if (k.startsWith('on')) e.addEventListener(k.slice(2), v); else if (k in e && k !== 'list') e[k] = v; else e.setAttribute(k, v);
  e.append(...kids.flat(Infinity).filter(x => x !== null && x !== undefined && x !== false)); return e;
}
const btn = (text, onclick, cls = '', more = {}) => h('button', { onclick, className: cls, type: 'button', ...more }, text);
const card = (title, ...kids) => h('section', {}, h('h2', {}, title), kids);
let toastTimer; function toast(t) { const e = $('#toast'); e.textContent = t; e.hidden = false; clearTimeout(toastTimer); toastTimer = setTimeout(() => e.hidden = true, 4000); }
const guard = fn => async (...a) => { try { await fn(...a); } catch (e) { toast(e.message || String(e)); } };
const time = t => new Date(t).toLocaleString('de-DE', { dateStyle: 'short', timeStyle: 'short' });

let tab = 'start', rows = [], remotes = [], busy = null, gaps = 0, info = null, openRemote = null, editing = false, progress = '', place = { self: { n: 0 }, seen: {} }, others = [], savedN = 0, stickDb = false, stickMail = false, frozen = false, partners = {}, sync = {};
const isOk = d => !!d.key && partners[d.id] === d.key;                                // consent belongs to a key, not only to a name
const missing = () => behind(place, others), trusted = () => others.find(d => d.id !== place.self.id && isOk(d));
const unsaved = () => Math.max(0, place.self.n - Math.max(savedN, trusted()?.s?.[place.self.id] ?? 0));                // neither in a backup nor in the other browser
const toggles = {};
const dev = new Device({ bluetooth: !local, store: store.addRecords });
const courier = new Courier({ dev, store, app: APP, check: r => check(r), free: () => !busy, merged: async r => { await reload(); if (r.added || r.remotes || r.copies) toast(`Abgeglichen: ${r.added} Einträge und ${r.remotes + r.copies} Fernbedienungen übernommen`); } });
globalThis.nx = { courier, dev, rows: () => rows };                                       // for tests and the browser console
dev.addEventListener('state', () => { if (dev.state !== 'on') stickDb = false; if (dev.state !== 'on' && busy && !busy.survives) busy = null; head(); if (tab !== 'ir' || !editing) draw(); });
dev.addEventListener('gap', e => { gaps += e.detail; });
dev.addEventListener('storage-error', () => toast('Speichern fehlgeschlagen. Die Daten bleiben auf dem Stick, bis es klappt. Schließe den Browser ganz und öffne ihn neu. Hilft das nicht, prüfe den freien Speicher des iPhones.'));
let drawTimer;
function setInfo(r) { info = { ...r.data, at: r.at }; stickDb = !!info.db; stickMail = info.mail >= 2; store.kvSet('info', info).catch(() => {}); }
dev.addEventListener('record', e => {
  const r = e.detail, d = r.data; rows.push(r); changed();
  if (d.t === 'info') setInfo(r);
  if (d.t === 'ap' || d.t === 'bt' || d.t === 'host') progress = `${d.t === 'ap' ? 'WLAN' : d.t === 'bt' ? 'Bluetooth' : 'Heimnetz'}: ${d.ssid || d.name || d.ip || d.bssid || d.addr}`;
  if (d.t === 'soak') progress = `Durchgang ${d.round}`;
  if (d.t === 'batt' && d.state === 'unplug_now') toast('Jetzt USB-Kabel abziehen');
  if (d.t === 'ir' && d.rc) toast(`Infrarot fehlgeschlagen (Code ${d.rc})`);
  if (d.t === 'done' && d.cmd === busy?.cmd) { busy?.done?.(); busy = null; progress = ''; changed(); }
  clearTimeout(drawTimer); drawTimer = setTimeout(() => { if (tab === 'ir') head(); else draw(); }, 150);
});
// The stick keeps a short list "database id, number of changes". It holds no contents, but lets each browser notice what is missing in it.
dev.addEventListener('live', guard(async e => { if (e.detail.data.t === 'info') { setInfo(e.detail); changed(); if (tab === 'start') draw(); } if (e.detail.data.t !== 'dbs') return; others = e.detail.data.list; await store.kvSet('others', others); if (tab !== 'ir') draw(); }));
const bus = globalThis.BroadcastChannel && new BroadcastChannel('nexus'); let changeTimer;
function changed() { clearTimeout(changeTimer); changeTimer = setTimeout(guard(announce), 2000); }
async function announce() {
  place = await store.state(); bus?.postMessage(1); if (tab === 'start' || tab === 'daten') draw();
  if (sync.on || busy) { changed(); return; }
  if (dev.state !== 'on' || !stickDb) return;
  if (!stickMail) { await dev.send(`db ${place.self.id} ${place.self.n} ${KIND}`); return; }
  sync = { on: true };
  try { const r = await courier.run(); sync = { at: Date.now(), ...r }; }
  catch (e) { sync = { error: e.message === 'busy' || dev.state !== 'on' ? '' : e.message }; if (e.message === 'busy') changed(); }
  place = await store.state(); if (tab === 'start' || tab === 'daten') draw();
}
if (bus) bus.onmessage = () => { clearTimeout(drawTimer); drawTimer = setTimeout(guard(async () => { if (!editing) await reload(); }), 300); };
async function run(cmd, label, opt = {}) {
  if (dev.state !== 'on') throw new Error('Zuerst mit dem Stick verbinden');
  if (busy) throw new Error('Es läuft schon eine Messung');
  const finished = new Promise(ok => { busy = { label, cmd: /^[a-z]+/.exec(cmd)[0], done: ok, ...opt }; }); draw();
  await dev.send(cmd); return finished;
}
function head() {
  $('#state').textContent = busy ? `${busy.label} … ${progress}` : { on: 'Verbunden', connecting: 'Verbinde …', off: dev.wanted ? 'Unterbrochen, verbinde neu …' : 'Nicht verbunden' }[dev.state];
  const c = $('#conn'); c.textContent = busy && dev.state === 'on' ? 'Stopp' : dev.state === 'off' && !dev.wanted ? 'Verbinden' : 'Trennen'; c.disabled = !local && !canBle;
}
const connect = guard(async () => {
  if (busy && dev.state === 'on') return dev.send('stop');
  if (dev.state === 'off' && !dev.wanted) { try { await dev.connect(); await dev.send('info'); } catch (e) { dev.wanted = false; head(); throw e; } } else dev.disconnect();
});
const views = {
  start() {
    const s = summarize(rows), on = dev.state === 'on' && !busy;
    return [
      consentCard(), placeWarning(),
      !local && !canBle && card('So verbindest du den Stick', h('p', {}, h('b', {}, 'Bluetooth: '), 'Öffne diese Seite auf dem iPhone in der kostenlosen App „Bluefy“. Safari erlaubt Webseiten kein Bluetooth.'), h('p', {}, h('b', {}, 'WLAN mit Safari: '), 'Halte beim Einschalten des Sticks Taste A. Verbinde das iPhone mit dem WLAN, das auf dem Stick steht, und öffne ', h('a', { href: 'http://192.168.4.1/' }, 'http://192.168.4.1'), '.'), h('p', { className: 'dim' }, 'Hier kannst du Sicherungen zusammenführen, ansehen und exportieren.')),
      card('Gesamtanalyse', h('p', { className: 'dim' }, 'Funknetze und Bluetooth-Geräte in der Umgebung. Infrarot wird dabei nie gesendet.'),
        h('div', { className: 'row' }, btn('ALL-IN starten', guard(() => run('all', 'Gesamtanalyse')), 'main', { disabled: !on })),
        h('div', { className: 'row', style: 'margin-top:8px' }, btn('Nur WLAN', guard(() => run('wifi', 'WLAN')), '', { disabled: !on }), !local && btn('Nur Bluetooth', guard(() => run('bt 10', 'Bluetooth')), '', { disabled: !on })), local && h('p', { className: 'dim', style: 'margin-top:10px' }, 'Über das WLAN des Sticks misst NEXUS zurzeit nur die WLAN-Umgebung. Bluetooth und Heimnetz gehen über die Bluetooth-Verbindung.')),
      card('Stick', info ? h('table', {}, [['Akku', info.power_ok ? `${info.vbat.toFixed(2)} V${info.usb ? ', USB angeschlossen' : ''}` : 'nicht lesbar'], ['Firmware', info.fw], ['Stand', time(info.at)]].map(([a, b]) => h('tr', {}, h('td', {}, a), h('td', {}, b)))) : h('p', { className: 'dim' }, 'Noch keine Angaben. Verbinde den Stick.'),
        h('div', { className: 'row', style: 'margin-top:10px' }, btn('Aktualisieren', guard(() => dev.send('info')), '', { disabled: !on }), btn('Ausschalten', guard(async () => { if (confirm('Stick ausschalten?')) { await dev.send('off'); dev.wanted = false; } }), 'bad', { disabled: !on }))),
      card('Gespeichert', h('p', {}, `${s.ap.length} WLAN-Zugänge, ${s.bt.length} Bluetooth-Adressen, ${s.host.length} Geräte im Heimnetz, ${rows.length} Einträge.`), gaps > 0 && h('p', { className: 'warn' }, `${gaps} Einträge hat der Stick verworfen, weil sein Puffer voll war.`)),
    ];
  },
  funde() {
    const s = summarize(rows), on = dev.state === 'on' && !busy;
    const ap = s.ap.sort((a, b) => b.rssi[1] - a.rssi[1]), bt = s.bt.sort((a, b) => b.rssi - a.rssi);
    const load = {}; for (const a of ap) load[a.ch] = (load[a.ch] ?? 0) + 1;
    return [
      card(`WLAN in 2,4 GHz (${ap.length})`, h('p', { className: 'dim' }, ap.length ? `Zugänge je Kanal: ${Object.entries(load).map(([c, n]) => `${c}: ${n}`).join(', ')}` : 'Noch nichts gemessen.'),
        ap.map(a => { const sec = security(a), v = vendor(a.bssid), cam = camera({ ...a, vendor: v.name }); return h('div', { className: 'item' }, h('span', { className: 'r' }, `${a.rssi[1]} dBm`), h('b', {}, a.ssid || 'Verborgener Name'), h('div', { className: 'dim' }, h('span', { className: ['ok', 'warn', 'bad'][sec.level] }, sec.text), `, Kanal ${a.ch}, ${a.width} MHz, ${a.he ? 'Wi-Fi 6' : a.ht ? 'Wi-Fi 4' : 'älter'}`, a.wps ? ', WPS aktiv' : '', a.stations !== undefined ? `, ${a.stations} Geräte, Kanal zu ${a.util} % belegt` : ''),
          h('div', { className: 'dim' }, [a.mfr, a.model].filter(Boolean).join(' ') || v.name || a.bssid, `, ${a.seen}× gesehen`), cam.length > 0 && h('div', { className: 'warn' }, `Mögliche Kamera: ${cam.join(', ')}`)); })),
      card(`Bluetooth (${bt.length})`, h('p', { className: 'dim' }, 'Viele Geräte wechseln ihre Adresse regelmäßig. Die Zahl der Adressen ist daher höher als die Zahl der Geräte.'),
        bt.slice(0, 80).map(b => h('div', { className: 'item' }, h('span', { className: 'r' }, `${b.rssi} dBm`), h('b', {}, b.name || company(b.company) || 'Ohne Namen'), h('div', { className: 'dim' }, [b.name && company(b.company), b.kind === 'public' ? vendor(b.addr).name : 'wechselnde oder zufällige Adresse', b.connectable && 'verbindbar'].filter(Boolean).join(', '))))),
      !local && card(`Eigenes Heimnetz (${s.host.length})`, h('p', { className: 'dim' }, 'Nur für dein eigenes oder ein ausdrücklich freigegebenes Netz. Das Passwort wird nirgends gespeichert.'),
        s.host.map(d => { const v = vendor(d.mac), cam = camera({ ...d, vendor: v.name }); return h('div', { className: 'item' }, h('span', { className: 'r' }, d.ip), h('b', {}, d.gateway ? 'Router' : v.name ?? 'Unbekannter Hersteller'), h('div', { className: 'dim' }, `${d.mac}${d.ports.length ? `, offene Dienste: ${d.ports.join(', ')}` : ''}`), cam.length > 0 && h('div', { className: 'warn' }, `Mögliche Kamera: ${cam.join(', ')}`)); }),
        h('form', { onsubmit: guard(async e => { e.preventDefault(); const f = e.target, cmd = `net\t${f.ssid.value}\t${f.pw.value}`; f.pw.value = ''; await run(cmd, 'Heimnetz'); }) }, h('label', {}, 'WLAN-Name', h('input', { name: 'ssid', required: true, maxLength: 32, autocapitalize: 'off', autocomplete: 'off' })), h('label', {}, 'Passwort', h('input', { name: 'pw', type: 'password', maxLength: 63, autocomplete: 'off' })), h('button', { disabled: !on }, 'Geräte suchen'))),
    ];
  },
  ir() { return openRemote ? remoteView() : remoteList(); },
  test() {
    const on = dev.state === 'on' && !busy, last = t => rows.findLast(r => r.data.t === t)?.data, all = t => rows.filter(r => r.data.t === t).map(r => r.data);
    const out = [], soak = last('soak_end'), th = last('through'), loss = nxLoss, kb = b => `${(b / 1024).toFixed(1)} KB`;
    for (const x of ['wifi', 'bt', 'through', 'coex', 'soak']) { const d = all('heap_load').findLast(y => y.tag === x); if (d) out.push([`Kleinster freier Speicher, ${({ wifi: 'WLAN', bt: 'Bluetooth', through: 'Übertragung', coex: 'WLAN + Übertragung', soak: 'Dauerlauf' })[x]}`, `${kb(d.min_free)}, Block ${kb(d.min_largest)}`]); }
    if (soak) out.push([`Speicherverlust nach ${soak.rounds} Durchgängen`, kb(-soak.free_change)]);
    if (th?.kbit_s) out.push(['Übertragungsrate', `${th.kbit_s} kbit/s`]);
    const cx = lastBlock('coex', 'coex_end'); if (cx.length) { const m = b => { const l = cx.filter(c => c.busy === b); return (l.reduce((n, c) => n + c.aps, 0) / l.length || 0).toFixed(1); }; out.push(['Gefundene WLANs, Leitung ruhig / voll', `${m(0)} / ${m(1)}`]); }
    if (loss) out.push([`Abrisstest, ${loss.cuts} Trennungen`, loss.missing ? `${loss.missing} von ${loss.n} verloren` : `alle ${loss.n} Einträge da`]);
    return [
      card('Messungen am echten Stick', h('p', { className: 'dim' }, 'Lass die App im Vordergrund. Der komplette Ablauf dauert rund fünf Minuten und trennt die Verbindung absichtlich.'), btn('Komplette Messreihe starten', guard(series), 'main', { disabled: !on })),
      out.length > 0 && card('Ergebnisse', h('table', {}, out.map(([a, b]) => h('tr', {}, h('td', {}, a), h('td', {}, b))))),
      card('Akkulaufzeit', h('p', { className: 'dim' }, 'Stick voll laden, starten und dann USB abziehen. Er protokolliert, bis der Akku leer ist. Taste B beendet die Messung.'), h('div', { className: 'row' }, btn('Bereitschaft', guard(() => run('batt 0', 'Akkumessung', { survives: true })), '', { disabled: !on }), btn('Mit WLAN-Messungen', guard(() => run('batt 1', 'Akkumessung', { survives: true })), '', { disabled: !on }), btn('Protokoll lesen', guard(() => run('battlog', 'Akkuprotokoll')), '', { disabled: !on }))),
    ];
  },
  daten() {
    return [
      card('Export', h('p', { className: 'dim' }, 'Zum Weitergeben, etwa an eine KI: Adressen und Namen werden durch Platzhalter ersetzt.'), h('div', { className: 'row' }, btn('Zum Weitergeben', guard(() => save(`nexus-geteilt-${stamp()}.json`, JSON.stringify(buildExport(rows, { shared: true, app: APP })))), 'main'), btn('Vollständig, nur für mich', guard(() => save(`nexus-voll-${stamp()}.json`, JSON.stringify(buildExport(rows, { shared: false, app: APP })))))) ),
      placeCard(),
      card('Sichern und zusammenführen', h('p', {}, lastBackup ? `Letzte Sicherung: ${time(lastBackup)}. ${unsaved() ? `Seitdem ${unsaved()} Änderungen.` : 'Alles gesichert.'}` : 'Noch keine Sicherung.'), h('p', { className: 'dim' }, 'Browser dürfen gespeicherte Daten löschen. Eine Sicherung enthält alle Messdaten und Fernbedienungen, auch mit echten Namen und Adressen. Beim Zusammenführen kommt nur Fehlendes dazu, vorhandene Einträge bleiben.'),
        h('div', { className: 'row' }, btn('Alles sichern', guard(backup), 'main'), filePick('Sicherung zusammenführen', '.json,application/json,text/plain', async f => restore(await f.text()))),
        h('details', { style: 'margin-top:12px' }, h('summary', {}, 'Sicherung als Text einfügen'), h('form', { 'data-hold': '1', onsubmit: guard(async e => { e.preventDefault(); const t = e.target.text; await restore(t.value); t.value = ''; }) }, h('label', {}, 'Kopierter Sicherungstext', h('textarea', { name: 'text', rows: 4, required: true, autocapitalize: 'off', spellcheck: false })), h('button', {}, 'Zusammenführen')))),
      card('Löschen', btn('Alle Messdaten löschen', guard(async () => { if (confirm('Alle Messdaten in diesem Browser löschen? Fernbedienungen und andere Speicherorte bleiben unverändert.')) { await store.clearRecords(); rows = []; gaps = 0; bus?.postMessage(1); draw(); } }), 'bad')),
      card('Über', h('p', { className: 'dim' }, `NEXUS ${APP}. Keine Cloud, keine Konten. Diese Seite darf laut ihrer Sicherheitsregel ${local ? 'nur den Stick' : 'keinen Server'} kontaktieren.${globalThis.NX_VENDORS ? ' Herstellernamen: IEEE-Liste (oui-data, BSD-2-Clause) und Bluetooth-Firmenliste (Nordic Semiconductor, BSD-artige Lizenz).' : ''}${PACK ? ' Infrarot-Profile: Flipper-IRDB (nur CC0-Dateien), SmartIR (© 2019 Vassilis Panos) und infrared-protocols (© 2026 Home Assistant Team), beide MIT-Lizenz, dazu eigene Grundprofile.' : ''}`)),
    ];
  },
};
const decide = (d, yes) => guard(async () => {
  partners = { ...partners, [d.id]: yes ? d.key : false }; await store.kvSet('partners', partners); sync = {};
  if (yes) changed(); else if (dev.state === 'on' && stickMail) await dev.send(`maildel ${d.id}`);
  draw();
});
function consentCard() {
  const d = counterpart(place.self, others); if (!d || !stickMail || !courier.pair || partners[d.id] === false || isOk(d)) return null;
  return card('Automatisch abgleichen?', h('p', {}, `NEXUS hat auch in „${KINDS[d.k]}“ Daten gespeichert. Der Stick kann neue Einträge und Fernbedienungen zwischen beiden überbringen. Er bewahrt sie dafür kurz verschlüsselt auf und löscht sie nach der Übergabe.`),
    partners[d.id] && h('p', { className: 'warn' }, 'Der Schlüssel des anderen Browsers hat sich geändert. Vergleiche den Code besonders genau.'),
    h('p', {}, 'Vergleichscode: ', h('b', {}, pairCode(courier.pair.pub, d.key))),
    h('p', { className: 'dim' }, 'Stimme nur zu, wenn das dein eigenes iPhone ist. Die Frage kommt einmal in jedem der beiden Browser, und beide müssen denselben Code zeigen. Steht dort ein anderer, wähle „Nein“.'), h('div', { className: 'row' }, btn('Ja, abgleichen', decide(d, true), 'main'), btn('Nein', decide(d, false))));
}
function syncText() {
  if (sync.error) return h('p', { className: 'warn' }, `Abgleich nicht möglich: ${sync.error}`);
  if (sync.on) return h('p', { className: 'dim' }, 'Abgleich läuft …');
  const t = trusted(), open = t ? place.self.n - (t.s?.[place.self.id] ?? 0) : 0;
  return h('p', { className: 'dim' }, open > 0 ? sync.at ? `${open} Änderungen liegen auf dem Stick bereit, bis du NEXUS im anderen Browser verbindest.${sync.more ? ' Der Rest folgt beim nächsten Mal, weil der Zwischenspeicher voll ist.' : ''}` : `${open} Änderungen sind noch nicht drüben. Verbinde den Stick.` : 'Von hier ist alles im anderen Browser angekommen.');
}
function placeWarning() {
  const m = missing(); if (!m.length && !(KIND === 's' && unsaved())) return null;
  return card('Daten an mehreren Orten',
    m.map(d => h('p', { className: 'warn' }, isOk(d) ? `In „${KINDS[d.k]}“ liegen ${d.missing} neue Änderungen. Sie kommen automatisch, sobald du den Stick dort und danach wieder hier verbindest.` : d.sameKind ? `Der Stick kennt eine zweite NEXUS-Datenbank in „${KINDS[d.k]}“ mit mindestens ${d.missing} Änderungen, die hier fehlen. Entweder hat der Browser seinen Speicher geleert, oder sie liegt auf einem anderen Gerät.` : `In „${KINDS[d.k] ?? 'einem anderen Browser'}“ liegen mindestens ${d.missing} Änderungen, die hier fehlen.`)),
    KIND === 's' && unsaved() > 0 && h('p', {}, `${unsaved()} Änderungen liegen nur hier in Safari. Safari kann sie löschen, wenn du die Seite sieben Tage nicht nutzt. Sichere sie und führe sie in deiner Haupt-App zusammen.`),
    btn('Sichern und zusammenführen', () => { tab = 'daten'; draw(); scrollTo(0, 0); }, 'main'));
}
function placeCard() {
  const m = new Map(missing().map(d => [d.id, d.missing]));
  return card('Speicherorte', h('p', {}, 'Du bist hier: ', h('b', {}, KINDS[KIND]), `. ${rows.length} Einträge, ${remotes.length} Fernbedienungen. Speicher angelegt: ${born ? time(born) : 'unbekannt'}.`),
    others.filter(d => d.id !== place.self.id).map(d => h('div', { className: 'item' }, h('b', {}, KINDS[d.k] ?? 'Anderer Browser'), h('div', { className: m.has(d.id) ? 'warn' : 'ok' }, m.has(d.id) ? `Mindestens ${m.get(d.id)} Änderungen fehlen hier` : 'Hier vollständig enthalten'), isOk(d) && syncText(), h('div', { className: 'dim' }, `Kennung ${d.id}`),
      d.k !== KIND && d.k !== 'w' && stickMail && (isOk(d) ? btn('Abgleich beenden', decide(d, false)) : partners[d.id] === false && btn('Wieder abgleichen …', guard(async () => { const { [d.id]: _, ...rest } = partners; partners = rest; await store.kvSet('partners', partners); tab = 'start'; draw(); scrollTo(0, 0); }))),
      btn('Gibt es nicht mehr', guard(async () => { if (!confirm('Diesen Speicherort aus der Liste entfernen? NEXUS warnt dann nicht mehr vor den dort fehlenden Einträgen. Gelöscht wird nichts.')) return; if (dev.state !== 'on' || !stickDb) throw new Error('Verbinde zuerst den Stick, denn er führt diese Liste'); await dev.send(`dbdel ${d.id}`); })))),
    h('p', { className: 'dim', style: 'margin-top:10px' }, 'Jeder Browser und jede Adresse hat auf dem iPhone einen eigenen Speicher, den nur er selbst lesen kann. Der Stick kann beide automatisch abgleichen. Ohne Stick geht es mit „Alles sichern“ dort und „Sicherung zusammenführen“ hier.'),
    stickMail && btn('Zwischenspeicher des Sticks leeren', guard(async () => { await dev.send('maildel all'); toast('Geleert. Beim nächsten Abgleich wird neu übertragen'); })));
}
const stamp = () => new Date().toISOString().slice(0, 16).replace(/[:T]/g, '-');
const lastBlock = (t, end) => { const e = rows.findLastIndex(r => r.data.t === end); if (e < 0) return []; const out = []; for (let i = e - 1; i >= 0 && rows[i].data.t !== end; i--) if (rows[i].data.t === t && rows[i].session === rows[e].session) out.push(rows[i].data); return out; };
let nxLoss = null, lastBackup = null, born = null;
async function lossTest(n = 300, cuts = 5) {
  const from = rows.length, p = run(`loss ${n}`, 'Abrisstest', { survives: true });
  for (let i = 0; i < cuts; i++) { await sleep(900); dev.drop(); for (let k = 0; k < 200 && dev.state !== 'on'; k++) await sleep(100); if (dev.state !== 'on') throw new Error('Verbindung kam nach der Trennung nicht zurück'); }
  await Promise.race([p, sleep(90000)]);
  const got = new Set(rows.slice(from).filter(r => r.data.t === 'loss').map(r => r.data.i)); busy = null;
  nxLoss = { n, cuts, missing: n - got.size, at: Date.now() }; await store.kvSet('loss', nxLoss);
  await store.addRecords([{ session: dev.session, seq: 0, at: Date.now(), data: { t: 'loss_result', ...nxLoss } }]); rows = await store.allRecords(); draw(); await dev.send(`note loss n=${n} cuts=${cuts} missing=${nxLoss.missing} resyncs=${dev.rx.stats.resyncs} source_drops=${dev.rx.stats.droppedAtSource} app=${APP}`).catch(() => {}); return nxLoss;
}
globalThis.nx.lossTest = lossTest; globalThis.nx.run = run;
/** What this browser says about its own storage, measured, for the test report. */
async function storageTest() {
  const s = navigator.storage, t0 = performance.now(), probe = crypto.getRandomValues(new Uint32Array(1))[0]; await store.kvSet('probe', probe); const ok = await store.kvGet('probe') === probe, ms = Math.round(performance.now() - t0);
  const persisted = await s?.persisted?.().catch(() => null) ?? null, est = await s?.estimate?.().catch(() => null);
  await store.addRecords([{ session: dev.session ?? 'local', seq: 0, at: Date.now(), data: { t: 'storage', kind: KIND, ok, ms, persisted, since: born, entries: rows.length, quota_mb: est ? Math.round(est.quota / 1048576) : null, used_kb: est ? Math.round(est.usage / 1024) : null, secure: isSecureContext, zip: !!globalThis.CompressionStream, agent: navigator.userAgent, app: APP } }]);
  rows = await store.allRecords();
}
globalThis.nx.storageTest = storageTest;
async function series() { await storageTest(); for (const [c, l] of [['wifi', 'WLAN'], !local && ['bt 10', 'Bluetooth'], ['through 10', 'Übertragung'], ['coex 3', 'WLAN + Übertragung'], ['soak 10', 'Dauerlauf']].filter(Boolean)) await run(c, l); await lossTest(); toast('Messreihe fertig. Unter „Daten“ exportieren.'); }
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
function check(r) { if (typeof r.id !== 'string' || typeof r.name !== 'string' || !Array.isArray(r.buttons)) throw new Error('Fernbedienung ist beschädigt'); for (const b of r.buttons) encode(b.signal); }
const saveRemote = async r => { await store.putRemote(r); remotes = await store.remotes(); changed(); draw(); };
const newRemote = (name, buttons, more = {}) => ({ id: crypto.getRandomValues(new Uint32Array(2)).join('-'), name, buttons: sortKeys(buttons).map(b => ({ name: b.name, signal: b.signal, fav: false })), ...more });
async function press(r, b, hold = 0) {
  if (dev.state !== 'on') throw new Error('Zuerst mit dem Stick verbinden');
  if (busy) throw new Error('Während einer Messung wird kein Infrarot gesendet');
  if (!hold) toggles[r.id] = 1 - (toggles[r.id] ?? 0);
  await dev.sendIr(encode(b.signal, { toggle: toggles[r.id] ?? 0, hold }));
}
function key(r, b, label = keyInfo(b.name).label) {
  let timer, held;
  const stop = () => { clearTimeout(timer); clearInterval(timer); e.classList.remove('sent'); };
  const e = btn(label, guard(async () => { if (held) { held = false; return; } e.classList.add('sent'); setTimeout(() => e.classList.remove('sent'), 200); await press(r, b); }), '', {
    onpointerdown: () => { held = false; timer = setTimeout(() => { held = true; e.classList.add('sent'); const go = guard(() => press(r, b, 2)); go(); timer = setInterval(go, 450); }, 500); }, onpointerup: stop, onpointerleave: stop, onpointercancel: stop, oncontextmenu: x => x.preventDefault() });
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
    h('div', { className: 'row' }, btn('Fertig', () => { editing = false; draw(); }, 'main'), btn('Als .ir exportieren', guard(() => save(`${r.name}.ir`, toIrFile(r.buttons)))), btn('Gerät löschen', guard(async () => { if (confirm(`„${r.name}“ löschen?`)) { await store.delRemote(r.id); changed(); openRemote = null; editing = false; await reload(); } }), 'bad')),
  ];
}
// ---- shell
function draw() {
  head(); if (frozen) return;
  if ($('main').contains(document.activeElement) && /INPUT|SELECT|TEXTAREA/.test(document.activeElement.tagName) && (document.activeElement.form?.ssid || document.activeElement.form?.dataset.hold)) return;  // do not wipe a form being filled in
  const y = scrollY; $('main').replaceChildren(...views[tab]().flat().filter(Boolean)); scrollTo(0, y);
  document.querySelectorAll('nav button').forEach(b => b.dataset.tab === tab ? b.setAttribute('aria-current', 'page') : b.removeAttribute('aria-current'));
}
async function reload() { rows = await store.allRecords(); remotes = await store.remotes(); nxLoss = await store.kvGet('loss'); lastBackup = await store.kvGet('backup'); savedN = await store.kvGet('savedN') ?? 0; others = await store.kvGet('others') ?? []; partners = await store.kvGet('partners') ?? {}; await courier.key(); born = await store.kvInit('born', Date.now); place = await store.state(); const i = rows.findLast(r => r.data.t === 'info'); info = await store.kvGet('info') ?? (i ? { ...i.data, at: i.at } : null); draw(); }
$('#conn').addEventListener('click', connect);
document.querySelectorAll('nav button').forEach(b => b.addEventListener('click', () => { if (frozen) { frozen = false; leave?.(); } tab = b.dataset.tab; editing = false; finder = null; draw(); scrollTo(0, 0); }));
store.open(KIND).then(async () => { if (!local && isSecureContext) navigator.serviceWorker?.register('sw.js').catch(() => {}); navigator.storage?.persist?.().catch(() => {}); await reload(); document.body.dataset.ready = '1'; }).catch(e => { $('main').textContent = `Speicher nicht verfügbar: ${e.message}. Privates Surfen ausschalten und neu laden.`; });
