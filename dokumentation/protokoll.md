# Verbindungsprotokoll

Bluetooth und WLAN nutzen dieselben Pakete und Befehle. USB (115200 Baud) nimmt die Textbefehle zeilenweise an.

**Stick → iPhone:** Paket `[Zähler][Flags][Daten]`, Datensatz `[Nummer u32][Typ u8][CRC32][Inhalt]`. Typ 1 ist JSON, 2 Füllmaterial für Messungen, 3 ein Paketteil `[Position u32][Daten]`. Der Stick behält jeden Datensatz, bis das iPhone mit `ack <Nummer>` das Speichern bestätigt.

**iPhone → Stick:** Paket `[Flags][Daten]`. Ein Befehl ist Text oder beginnt mit Byte 1 (Infrarot) oder 2 (Paketteil).

| Befehl | Wirkung |
| --- | --- |
| `info`, `wifi`, `bt <s>`, `all` | Zustand, WLAN, Bluetooth, Gesamtanalyse (sendet nie Infrarot) |
| `net\t<Name>\t<Passwort>` | Geräte im eigenen Heimnetz, Passwort wird nicht gespeichert |
| `mode 0/1/2`, `off`, `stop` | Betriebsart, Ausschalten, Abbruch |
| `db <id> <n> <Art> <Schlüssel> <id>:<n> …` | Datenbank meldet Kennung, Änderungszahl, öffentlichen Schlüssel und was sie von anderen enthält |
| `dbdel <id>` | Speicherort vergessen |
| `mail <Unixzeit>`, `fetch <an>`, `maildel <an>/all` | Pakete auflisten und veraltete löschen, abholen, löschen. `clean:1` heißt: gelöscht und leer zurückgelesen |
| `post <an> <von> <Länge> <CRC32> <Kennzeichen> <Unixzeit>` | Paket ankündigen, danach Teile `[2][Position u32][Daten]`, jeder wird bestätigt |
| `soak coex loss through energy batt battlog heap display buttons irtest` | Messungen für den Hardwaretest |

**Paketinhalt:** `[2][Nonce 24 Byte][NaCl-Box]`. Darin liegt mit deflate komprimiertes JSON mit Absender, Empfänger und den Einträgen.
