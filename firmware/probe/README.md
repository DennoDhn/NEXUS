# NEXUS Probe 0.3.2

Mess-Firmware für den M5StickC Plus (erste Generation, auch v1.1). ESP-IDF 5.5.7, C, NimBLE.
**Bestätigt:** Build, Emulator (Start, Befehle, Übertragungsprotokoll, Weboberfläche über Netzwerk). **Nicht bestätigt:** alles mit Funk, Display, Akku, Infrarot.

- Installieren: `tools/` beziehungsweise `NEXUS-Windows.zip`
- Bauen: zuerst `node web/build.mjs` (erzeugt `main/stick.html.gz`), dann `idf.py build`
- Befehle per USB (115200 Baud, eine Zeile je Befehl): `info wifi bt all soak coex loss through energy batt battlog heap display buttons irtest mode off stop`
- `mode 0` Bluetooth, `mode 1` eigenes WLAN mit Oberfläche auf http://192.168.4.1, `mode 2` eine Vergleichsmessung ohne Bluetooth. A beim Einschalten halten wechselt zwischen 0 und 1.
- Taste B 2 Sekunden: Ausschalten
- Alle Befehle und das Paketformat: [dokumentation/protokoll.md](../../dokumentation/protokoll.md)
- `CONFIG_NX_EMU_NET` nur für QEMU
