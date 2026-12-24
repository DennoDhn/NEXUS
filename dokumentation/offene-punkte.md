# Offene Punkte für die nächste Fehlerkorrektur

**0.3.2 ist als erste Hardware-Testversion eingefroren** (Quellstand: Commit `60ebf4c`). Bis zum Abschluss der praktischen Tests kommen keine Funktionen hinzu. Hier stehen nur bekannte Fehler und Testergebnisse.

Maßgeblich für die Tests ist genau dieses Paket:

| Datei | SHA-256 |
| --- | --- |
| `NEXUS-Windows.zip` | `300b1e6c45c7923cb504985e3cc51b4ce31e3de781e5ccfd4ff7afe6f242b63c` |
| `nexus-probe.bin` | `bd6cde532ea59a07060e4a9bda9019b27ca5c94cd82af7697bc559a4b50928f1` |
| `nexus-ident.bin` | `466b313c6927152213cbce9fe8df0c0d2d7c5f3d1fcf1f0ecf395ab621d7e39a` |

Pakete aus GitHub Actions entstehen aus demselben Quelltext, werden aber neu gebaut und haben andere Prüfsummen.

## Sicherheit

Gefunden durch Lesen des Quelltexts, nicht durch einen Angriffstest. „Fremdes Gerät“ heißt: Es ist über Bluetooth gekoppelt oder kennt das WLAN-Passwort. Dafür muss jemand einmal das Display gesehen haben. Ohne diese Verbindung geht nichts davon.

### S1 Fremdes Gerät kann Synchronisierungspakete löschen

Der Stick prüft nicht, ob ein verbundenes Gerät am Abgleich beteiligt ist. Es gibt vier Wege:

- `maildel <an>` oder `maildel all` löscht direkt.
- `post <an> …` überschreibt ein vorhandenes Paket, schon bei der Ankündigung.
- `mail <Unixzeit>` mit falscher Uhrzeit lässt alle Pakete verfallen.
- `db …` mit falschen Angaben täuscht vor, der Partner habe die Daten schon. Dann wird nichts gesendet, bis der echte Partner sich wieder meldet.

**Folge:** Der Abgleich verzögert sich oder bleibt aus. Lesen oder unbemerkt fälschen lassen sich Pakete nicht. Der Absender behält seine Daten und sendet bei seiner nächsten Verbindung neu. Hat der Absender seine Daten inzwischen verloren, war das Paket die letzte Kopie.

**Lösungsansatz, noch nicht entschieden:** Löschen, Ersetzen und Melden nur mit einem Nachweis, den der Stick gegen einen bekannten Teilnehmer prüft. Die Uhrzeit eines Geräts darf allein kein Löschen auslösen.

### S2 Fremdes Gerät kann noch nicht gespeicherte Messwerte abrufen und verwerfen

Neue Messwerte warten auf dem Stick, bis ein iPhone sie mit `ack` bestätigt. Der Stick nimmt die Bestätigung von jedem verbundenen Gerät an.

**Folge:** Diese Messwerte fehlen dauerhaft, denn es gibt noch keine Kopie. Schon gespeicherte Daten sind nicht betroffen. Das wiegt schwerer als S1.

### S3 Kopplungen lassen sich nicht einzeln widerrufen

Koppeln ist jederzeit möglich, wenn man das Display sieht. Ein einmal gekoppeltes Gerät behält den Zugang bis zur Neuinstallation. Ein verlorenes iPhone lässt sich nur so aussperren.

### S4 USB zeigt Messungen im Klartext

Wer den Stick per USB anschließt, liest neue Messungen mit und kann Befehle geben. Beim Hardwaretest ist das gewollt.

**Bis zur Korrektur:** Stick nicht unbeaufsichtigt lassen, nur eigene Geräte koppeln, wichtige Messungen in die Dateien-App sichern.

## Ergebnisse der Hardwaretests

Noch keine. Jeder Befund kommt mit Beleg aus dem Testpaket hierher und erhält eine Stufe:

| Stufe | Bedeutung |
| --- | --- |
| 1 | Stick startet nicht, stürzt ab, lässt sich nicht ausschalten oder wiederherstellen |
| 2 | Daten gehen verloren oder sind für Fremde zugänglich |
| 3 | Messwerte sind falsch, oder die Verbindung ist unzuverlässig |
| 4 | Bedienung und Darstellung |

Vorläufig eingestuft: S1 und S2 in Stufe 2, S3 und S4 nach den Tests.
