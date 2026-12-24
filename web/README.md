# NEXUS Web-App

Bedienoberfläche für die NEXUS-Firmware auf dem M5StickC Plus (v1.1). Eine einzige HTML-Datei, ohne Konto, ohne Cloud, ohne Tracking.

**Datenschutz:** Messdaten, Geräte und Fernbedienungen liegen nur im Speicher des Browsers auf dem iPhone. Die Seite verbietet sich über ihre Content-Security-Policy (`connect-src 'none'`) jede Verbindung zu Servern. GitHub liefert nur die Seite aus und sieht dabei wie jeder Webserver die IP-Adresse des Aufrufs.

## Verbindung

| Weg | Browser | Adresse |
| --- | --- | --- |
| Bluetooth | Bluefy (kostenlos im App Store) | diese Seite |
| WLAN | Safari | `http://192.168.4.1` im WLAN des Sticks |

Beide Wege zeigen dieselbe Oberfläche und nutzen dasselbe Datenformat. Browser trennen ihre Speicher nach App und Adresse. Der Stick kann beide nach Zustimmung automatisch abgleichen. Prüfstand: [dokumentation/pruefstand.md](../dokumentation/pruefstand.md).

## Entwickeln

`node build.mjs` erzeugt `../docs/`, `node --test tests/*.test.mjs` prüft die Logik. Node 22, keine Abhängigkeiten.

## Fremde Daten

Siehe [NOTICE.md](../NOTICE.md).
