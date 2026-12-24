# Aufbau und Arbeitsweise

## GitHub Pages

Quelle: Settings → Pages → Branch `main`, Ordner **`/docs`**. In `docs/` liegen `index.html`, `sw.js`, `.nojekyll` und `docs/index.html`, eine Weiterleitung von der anfangs genutzten Adresse `/NEXUS/docs/`.
`_config.yml` im Hauptverzeichnis ist die zweite Sicherung: Steht die Quelle auf `/ (root)`, liefert Pages trotzdem nur die Web-App aus, dann unter `/NEXUS/docs/`. Der Browserspeicher hängt an der Domain, nicht am Pfad. Ein Wechsel der Quelle verliert also keine Daten.

## Nichts Privates im Repository

1. `.gitignore` schließt Abbilder, Sicherungen, Testpakete, Protokolle und Exporte aus.
2. `tools/check_public.py` prüft Dateinamen, Dateitypen und Inhalte. Einmalig einrichten: `git config core.hooksPath .githooks`. Danach läuft es vor jedem Commit.
3. Dieselbe Prüfung läuft bei jedem Push auf GitHub. Sie meldet einen Fehler erst nach dem Hochladen und ersetzt Punkt 2 nicht.

## Bauen

- Web-App: `cd web && npm run build` schreibt `docs/` und `firmware/probe/main/stick.html.gz` (Node 22, keine Abhängigkeiten)
- Firmware: danach `cd firmware/probe && idf.py build` (ESP-IDF 5.5.7)
- Windows-Paket: `tools/package/build_package.py`. GitHub baut es bei jeder Änderung und prüft es unter Windows (Actions → Windows-Paket → Artifacts). Im Repository selbst liegen keine fertigen Pakete.

## Zwei Browser, ein iPhone

iOS trennt den Speicher nach App und Adresse. Jede Datenbank hat daher eine zufällige Kennung und zählt ihre Änderungen. Der Stick merkt sich, welche Datenbank was enthält.

**Automatischer Abgleich:** Nach einer Zustimmung in jedem der beiden Browser legt die App beim Verbinden fehlende Einträge komprimiert auf dem Stick ab. Der andere Browser holt sie ab und speichert sie. Erst dann löscht der Stick das Paket.

- Geht ein Paket verloren, berechnet der Absender es neu. Er löscht nie eigene Daten.
- Passt nicht alles hinein (rund 84 KB komprimiert), folgt der Rest beim nächsten Mal.
- Gelöschte Messdaten werden dem anderen Browser nicht weggenommen, gelöschte Fernbedienungen und Notizen schon.
- Das Paket ist von Browser zu Browser verschlüsselt, siehe [sicherheit.md](sicherheit.md).

## Speicheraufteilung (4 MB)

| Bereich | Größe | Zweck |
| --- | --- | --- |
| `nvs` | 24 KB | Betriebsart, WLAN-Passwort des Sticks, Kopplungen, zugelassene Geräte. Bleibt beim Aktualisieren erhalten |
| `ota_0`, `ota_1` | je 1.792 KB | Firmware, zweiter Platz für Updates |
| `spool` | 320 KB | 32 KB Akkuprotokoll, 264 KB Abgleich (drei Pakete), 24 KB gerettete Messwerte |
| `coredump` | 64 KB | Absturzbericht |
