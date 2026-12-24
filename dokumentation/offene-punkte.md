# Offene Punkte

## Bekannte Grenzen von 0.4.0

| Nr. | Grenze | Umgang |
| --- | --- | --- |
| G1 | Bei plötzlichem Stromverlust (Akku leer gerissen, Kabel ohne Akku) gehen Messwerte verloren, die noch kein iPhone gespeichert hat | iPhone beim Messen verbunden lassen. Reguläres Ausschalten rettet sie |
| G2 | Eine Aktualisierung über USB verwirft noch nicht übertragene Messwerte | Das Werkzeug fragt vorher |
| G3 | Der Schlüssel des Sticks liegt unverschlüsselt im Flash | Wer den Stick aufmacht oder per USB ausliest, kann sich als Stick oder als zugelassenes Gerät ausgeben. Gespeicherte Pakete und Messwerte kann er damit nicht lesen |
| G4 | Wer den Stick in der Hand hat, kann ein neues Gerät zulassen | Es sieht nur neue Messungen. Unter „Zugelassene Geräte“ prüfen und entziehen |
| G5 | Der sechsstellige Code schützt nicht vor einem Angreifer, der sich beim ersten Zulassen aktiv zwischen iPhone und Stick setzt und sehr viel rechnet | Dafür müsste er zusätzlich die Bluetooth-Kopplung oder das WLAN-Passwort überwinden |
| G6 | Bluetooth- und Heimnetz-Messung gibt es nur über die Bluetooth-Verbindung | Die App sagt es |

## Hardwaretests

Noch keine Ergebnisse. Reihenfolge: installieren, automatische Tests, iPhone über WLAN, iPhone über Bluetooth, Infrarot am Fernseher, Akku. Jeder Befund kommt mit Beleg aus dem Testpaket hierher und erhält eine Stufe:

| Stufe | Bedeutung |
| --- | --- |
| 1 | Stick startet nicht, stürzt ab, lässt sich nicht ausschalten oder wiederherstellen |
| 2 | Daten gehen verloren oder sind für Fremde zugänglich |
| 3 | Messwerte sind falsch, oder die Verbindung ist unzuverlässig |
| 4 | Bedienung und Darstellung |

## Versionen

- **0.4.0** ist die Version für den ersten Hardwaretest.
- **0.4.x** behebt nur, was die Tests zeigen.
- **0.5.0** entscheidet anhand der Messwerte über Stromsparen, Bluetooth-Messung im WLAN-Modus und Update über Funk.
- **1.0** erst, wenn alle Kernfunktionen am Stick bestätigt sind.

## Referenz 0.3.2

Quelltext: Branch `referenz-0.3.2`, Commit `60ebf4c`.

| Datei | SHA-256 |
| --- | --- |
| `NEXUS-Windows.zip` | `300b1e6c45c7923cb504985e3cc51b4ce31e3de781e5ccfd4ff7afe6f242b63c` |
| `nexus-probe.bin` | `bd6cde532ea59a07060e4a9bda9019b27ca5c94cd82af7697bc559a4b50928f1` |
| `nexus-ident.bin` | `466b313c6927152213cbce9fe8df0c0d2d7c5f3d1fcf1f0ecf395ab621d7e39a` |
