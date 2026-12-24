"""NEXUS Werkzeug: erkennt den StickC Plus, sichert die alte Firmware, installiert NEXUS, testet und packt das Testpaket."""
# SPDX-License-Identifier: GPL-2.0-or-later (lädt esptool als Bibliothek, siehe LICENSE)
import argparse, contextlib, hashlib, json, os, re, struct, subprocess, sys, time, zipfile
from datetime import datetime
from pathlib import Path

VERSION = "0.3.2"
HERE = Path(__file__).resolve().parent
FLASH = 4 * 1024 * 1024
os.environ["ESPTOOL_STUB_VERSION"] = "1"   # der ältere, seit Jahren bewährte Lader; mit ihm ist dieser Ablauf im Emulator geprüft
BAUDS = (750000, 500000, 115200)          # Der USB-Chip des Plus kann laut M5Stack kein 460800/921600


def say(t=""): print(t, flush=True)
def ask(t): return input(f"\n>> {t} ").strip()
def yes(t):
    while True:
        a = ask(f"{t} [j/n]").lower()
        if a in ("j", "ja", "n", "nein"): return a[0] == "j"
class Stop(Exception): pass
USB = {0x0403: "https://ftdichip.com/drivers/vcp-drivers/", 0x1A86: "https://www.wch-ic.com/downloads/CH343SER_ZIP.html", 0x10C4: "https://www.silabs.com/developer-tools/usb-to-uart-bridge-vcp-drivers"}   # USB-Chips von M5Stack-Geräten


def without_driver():
    """USB-Seriell-Chips, die Windows sieht, die aber keinen COM-Anschluss haben: Herstellernummern."""
    if sys.platform != "win32": return []
    with contextlib.suppress(Exception):
        r = subprocess.run(["powershell", "-NoProfile", "-Command", "Get-PnpDevice -PresentOnly | ForEach-Object InstanceId"], capture_output=True, text=True, timeout=30).stdout
        return sorted({int(v, 16) for v in re.findall(r"USB\\VID_([0-9A-F]{4})", r)} & set(USB))
    return []
def stay_awake():
    """Der PC soll nicht mitten in der Übertragung einschlafen. Gilt nur, solange das Werkzeug läuft."""
    if sys.platform == "win32":
        import ctypes
        ctypes.windll.kernel32.SetThreadExecutionState(0x80000001)


# ---------------------------------------------------------------- Beurteilung (ohne Geräte testbar)
def parse_ident(text):
    m = re.findall(r"IDENT,(v=1,[^\r\n]*btn_b=\d)", text)
    return {k: (int(v, 16) if k.startswith("panel") else int(v)) for k, v in (p.split("=") for p in m[-1].split(","))} if m else None


def verdict(chip, package, flash, ident):
    """(code, Begründung). Nur PLUS1 darf ohne Rückfrage installiert werden, PLUS1? nur mit Sichtprüfung."""
    if chip != "ESP32": return "NEIN", f"Der Chip ist ein {chip}, erwartet wird ein ESP32."
    if package == 6 or flash == 2 * FLASH: return "NEIN", "Das ist ein StickC Plus2. Diese Firmware passt nicht."
    if package != 5: return "NEIN", f"Unerwartete Chip-Bauform ({package}), kein StickC Plus."
    if flash != FLASH: return "NEIN", f"Unerwartete Speichergröße ({flash // 1048576} MB statt 4 MB)."
    if not ident: return "NEIN", "Das Prüfprogramm hat nicht geantwortet."
    if not ident["bus"]: return "NEIN", "Die interne Leitung zu den Bausteinen antwortet nicht glaubwürdig."
    if not ident["axp"] or ident["axp_id"] != 3: return "NEIN", "Der Strombaustein AXP192 wurde nicht gefunden."
    panel = ident["panel_plus"] & 0xFF
    if panel == 0x7C: return "NEIN", "Das Display gehört zum kleinen StickC ohne Plus."
    if panel & 0xFB == 0x81 and ident["imu"] and ident["rtc"]: return "PLUS1", "Chip, Speicher, Strombaustein, Display, Lagesensor und Uhr passen zum StickC Plus (erste Generation, auch v1.1)."
    return "PLUS1?", f"Chip und Strombaustein passen, aber Display ({panel:02x}), Lagesensor ({ident['imu']}) oder Uhr ({ident['rtc']}) antworten ungewohnt."


def check_backup(data):
    if len(data) != FLASH: raise Stop(f"Sicherung hat {len(data)} statt {FLASH} Byte.")
    if data.count(0xFF) == len(data) or data.count(0) == len(data): raise Stop("Sicherung ist leer.")
    entries = 0
    for o in range(0x8000, 0x8C00, 32):
        if data[o:o + 2] != b"\xaa\x50": break
        entries += 1
    return entries


ADDRESS = re.compile(r"\b(?:[0-9a-fA-F]{2}[:-]){5}[0-9a-fA-F]{2}\b")
def sanitize(lines):
    """Entfernt Adressen, Netz- und Gerätenamen. Gleiche Werte bekommen im ganzen Paket denselben Platzhalter."""
    seen = {}
    def alias(kind, v): return seen.setdefault((kind, v.lower()), f"{kind}-{sum(k[0] == kind for k in seen) + 1}")
    out = []
    for line in lines:
        i = line.find("@{")
        if i >= 0:
            try: d, end = json.JSONDecoder().raw_decode(line[i + 1:])
            except ValueError: out.append(line[:i] + "@unlesbare Zeile entfernt"); continue
            for k in ("bssid", "addr", "mac"):
                if k in d: d["random_address"] = bool(int(d[k][1], 16) & 2); d["oui"] = None if d["random_address"] else d[k][:8]; d[k] = alias("Geraet", d[k])
            if d.get("ssid"): d["ssid"] = alias("Netz", d["ssid"])
            for k in ("name", "dev"):
                if d.get(k): d[k] = "entfernt"
            for k in ("ip", "gw", "scope"):
                if k in d: d[k] = "x." + str(d[k]).split(".", 3)[-1]
            out.append(line[:i] + "@" + json.dumps(d, ensure_ascii=False)); continue
        out.append(ADDRESS.sub(lambda m: alias("Geraet", m[0].replace("-", ":")), re.sub(r"(?i)(code|ssid|pass\w*)\s*[:=].*", r"\1: entfernt", line)))
    return out


def battery_summary(rows):
    if len(rows) < 2: return None
    hours = rows[-1]["s"] / 3600
    return {"stunden": round(hours, 2), "start_v": rows[0]["mv"] / 1000, "ende_v": rows[-1]["mv"] / 1000, "mittel_ma": round(sum(r["ma"] for r in rows) / len(rows), 1), "bis_leer": rows[-1]["mv"] < 3300, "profil": rows[0]["profile"]}


def judge(events):
    """Kurzurteil je Test: (Name, ok/auffällig/fehlt, Messwert)."""
    last = lambda t, **m: next((e for e in reversed(events) if e.get("t") == t and all(e.get(k) == v for k, v in m.items())), None)
    out = []
    def add(name, e, ok, text): out.append((name, "fehlt" if e is None else "ok" if ok(e) else "auffällig", "" if e is None else text(e)))
    add("Firmware startet", last("info"), lambda e: e["axp192"] == 1 and e["flash_mb"] == 4, lambda e: f"{e['fw']}, Akku {e['vbat']} V")
    for tag, n in (("boot", "Speicher nach Start"), ("wifi", "Speicher mit WLAN"), ("wifi_ble", "Speicher mit WLAN und Bluetooth")):
        add(n, last("heap", tag=tag), lambda e: e["free"] > 40000, lambda e: f"{e['free'] // 1024} KB frei, größter Block {e['largest'] // 1024} KB")
    add("WLAN-Messung", last("wifi"), lambda e: not e.get("err", 1) and e["aps"] > 0, lambda e: f"{e.get('aps')} Zugänge, {e.get('mgmt_frames')} Pakete, {e.get('dropped')} verworfen")
    add("Bluetooth-Messung", last("bt_end"), lambda e: e.get("rc") == 0 and e["unique"] > 0, lambda e: f"{e.get('unique')} Adressen")
    add("Dauerlauf", last("soak_end"), lambda e: e["free_change"] > -2048, lambda e: f"{e['rounds']} Runden, Speicher {e['free_change']:+} Byte")
    add("Speicher unter Last", last("heap_load", tag="soak"), lambda e: e["min_free"] > 25000, lambda e: f"mindestens {e['min_free'] // 1024} KB frei, Block {e['min_largest'] // 1024} KB")
    bench = [e["aps"] for e in events if e.get("t") == "bench"]
    out.append(("WLAN ohne Bluetooth", "ok" if bench else "fehlt", f"im Mittel {sum(bench) / len(bench):.1f} Zugänge" if bench else ""))
    add("Übertragung zum iPhone", last("through"), lambda e: e.get("kbit_s", 0) > 50, lambda e: f"{e.get('kbit_s')} kbit/s")
    for busy, n in ((0, "WLAN bei ruhiger Verbindung"), (1, "WLAN bei voller Verbindung")):
        c = [e["aps"] for e in events if e.get("t") == "coex" and e.get("busy") == busy]
        out.append((n, "ok" if c else "fehlt", f"im Mittel {sum(c) / len(c):.1f} Zugänge" if c else ""))
    loss = next((e["text"] for e in reversed(events) if e.get("t") == "note" and e["text"].startswith("loss ")), None)
    out.append(("Verbindungsabrisse", "fehlt" if not loss else "ok" if "missing=0 " in loss else "auffällig", loss or ""))
    resets = sum(e.get("t") == "info" and e.get("reset") in (4, 5, 6, 7, 9) for e in events)
    out.append(("Abstürze", "fehlt" if not any(e.get("t") == "info" for e in events) else "ok" if not resets else "auffällig", f"{resets} unerwartete Neustarts"))
    return out


# ---------------------------------------------------------------- Gerät
class Tool:
    def __init__(self, port, before, out):
        self.port, self.before, self.out = port, before, Path(out); self.out.mkdir(parents=True, exist_ok=True)
        self.state_file = self.out / "stand.json"
        self.state = json.loads(self.state_file.read_text("utf-8")) if self.state_file.exists() else {}
        self.log = open(self.out / "protokoll.txt", "a", encoding="utf-8", errors="replace"); self.identified = None
        self.note(f"=== Werkzeug {VERSION} gestartet, {sys.platform}, Python {sys.version.split()[0]}")

    def note(self, t): self.log.write(f"{datetime.now():%Y-%m-%d %H:%M:%S} {t}\n"); self.log.flush()
    def save(self, **kv): self.state.update(kv); self.state_file.write_text(json.dumps(self.state, indent=1, ensure_ascii=False), "utf-8")

    def find_port(self):
        if self.port: return self.port
        from serial.tools import list_ports
        while True:
            ports = [p for p in list_ports.comports() if p.vid is not None]
            likely = [p for p in ports if p.vid in USB]
            if len(likely) == 1: p = likely[0]
            elif len(ports) == 1: p = ports[0]
            elif ports:
                for i, x in enumerate(ports, 1): say(f"  {i}: {x.device}  {x.description}")
                a = ask("Welcher Anschluss ist der Stick? Nummer (im Zweifel Stick abziehen, Enter drücken und vergleichen):")
                if not a.isdigit() or not 1 <= int(a) <= len(ports): continue
                p = ports[int(a) - 1]
            else:
                for v in without_driver(): say(f"\nWindows sieht den Stick, aber der Treiber fehlt. Bitte installieren und den Stick neu einstecken:\n  {USB[v]}"); self.note(f"Treiber fehlt fuer {v:04x}")
                say("\nKein Stick gefunden. Prüfe bitte:\n  - Steckt das USB-Kabel direkt im PC und kann es Daten übertragen (nicht nur laden)?\n  - Ist der Stick eingeschaltet (Taste links kurz drücken)?\n"
                    "  - Hilft beides nicht: Windows-Update einmal suchen lassen, es bringt den Treiber meist selbst mit.")
                if ask("Enter = nochmal suchen, e = abbrechen:").lower() == "e": raise Stop("Kein Stick angeschlossen.")
                continue
            self.note(f"USB {p.vid:04x}:{p.pid:04x} {p.description}"); self.usb = f"{p.vid:04x}:{p.pid:04x}"; self.port = p.device; say(f"Stick gefunden an {p.device}."); return self.port

    @contextlib.contextmanager
    def rom(self):
        """Verbindung zum fest eingebauten Ladeprogramm des Chips. Ändert nichts am Flash."""
        from esptool.cmds import detect_chip
        esp = None
        for i in range(3):
            try: esp = detect_chip(self.port, connect_mode=self.before, connect_attempts=5); break
            except Exception as e:
                self.note(f"Verbindung fehlgeschlagen: {e}")
                if i == 2: raise Stop(f"Keine Verbindung zum Stick: {e}\nSchließe andere Programme, die den Anschluss nutzen (Arduino, Browser-Flasher), und starte neu.")
                ask("Keine Verbindung. Kabel ab- und wieder anstecken, dann Enter:")
        try: yield esp
        finally:
            with contextlib.suppress(Exception): esp._port.close()

    def read_ident(self):
        from esptool.cmds import detect_flash_size, load_ram
        with self.rom() as esp:
            chip, mac = esp.CHIP_NAME, ":".join(f"{b:02x}" for b in esp.read_mac()); package = esp.get_pkg_version() if chip == "ESP32" else -1
            size = detect_flash_size(esp) if chip == "ESP32" else None
            flash = int(size[:-2]) * 1048576 if size and size.endswith("MB") else 0
            ident = None
            if package == 5 and flash == FLASH:
                load_ram(esp, str(HERE / "nexus-ident.bin"))
                esp._port.baudrate = 115200; esp._port.timeout = 0.5; buf, end = b"", time.time() + 12
                while time.time() < end and buf.count(b"IDENT,") < 3: buf += esp._port.read(512)
                ident = parse_ident(buf.decode("latin-1"))
        return chip, package, flash, mac, ident

    def identify(self):
        say("\n--- Schritt 1: Stick erkennen (liest nur, verändert nichts) ---"); self.find_port()
        chip, package, flash, mac, ident = self.read_ident(); code, why = verdict(chip, package, flash, ident)
        self.note(f"IDENT chip={chip} package={package} flash={flash} ident={ident} verdict={code}")
        self.save(ident={"chip": chip, "package": package, "flash": flash, "ident": ident, "usb": getattr(self, "usb", None), "verdict": code}, geraet=hashlib.sha256(mac.encode()).hexdigest()[:16])
        say(f"Ergebnis: {why}")
        if code == "PLUS1?":
            say("Das kann an der alten Firmware liegen. Schau bitte auf das Gerät: Display etwa 1,1 Zoll (rund 25 x 14 mm Bild), Aufdruck 'M5StickC Plus'.")
            code = "PLUS1" if yes("Trifft beides zu?") else "NEIN"; self.save(sichtpruefung=code)
        self.identified = code
        if code != "PLUS1": self.export(); raise Stop("Es wird nichts installiert, der Stick ist unverändert. Schick mir bitte das Testpaket, dann sehen wir weiter.")
        return code

    def esptool(self, baud, *args):
        cmd = [sys.executable, "-I", "-m", "esptool", "--chip", "esp32", "-p", self.port, "-b", str(baud), "--before", self.before, "--after", "hard-reset" if self.before == "default-reset" else "no-reset", *map(str, args)]
        self.note("esptool " + " ".join(map(str, args[:2])) + f" mit {baud} Baud"); r = subprocess.run(cmd); self.note(f"Rückgabe {r.returncode}"); return r.returncode == 0
    def esptool_any(self, *args):
        for b in dict.fromkeys([self.state.get("baud"), *BAUDS]):
            if b and self.esptool(b, *args): self.save(baud=b); return b
            say("Das hat nicht geklappt, ich versuche es langsamer." if b != BAUDS[-1] else "")
        raise Stop("Die Übertragung schlägt bei jeder Geschwindigkeit fehl. Anderes Kabel oder anderer USB-Anschluss hilft oft.")

    def backup(self):
        say("\n--- Schritt 2: Alte Firmware (Bruce) sichern ---")
        f = Path(self.state.get("backup", {}).get("datei") or self.out / "bruce-sicherung.bin")
        if self.state.get("backup", {}).get("geraet") == self.state["geraet"] and f.exists() and hashlib.sha256(f.read_bytes()).hexdigest() == self.state["backup"]["sha256"]:
            say("Eine geprüfte Sicherung dieses Sticks liegt schon vor."); return
        say("Der jetzige Inhalt wird vollständig gesichert. Das ist dein Rückweg. Dauer je nach Kabel 1 bis 8 Minuten.")
        if f.exists(): f = self.out / f"bruce-sicherung-{datetime.now():%Y%m%d-%H%M%S}.bin"
        tmp = f.with_suffix(".teil"); self.esptool_any("read-flash", "0", hex(FLASH), tmp); data = tmp.read_bytes(); n = check_backup(data)
        say("Vergleiche die Sicherung noch einmal mit dem Stick ..."); self.esptool_any("verify-flash", "0", tmp); tmp.replace(f)
        self.save(backup={"datei": str(f), "sha256": hashlib.sha256(data).hexdigest(), "geraet": self.state["geraet"], "partitionen": n})
        say(f"Gesichert und geprüft: {f}\nDie Datei kann WLAN-Passwörter enthalten. Behalte sie für dich, sie kommt nicht ins Testpaket.")

    def write(self, *args):
        """Schreibt und liest zur Kontrolle alles zurück. Bricht es ab, bleibt der Stick über USB erreichbar."""
        try: self.esptool_any("write-flash", *args); self.esptool_any("verify-flash", *args[-2:])
        except Stop as e: raise Stop(f"{e}\nDer Stick ist nicht defekt, aber noch nicht vollständig beschrieben. Starte dieselbe Datei einfach noch einmal.")

    def install(self):
        say("\n--- Schritt 3: NEXUS installieren ---")
        if self.identified != "PLUS1": raise Stop("Installation nur nach eindeutiger Erkennung in diesem Durchlauf.")
        fw = HERE / "nexus-probe.bin"; want = (HERE / "nexus-probe.sha256").read_text().split()[0]
        if hashlib.sha256(fw.read_bytes()).hexdigest() != want: raise Stop("Die Firmware-Datei ist beschädigt. Bitte das Paket neu entpacken.")
        if not (self.state.get("backup", {}).get("geraet") == self.state["geraet"] and Path(self.state["backup"]["datei"]).exists()): raise Stop("Erst sichern, dann installieren.")
        say("Der Stick ist erkannt und gesichert. Jetzt wird sein kompletter Speicher durch NEXUS ersetzt.")
        if not yes("NEXUS installieren?"): raise Stop("Nicht installiert, der Stick ist unverändert.")
        self.write("--erase-all", "0x0", fw); self.save(installiert=datetime.now().isoformat(timespec="seconds")); say("Installiert. Der Stick startet jetzt mit NEXUS.")

    def restore(self):
        say("\n--- Alte Firmware wiederherstellen ---"); b = self.state.get("backup")
        if not b or not Path(b["datei"]).exists():
            f = Path(ask("Hier liegt keine Sicherung. Ziehe die Datei bruce-sicherung.bin in dieses Fenster und drücke Enter (nur Enter = abbrechen):").strip('"') or "-")
            if not f.is_file(): raise Stop("Keine Sicherung gewählt, nichts verändert.")
            b = {"datei": str(f), "sha256": hashlib.sha256(f.read_bytes()).hexdigest(), "geraet": None}
        data = Path(b["datei"]).read_bytes(); check_backup(data)
        if hashlib.sha256(data).hexdigest() != b["sha256"]: raise Stop("Die Sicherungsdatei wurde verändert und wird nicht benutzt.")
        self.identify()
        if b["geraet"] is None and not yes("Stammt diese Sicherung sicher von genau diesem Stick?"): raise Stop("Nichts verändert.")
        if b["geraet"] not in (None, self.state["geraet"]): raise Stop("Die Sicherung stammt von einem anderen Stick.")
        if not yes("NEXUS wird durch die Sicherung ersetzt. Fortfahren?"): raise Stop("Nichts verändert.")
        self.write("0x0", b["datei"]); self.save(installiert=None); say("Die alte Firmware ist wieder auf dem Stick.")

    # ------------------------------------------------------------ Tests
    @contextlib.contextmanager
    def console(self):
        import serial
        s = serial.serial_for_url(self.port, do_not_open=True); s.baudrate, s.timeout = 115200, 0.2
        with contextlib.suppress(Exception): s.dtr = s.rts = False                 # sonst startet der Stick beim Öffnen neu oder bleibt im Ladeprogramm
        s.open(); self.buf = b""
        try: yield s
        finally: s.close()
    def lines(self, s):
        self.buf += s.read(max(1, getattr(s, "in_waiting", 0) or 1)); *done, self.buf = self.buf.split(b"\n")
        for raw in done:
            t = raw.decode("utf-8", "replace").rstrip("\r"); self.note("< " + t); e = None; i = t.find("@{")
            if i >= 0:
                with contextlib.suppress(ValueError): e = json.JSONDecoder().raw_decode(t[i + 1:])[0]
            yield e
    def wait(self, s, want, timeout, show=None):
        end, got = time.time() + timeout, []
        while time.time() < end:
            for e in self.lines(s):
                if e is None: continue
                got.append(e)
                if show: show(e)
                if want(e): return got
        return None
    def run(self, s, cmd, timeout=60, show=None):
        self.note("> " + cmd); s.write((cmd + "\n").encode()); name = re.match("[a-z]+", cmd)[0]
        r = self.wait(s, lambda e: e.get("t") == "done" and e.get("cmd") == name, timeout, show)
        if r is None: say(f"  '{cmd}': keine vollständige Antwort. Ich mache weiter, das steht im Protokoll."); self.note(f"ZEITÜBERSCHREITUNG {cmd}")
        return r or []
    def answer(self, key, text): a = yes(text); self.save(antworten={**self.state.get("antworten", {}), key: a}); self.note(f"ANTWORT {key}={a}"); return a

    def hardware_tests(self):
        say("\n--- Schritt 4: Automatische Tests am PC (etwa 4 Minuten) ---"); self.find_port()
        with self.console() as s:
            s.write(b"\ninfo\n")
            if self.wait(s, lambda e: e.get("t") == "info", 20) is None: raise Stop("NEXUS antwortet nicht. Stick mit der linken Taste einschalten und '2 NEXUS testen' noch einmal starten.")
            self.run(s, "info")
            say("Display: Es erscheinen Rot, Grün, Blau und Weiß mit Beschriftung."); self.run(s, "display", 20); self.answer("display", "Waren Farben und Beschriftung richtig?")
            say("Tasten: Drücke jetzt innerhalb von 10 Sekunden kurz beide Tasten (große Taste vorne, kleine rechts)."); r = self.run(s, "buttons", 15)
            say("  Tasten: " + ("beide erkannt" if any(e.get("a") and e.get("b") for e in r) else "nicht beide erkannt"))
            ask("Infrarot: Halte die iPhone-Frontkamera vor die Stirnseite des Sticks. Mit Enter blinkt die Infrarot-LED 4 Sekunden."); self.run(s, "irtest", 15); self.answer("infrarot", "War ein Blinken zu sehen?")
            for cmd, label, t in (("wifi", "WLAN", 40), ("bt 10", "Bluetooth", 40), ("energy", "Stromverbrauch", 30)): say(f"{label} ..."); self.run(s, cmd, t)
            say("Dauerlauf, 8 Runden, gut eine Minute ..."); self.run(s, "soak 8", 240, lambda e: e.get("t") == "soak" and say(f"  Runde {e['round']}: {e['aps']} WLANs, {e['bt']} Bluetooth, {e['free'] // 1024} KB frei"))
            say("Vergleichsmessung ohne Bluetooth, der Stick startet dafür zweimal neu ..."); self.note("> mode 2"); s.write(b"mode 2\n")
            if self.wait(s, lambda e: e.get("t") == "bench_end", 90) is None or self.wait(s, lambda e: e.get("t") == "ready", 30) is None: say("  Vergleichsmessung unvollständig.")
        self.save(tests=datetime.now().isoformat(timespec="seconds")); say("Automatische Tests fertig.")

    def phone_tests(self):
        say("\n--- Schritt 5: iPhone-Test (etwa 6 Minuten) ---\nDas Kabel bleibt stecken, das Protokoll läuft am PC mit."); self.find_port()
        with self.console() as s:
            self.note("> mode 1"); s.write(b"\nmode 1\n")
            if self.wait(s, lambda e: e.get("t") == "ready" and e.get("mode") == 1, 30) is None: raise Stop("Der Stick ist nicht in den WLAN-Modus gewechselt.")
            say("\n  1. Auf dem Stick stehen jetzt ein WLAN-Name (NEXUS-...) und darunter ein Passwort.\n  2. iPhone: Einstellungen > WLAN > dieses Netz wählen, Passwort eintippen. 'Kein Internet' ist normal, verbunden bleiben.\n"
                "  3. Safari öffnen und eintippen:  http://192.168.4.1\n  4. Oben 'Verbinden' tippen, dann unten 'Test' und 'Komplette Messreihe starten'.\n  5. Safari offen lassen, bis 'Messreihe fertig' erscheint. Ich melde mich hier von selbst.")
            show = lambda e: say(f"  empfangen: {e['t']}") if e.get("t") in ("through", "coex_end", "soak_end", "loss_begin", "loss_end") else None
            r = self.wait(s, lambda e: e.get("t") == "note" and e.get("text", "").startswith("loss "), 1500, show)
            say("iPhone-Messreihe vollständig." if r else "Keine vollständige Messreihe innerhalb von 25 Minuten. Das bisher Gemessene ist gespeichert.")
            self.answer("iphone", "Ließ sich die Seite auf dem iPhone gut bedienen?"); note = ask("Ist dir etwas aufgefallen? Kurz beschreiben oder Enter:"); self.save(bemerkung=note)
            self.note("> mode 0"); s.write(b"mode 0\n"); self.wait(s, lambda e: e.get("t") == "ready", 30)
        self.save(iphone=bool(r))

    def battery(self):
        say("\n--- Akkutest ---"); self.find_port()
        with self.console() as s:
            rows = [e for e in self.run(s, "battlog", 120) if e.get("t") == "batt_row"]; b = battery_summary(rows)
            if b: self.save(akku=b); say(f"Letzte Messung: {b['stunden']} Stunden, {b['start_v']} V bis {b['ende_v']} V" + ("" if b["bis_leer"] else ", Akku war noch nicht leer"))
            if not yes("Neue Messung starten? Sie überschreibt die letzte. Der Stick sollte voll geladen sein"): return
            p = 1 if yes("Mit WLAN-Messung alle 30 Sekunden? (nein = nur Bereitschaft)") else 0; self.note(f"> batt {p}"); s.write(f"batt {p}\n".encode())
            self.wait(s, lambda e: e.get("state") == "unplug_now", 10)
        say("Zieh jetzt das USB-Kabel ab. Lass den Stick liegen, bis er ausgeht, lade ihn und wähle diesen Punkt noch einmal.")

    # ------------------------------------------------------------ Paket
    def export(self):
        say("\n--- Testpaket packen ---"); self.log.flush(); raw = (self.out / "protokoll.txt").read_text("utf-8").splitlines(); clean = sanitize(raw); events = []
        for l in clean:
            i = l.find("@{")
            if i >= 0:
                with contextlib.suppress(ValueError): events.append(json.loads(l[i + 1:]))
        table = judge(events); st = {k: v for k, v in self.state.items() if k != "backup"}; st["sicherung"] = {k: self.state["backup"][k] for k in ("sha256", "partitionen")} if "backup" in self.state else None
        width = max(len(t[0]) for t in table); report = [f"NEXUS Testbericht, Werkzeug {VERSION}, {datetime.now():%d.%m.%Y %H:%M}", ""] + [f"{n:<{width}}  {s:<10} {v}" for n, s, v in table]
        report += ["", *(f"Antwort {k}: {'ja' if v else 'nein'}" for k, v in self.state.get("antworten", {}).items()), f"Bemerkung: {self.state.get('bemerkung', '')}", f"Akku: {self.state.get('akku', 'nicht gemessen')}"]
        f = self.out / f"NEXUS-Testpaket-{datetime.now():%Y%m%d-%H%M%S}.zip"
        with zipfile.ZipFile(f, "w", zipfile.ZIP_DEFLATED) as z: z.writestr("bericht.txt", "\n".join(report)); z.writestr("protokoll.txt", "\n".join(clean)); z.writestr("stand.json", json.dumps(st, indent=1, ensure_ascii=False))
        say("\n".join(report)); say(f"\nTestpaket: {f}\nNetznamen, Gerätenamen und Adressen sind durch Platzhalter ersetzt. Die Sicherung ist nicht enthalten.")
        if sys.platform == "win32" and sys.stdin.isatty(): subprocess.Popen(["explorer", f"/select,{f}"])
        return f


def main(argv=None):
    a = argparse.ArgumentParser(); a.add_argument("--port"); a.add_argument("--before", default="default-reset"); a.add_argument("--out", default=None); a.add_argument("aktion", nargs="?", choices=["installieren", "testen", "wiederherstellen"]); a = a.parse_args(argv); stay_awake()
    old = HERE.parent / "NEXUS-Ergebnisse"; a.out = a.out or str(old if (old / "stand.json").exists() else Path.home() / "NEXUS")   # außerhalb des Pakets und von OneDrive, damit die Sicherung bleibt und lokal bleibt
    for f in (sys.stdout, sys.stderr):
        with contextlib.suppress(Exception): f.reconfigure(encoding="utf-8", errors="replace")
    t = Tool(a.port, a.before, a.out); say(f"NEXUS Werkzeug {VERSION} für den M5StickC Plus (auch v1.1)\nErgebnisse landen in: {t.out}")
    setup = lambda: (t.identify(), t.backup(), t.install(), say("\nFertig. Als Nächstes: '2 NEXUS testen' doppelklicken."))
    tests = lambda: (t.hardware_tests(), t.phone_tests(), t.export())
    menu = {"1": ("Erkennen, sichern, installieren", setup), "2": ("Testen und Testpaket packen", tests), "3": ("Nur erkennen, verändert nichts", t.identify),
            "4": ("Akkulaufzeit messen oder auslesen", t.battery), "5": ("Testpaket packen", t.export), "6": ("Alte Firmware wiederherstellen", t.restore)}
    first = {"installieren": "1", "testen": "2", "wiederherstellen": "6"}.get(a.aktion)
    while True:
        if first: c = first
        else: say("\n" + "\n".join(f"  {k}  {v[0]}" for k, v in menu.items()) + "\n  0  Beenden"); c = ask("Auswahl:")
        if c == "0": return
        if c not in menu: continue
        try: menu[c][1]()
        except Stop as e: t.note(f"ABBRUCH {e}"); say(f"\nAngehalten: {e}")
        except KeyboardInterrupt: t.note("ABBRUCH durch Benutzer"); say("\nAbgebrochen.")
        except Exception as e:
            import traceback; t.note(traceback.format_exc()); say(f"\nUnerwarteter Fehler: {e}\nEr steht im Protokoll. Menüpunkt 5 packt das Testpaket.")
            if first:
                with contextlib.suppress(Exception): t.export()
        if first: return


if __name__ == "__main__": main()
