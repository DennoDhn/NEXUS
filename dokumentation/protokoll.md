# Verbindungsprotokoll 2

Bluetooth und WLAN nutzen dieselben Pakete und Befehle.

**Stick → iPhone:** Paket `[Zähler][Flags][Daten]`, Datensatz `[Nummer u32][Typ u8][CRC32][Inhalt]`. Typ 1 ist JSON, 2 Füllmaterial für Messungen, 3 ein Paketteil `[Position u32][Daten]`, 4 ein geretteter Datensatz `[Sitzung u32][Nummer u32][Typ u8][Inhalt]`. Der Stick behält jeden Datensatz, bis das iPhone mit `ack <Nummer>` das Speichern bestätigt.

**iPhone → Stick:** Paket `[Flags][Daten]`. Ein Befehl ist Text oder beginnt mit Byte 1 (Infrarot einmal), 2 (Paketteil), 3 (Infrarot halten: `[kHz][Länge des ersten Teils u16][Zeiten]`) oder 4 (loslassen).

## Anmeldung

Das iPhone liest zuerst die Sitzungszeile:

`<Sitzung> <erste Nummer> <Zufallswert> <Schlüssel des Sticks> <Zustand> <Nachweis des Sticks> <laufender Befehl> <Schlüssel geretteter Messwerte>`

Zustand: 1 unbekannt, 2 wartet auf Taste, 3 zugelassen, 4 abgelehnt.

1. `pair <id> <Art> <Schlüssel>` fragt einmalig nach Zulassung. Stick und iPhone zeigen denselben Code aus beiden Schlüsseln, Taste A lässt zu, Taste B oder 60 Sekunden lehnen ab.
2. `hello <Sitzung> <Nummer> <id> <Nachweis>` meldet an. Der Nachweis ist HMAC-SHA512 über Zufallswert, Sitzung, Nummer und Kennung mit dem gemeinsamen X25519-Schlüssel. Der Zufallswert gilt für eine Verbindung, ein Mitschnitt nützt also nichts.
3. Der Stick weist sich mit seinem Nachweis aus. Die App bricht ab, wenn er nicht stimmt.

Vorher nimmt der Stick keinen anderen Befehl an und sendet nichts.

## Befehle

| Befehl | Wirkung |
| --- | --- |
| `info`, `wifi <Durchgänge>`, `bt <s>` | Zustand, WLAN, Bluetooth |
| `all <1-3>[\t<Name>\t<Passwort>]` | ALL-IN Schnell, Standard, Detailliert, auf Wunsch mit Heimnetz (sendet nie Infrarot) |
| `net\t<Name>\t<Passwort>` | Geräte im eigenen Heimnetz, Passwort wird nicht gespeichert |
| `mode 0/1/2`, `off`, `stop`, `wifipass` | Betriebsart, Ausschalten, Abbruch, neues WLAN-Passwort |
| `db <n> <id>:<n> …` | eigene Änderungszahl und was die Datenbank von anderen enthält |
| `dbdel <id>` | Zulassung entziehen, löscht auch Pakete und Kopplung |
| `mail`, `fetch <von>`, `maildel <an> <von>`, `maildel all` | Pakete auflisten, abholen, löschen. Nur eigene, `all` ebenso |
| `post <an> <Länge> <CRC32> <Kennzeichen>` | Paket ankündigen, danach Teile `[2][Position u32][Daten]`, jeder wird bestätigt |
| `open <Schlüssel>` | gerettete Messwerte öffnen |
| `soak coex loss through energy batt battlog heap display buttons irtest` | Messungen für den Hardwaretest |

Jede Messung beginnt mit `begin` und endet mit `done`. Fehlt `done`, wurde sie unterbrochen, und die App bewertet sie so.

**USB** (115200 Baud, zeilenweise): Ohne Freigabe nur `info` und `diag`. `diag` fragt am Stick nach Taste A, die Freigabe gilt bis zum Ausschalten.

**Paketinhalt:** `[2][Nonce 24 Byte][NaCl-Box]`. Darin liegt mit deflate komprimiertes JSON mit Absender, Empfänger und den Einträgen.
