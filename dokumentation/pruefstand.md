# Prüfstand 0.3.1

**Auf echter Hardware ist noch nichts gelaufen.** „Emulator“ heißt: echte Firmware in QEMU, Web-App in Chromium, Verbindung über Netzwerk statt Funk.

| Bereich | Softwaretest | Emulator | Echte Hardware |
| --- | --- | --- | --- |
| Übertragung ohne Verlust | bestanden | 300 Einträge, 5 Abrisse, 0 verloren | offen |
| Automatischer Abgleich | bestanden | beide Richtungen, Abriss, Neustart, 1.500 Einträge in Portionen, geleerter Browser | offen |
| Sicherung zusammenführen | bestanden | bestanden | offen |
| Infrarot-Codes | bestanden, Vergleich mit Aufnahmen | kein IR-Sender im Emulator | offen |
| Sichern und Installieren | bestanden | Inhalt Byte für Byte gleich | offen |
| Ablehnung falscher Hardware | bestanden | nichts geschrieben | offen |
| Nur Web-App auf Pages | mit Jekyll 3.10 nachgestellt | – | – |
| WLAN, Bluetooth, Display, Akku, Ausschalten | – | nicht möglich | offen |
| Flash-Löschen bei laufendem Funk | – | nicht möglich | offen |
| Safari und Bluefy | nicht geprüft | nur Chromium | offen |
| Windows-Werkzeug unter Windows | nicht geprüft | – | offen |
