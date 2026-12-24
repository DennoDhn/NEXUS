# Bestandsaufnahme und Entscheidungen zu 0.4.0

Ausgangspunkt war 0.3.2 (Branch `referenz-0.3.2`). Grundlage: Lesen des gesamten Quelltexts, Softwaretests und Emulator. **Auf echter Hardware wurde nichts geprüft.**

## Gefundene Probleme

| Nr. | Problem in 0.3.2 | Stufe | In 0.4.0 |
| --- | --- | --- | --- |
| P1 | Jedes verbundene Gerät konnte ungespeicherte Messwerte abholen und verwerfen | kritisch | behoben: Zulassung mit Nachweis |
| P2 | Pakete ließen sich von Fremden löschen, überschreiben und durch falsche Uhrzeit verfallen lassen | kritisch | behoben: nur Beteiligte, keine fremde Uhrzeit |
| P3 | Ungespeicherte Messwerte gingen bei Neustart, Absturz und Ausschalten verloren | kritisch | behoben, außer bei plötzlichem Stromverlust |
| P4 | Kopplungen nicht einzeln widerrufbar | hoch | behoben |
| P5 | USB gab Messungen aus und nahm jeden Befehl an | hoch | behoben: Freigabe mit Taste A |
| P6 | Ein altes Paket verschwand schon bei der Ankündigung eines neuen | hoch | behoben: erst nach vollständigem Ersatz |
| P7 | Aktualisieren hieß alles löschen, auch Kopplungen | hoch | behoben: Einstellungen bleiben |
| P8 | Eine Sicherung von NEXUS wäre als „Bruce“ abgelegt worden | mittel | behoben: Inhalt wird erkannt |
| P9 | WLAN-Messung: ein Durchgang, keine Streuung, Pakete von Nachbarkanälen zählten mit | mittel | behoben: mehrere Durchgänge, Streuung, Kanalbezug |
| P10 | ALL-IN war nur eine Abfolge ohne Fortschritt, Qualität und Abschlussbericht | mittel | neu gebaut |
| P11 | Export ersetzte bekannte Felder; neue Felder wären offen durchgegangen | mittel | umgekehrt: nur Freigegebenes geht hinaus, auch im Testpaket |
| P12 | Infrarot: Gedrückthalten fehlte, doppelte Profile, viele englische Tasten | mittel | behoben |
| P13 | Test-Seite im Hauptmenü, obwohl nur selten gebraucht | gering | jetzt unter Daten |

## Ideen und Entscheidungen

Bewertung: hoch, mittel, gering. „Hardware“ heißt: Der Nutzen steht erst nach einem Test am Stick fest.

| Idee | Nutzen | Machbar | Ressourcen | Aufwand Bau / Pflege | Sicherheit | Bestehendes | Bedienung | Hardware | Entscheidung |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| Zulassung am Stick | hoch | ja | gering | hoch / gering | deutlich besser | neue Zulassung nötig | ein Tastendruck je Browser | nein | **Umgesetzt** |
| Messwerte über Neustart retten | hoch | ja | 16 KB waren schon belegt | mittel / gering | verschlüsselt | – | unsichtbar | teils | **Umgesetzt** |
| ALL-IN mit drei Profilen | hoch | ja | gering | mittel / gering | – | ersetzt das alte | besser | teils | **Umgesetzt** |
| Eigene Geräte, Notizen, Vergleich | hoch | ja | nur iPhone | mittel / gering | im Export geschützt | – | besser | nein | **Umgesetzt** |
| Dienste im Heimnetz (mDNS, UPnP) | mittel | ja | gering | mittel / gering | nur im eigenen Netz | – | besser | ja | **Umgesetzt** |
| Infrarot halten | hoch | ja | gering | gering / gering | – | – | besser | ja | **Umgesetzt** |
| Aktualisieren ohne Löschen | hoch | ja | – | gering / gering | Prüfsumme | – | besser | teils | **Umgesetzt** |
| Firmware-Update über Funk | mittel | Speicherplatz ist da | rund 1,4 MB über Bluetooth, mehrere Minuten | hoch / hoch | braucht Signatur und Rückfall | neues Risiko | besser | ja | **Später**, erst wenn USB-Weg am Stick bestätigt ist |
| Akku: gedrosselter Prozessor, Leichtschlaf | mittel | ja | – | mittel / mittel | – | kann Funk stören | – | ja | **Zunächst praktisch prüfen**, erst Akkumessung |
| Bluetooth-Messung im WLAN-Modus | mittel | ja | geschätzt 60 KB RAM zusätzlich | mittel / mittel | – | kann das Stick-WLAN stören | besser | ja | **Zunächst praktisch prüfen**, freier Speicher am Stick entscheidet |
| Makros für Infrarot | mittel | ja | gering | mittel / gering | – | – | mehr Oberfläche | ja | **Später**, wenn Senden am Gerät bestätigt ist |
| Bluetooth Classic | gering | braucht anderen Bluetooth-Teil | 348 KB Flash zusätzlich (im Build gemessen) | hoch / hoch | – | gefährdet Funktionierendes | – | ja | **Verworfen**: findet nur Geräte im Koppelmodus |
| Weitere Infrarot-Sammlungen | gering | ja | – | mittel / mittel | – | – | Auswahl unübersichtlicher | nein | **Verworfen**: Lizenz unklar oder Qualität ungeprüft; der .ir-Import deckt es ab |
| Windows-Programm mit Fenster | gering | ja | Paket größer | hoch / hoch | – | – | kaum besser als vier Startdateien | nein | **Verworfen** |
| Flash-Verschlüsselung per eFuse | mittel | ja | – | gering / hoch | besser gegen Ausbau | verhindert die Rückkehr zur alten Firmware | – | ja | **Verworfen**: unumkehrbar |
| Einfrieren weiterer Herstellerlisten auf dem Stick | gering | ja | Flash | gering / hoch | – | – | – | nein | **Verworfen**: liegt schon im iPhone |
| Schwachstellensuche, Portsuche außerhalb des eigenen Netzes | – | – | – | – | – | – | – | – | **Verworfen**: widerspricht den Grundsätzen |

## Entfernt

- Eigener Menüpunkt „Test“ (die Messreihe liegt unter Daten)
- Herstellerliste in der Firmware, 160-KB-Akkuprotokoll (jetzt 32 KB, reicht weiterhin für eine volle Entladung)
- Vier doppelte oder fast leere Infrarot-Profile und 52 doppelte Tasten

## Ressourcen im Vergleich

| | 0.3.2 | 0.4.0 |
| --- | --- | --- |
| Firmware | 1.287 KB, 30 % frei | 1.307 KB, 27 % frei |
| Fester Arbeitsspeicher | 76,8 KB | 85,8 KB |
| Schneller Programmspeicher (IRAM) | 96,8 KB | 96,9 KB |
| Seite auf dem Stick (gepackt) | 174 KB | 190 KB |
| Veröffentlichte Web-App | 2.390 KB | 2.428 KB |

Alle Werte stammen aus den Builds. Freier Speicher im Betrieb mit Funk, Startzeit und Akkulaufzeit sind erst am Stick messbar.
