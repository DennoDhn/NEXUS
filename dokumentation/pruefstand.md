# Prüfstand 0.4.0

**Auf echter Hardware ist noch nichts gelaufen.** „Emulator“ heißt: echte Firmware in QEMU, Web-App in Chromium, Verbindung über Netzwerk statt Funk. „Quelltext“ heißt: durch Lesen und Rechnen geprüft.

| Bereich | Softwaretest | Emulator oder echter Browser | Echte Hardware |
| --- | --- | --- | --- |
| Zulassung, Ablehnung, Entzug | bestanden, Gegenprobe mit OpenSSL | bestanden, auch Zugriffe ohne Zulassung | offen |
| Zufällige und beschädigte Nachrichten | bestanden (mit Speicherprüfung) | rund 9.000 Nachrichten, kein Absturz | offen |
| Übertragung ohne Verlust | bestanden | 300 Einträge, 5 Abrisse, 0 verloren | offen |
| Ungespeicherte Messwerte nach Neustart und Ausschalten | bestanden | alle genau einmal angekommen; das Ausschalten selbst ist nachgebildet | offen |
| Automatischer Abgleich | bestanden | beide Richtungen, Abriss, Neustart, 1.300 Einträge in Portionen | offen |
| Verfall und Bereinigung | – | zu alte, fremde und unterbrochene Pakete vollständig gelöscht | offen |
| Übernahme der Daten von 0.3.2 | bestanden | Datenbank und Sicherung unverändert übernommen (Chromium) | Safari und Bluefy offen |
| ALL-IN: Bericht, Vergleich, Export | bestanden, mit erfundenen Messdaten | Oberfläche bestanden | Messung selbst offen |
| Heimnetz: Dienste und Beschreibung | bestanden, 50.000 beschädigte Antworten | gegen Testgerät im Netz des Emulators bestanden | offen |
| Infrarot-Codes, auch Gedrückthalten | bestanden, Vergleich mit Aufnahmen | kein IR-Sender im Emulator | offen |
| Sichern, Installieren, Aktualisieren, Wiederherstellen | bestanden | Inhalt Byte für Byte geprüft | offen |
| Ablehnung falscher Hardware, USB-Freigabe | bestanden | bestanden | offen |
| Windows-Paket | Startdateien in echter Windows-Konsole (Windows Server auf GitHub) | ganzer Ablauf unter Windows, Chip emuliert | USB-Treiber und Stick offen |
| WLAN- und Bluetooth-Empfang, Display, Tasten, Akku, Ausschalten | nur Quelltext | nicht möglich | offen |
| Safari (WebKit) | – | hier nicht verfügbar, nicht geprüft | offen |
