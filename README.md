# NEXUS

Eigene Firmware für den **M5StickC Plus (v1.1)** und eine Web-App fürs iPhone. Der Stick misst und sendet, das iPhone steuert, speichert und zeigt an.

- WLAN- und Bluetooth-Umgebung untersuchen, Geräte im eigenen Heimnetz erfassen
- Universelle Infrarot-Fernbedienung: 285 Profile, .ir-Import, eigene Fernbedienungen, Favoriten
- Exporte für ChatGPT und Claude, auf Wunsch mit Platzhaltern statt Namen und Adressen
- Keine Cloud, kein Konto, keine laufenden Kosten

> **Stand 0.3.2:** in Software und Emulator geprüft, **noch nicht auf echter Hardware**. Einzelheiten: [Prüfstand](dokumentation/pruefstand.md). Diese Version ist für die Hardwaretests eingefroren, bekannte Fehler stehen unter [Offene Punkte](dokumentation/offene-punkte.md).

## Verbinden

| Weg | Auf dem iPhone | Adresse |
| --- | --- | --- |
| Bluetooth | Bluefy (kostenlos im App Store) | <https://dennodhn.github.io/NEXUS/> |
| WLAN | Safari, im WLAN des Sticks | `http://192.168.4.1` |

Taste A beim Einschalten halten wechselt zwischen beiden Wegen.

## Aufbau

| Ordner | Inhalt |
| --- | --- |
| `docs/` | Fertige Web-App. **Nur dieser Ordner wird über GitHub Pages veröffentlicht.** |
| `web/` | Quelltext, Daten und Tests der Web-App |
| `firmware/probe/` | NEXUS-Firmware |
| `firmware/ident/` | Prüfprogramm zur Modellerkennung, läuft nur im Arbeitsspeicher |
| `tools/` | Windows-Werkzeug zum Sichern, Installieren, Testen und Wiederherstellen |
| `dokumentation/` | Aufbau, Protokoll, Sicherheit, Prüfstand und offene Punkte |

## Datenschutz

Messdaten liegen nur auf dem iPhone. Einzige Ausnahme ist der automatische Abgleich, der nach Zustimmung neue Einträge kurz und Ende-zu-Ende verschlüsselt auf dem Stick zwischenlagert ([Sicherheit](dokumentation/sicherheit.md)). Die veröffentlichte Seite darf keinen Server kontaktieren (`connect-src 'none'`). Messdaten, Sicherungen und Zugangsdaten gehören nicht in dieses Repository, `.gitignore` und `tools/check_public.py` sichern das ab.

## Verwendung

Nur für eigene und ausdrücklich freigegebene Netzwerke. NEXUS enthält keine Angriffsfunktionen.

## Lizenz

Eigener Code: **All Rights Reserved**, siehe [LICENSE](LICENSE). Ausnahme ist `tools/nexus_tool.py` (GPL-2.0-or-later). Bestandteile Dritter behalten ihre Lizenzen, siehe [NOTICE.md](NOTICE.md).
