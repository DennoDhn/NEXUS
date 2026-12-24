# Sicherheit des Zwischenspeichers und der Daten

Stand 0.3.2. Geprüft in Softwaretests und Emulator, nicht auf echter Hardware.

## Verschlüsselung

Die beiden Browser verschlüsseln untereinander, der Stick transportiert nur. Jeder Browser erzeugt ein eigenes Schlüsselpaar, der geheime Teil verlässt ihn nie und steht in keiner Sicherung. Verwendet wird TweetNaCl (X25519, XSalsa20-Poly1305), weil Safari auf `http://192.168.4.1` keine eingebaute Verschlüsselung anbietet.

Ein Schlüssel auf dem Stick selbst hätte wenig genützt: Er läge im selben Flash wie die Daten. Der Ausweg über eFuses ist unumkehrbar und würde die Rückkehr zur alten Firmware verhindern.

Sichtbar bleiben dem Stick: Kennungen, Anzahl der Änderungen, Paketgröße und Zeitpunkt.

## Zugriff durch andere Smartphones

| Weg | Schutz |
| --- | --- |
| Bluetooth | Kopplung mit sechsstelligem Zufallscode, der nur auf dem Display steht; ohne sie kein Lesen und kein Schreiben |
| WLAN | WPA2, zufälliges Passwort mit 12 Zeichen (59 Bit), nur ein Gerät gleichzeitig, nur die eigene Seite darf die Verbindung öffnen |
| Abgleich | Zustimmung in jedem Browser, 12-stelliger Vergleichscode, an den Schlüssel gebunden |
| Fremdes, trotzdem verbundenes Handy | kann den Stick steuern, Pakete löschen und noch nicht abgeholte Messwerte abrufen und verwerfen, aber keine Pakete entschlüsseln. **Offen**, siehe [S1 und S2](offene-punkte.md) |

Bis 0.3.1 bestand das WLAN-Passwort aus 10 Ziffern. Das war nach einem Mitschnitt in Stunden zu erraten. Beim Update entsteht ein neues.

**Grenze:** Wer den Stick in der Hand hält, kann sich koppeln, weil er das Display sieht. Er sieht dann neue Messungen, aber keine älteren Daten. Die USB-Schnittstelle gibt Messungen im Klartext aus.

## Löschen und Bereinigen

- **Nach der Übergabe:** Der Stick löscht den ganzen Bereich physisch, das Verzeichnis zuerst, und liest zur Kontrolle nach. Bleibt etwas stehen, meldet die App das. Der Bereich ist direkt adressiert, es gibt also keine versteckten Kopien wie auf einer SSD.
- **Nach 7 Tagen:** Beim nächsten Verbinden verfällt ein nicht abgeholtes Paket.
- **Nach 20 Starts ohne Abholung:** Der Stick löscht auch ohne iPhone.
- **Nach einem Stromausfall beim Löschen oder Übertragen:** Reste verschwinden beim nächsten Start.

Ein ausgeschalteter Stick kann nichts löschen. Bis zum nächsten Start schützt allein die Verschlüsselung.

## Kosten der Verschlüsselung

| | Messwert | Herkunft |
| --- | --- | --- |
| RAM auf dem Stick | +80 Byte | Vergleich der Builds 0.3.1 und 0.3.2 |
| Flash auf dem Stick | +14 KB, 30 % des Platzes bleiben frei | wie oben |
| Paketgröße | +41 Byte | Softwaretest |
| Rechenzeit | 4 ms für 76 KB | am PC, auf dem iPhone offen |
| Akku des Sticks | kein Rechenaufwand, nur 41 Byte mehr Funk | Ableitung, Messung offen |

## Browserdaten

- **Adresse:** Der Speicher gehört zur Domain. Der Wechsel von `/NEXUS/docs/` zu `/NEXUS/` verliert nichts, die alte Adresse leitet weiter. Ein anderer GitHub-Name oder eine eigene Domain wäre dagegen ein neuer, leerer Speicher: vorher sichern.
- **Safari:** [WebKit](https://webkit.org/blog/14403/updates-to-storage-policy/) kann Webseitendaten löschen, wenn du die Seite an sieben Tagen Safari-Nutzung nicht verwendest. Deshalb ist Safari der Zweitspeicher, die App warnt bei ungesicherten Änderungen.
- **Bluefy:** Ob dieselbe Frist in fremden Browser-Apps gilt, ist [nicht verlässlich dokumentiert](https://developer.apple.com/forums/thread/750682). Deshalb misst der Hardwaretest es: Die App zeigt, wann ihr Speicher angelegt wurde.
- **Abriss der Datenbank:** Seit iOS 17.4 gibt es Berichte über einen [Fehler](https://bugs.webkit.org/show_bug.cgi?id=277615), bei dem die Verbindung zur Datenbank im Betrieb abbricht, zuletzt mit iOS 18.2. NEXUS verbindet sich neu und wiederholt den Schreibvorgang. Laut den Berichten hilft manchmal nur, den Browser ganz zu schließen; das sagt die App dann. Der Stick löscht einen Messwert erst nach bestätigtem Speichern.

Kein Browserspeicher ersetzt eine Sicherung in der Dateien-App.
