# Prüfstand 0.3.2

**Auf echter Hardware ist noch nichts gelaufen.** „Emulator“ heißt: echte Firmware in QEMU, Web-App in Chromium, Verbindung über Netzwerk statt Funk.

| Bereich | Softwaretest | Emulator | Echte Hardware |
| --- | --- | --- | --- |
| Übertragung ohne Verlust | bestanden | 300 Einträge, 5 Abrisse, 0 verloren | offen |
| Automatischer Abgleich | bestanden | beide Richtungen, Abriss, Neustart, 1.500 Einträge in Portionen, geleerter Browser | offen |
| Verschlüsselung | bestanden, Gegenprobe mit OpenSSL | Paket unlesbar, fremdes Handy kann es nicht öffnen | offen |
| Löschen und Verfall | – | nach Abholung, 7 Tagen, 20 Starts und Stromausfall leer | offen |
| Sicherung zusammenführen | bestanden | bestanden | offen |
| Adresswechsel, Abriss der Browser-Datenbank | in Chromium bestanden | – | Safari und Bluefy offen |
| Infrarot-Codes | bestanden, Vergleich mit Aufnahmen | kein IR-Sender im Emulator | offen |
| Sichern, Installieren, Wiederherstellen | bestanden | Inhalt Byte für Byte gleich | offen |
| Ablehnung falscher Hardware | bestanden | nichts geschrieben | offen |
| Windows-Paket | alle vier Startdateien in echter Windows-Konsole bestanden (Windows Server auf GitHub) | Sichern, Installieren, Wiederherstellen und Ablehnen unter Windows bestanden, Chip emuliert | USB-Treiber und Stick offen |
| WLAN, Bluetooth, Display, Akku, Ausschalten | – | nicht möglich | offen |
| Flash-Löschen bei laufendem Funk | – | nicht möglich | offen |
