# Sicherheit des Zwischenspeichers und der Daten

Stand 0.4.0. Geprüft in Softwaretests und Emulator, nicht auf echter Hardware.

## Verschlüsselung

Die beiden Browser verschlüsseln untereinander, der Stick transportiert nur. Jeder Browser erzeugt ein eigenes Schlüsselpaar, der geheime Teil verlässt ihn nie und steht in keiner Sicherung. Verwendet wird TweetNaCl (X25519, XSalsa20-Poly1305), weil Safari auf `http://192.168.4.1` keine eingebaute Verschlüsselung anbietet.

Der Stick hat ein eigenes Schlüsselpaar, um Geräte wiederzuerkennen. Es liegt im selben Flash wie die Daten und öffnet deshalb keine davon. Der Ausweg über eFuses ist unumkehrbar und würde die Rückkehr zur alten Firmware verhindern.

Sichtbar bleiben dem Stick: Kennungen, Anzahl der Änderungen, Paketgröße und Zeitpunkt.

## Zugriff durch andere Geräte

Koppeln allein genügt nicht. Jeder Browser braucht eine **Zulassung**: Stick und iPhone zeigen denselben Code, erst Taste A am Stick lässt ihn zu. Danach weist er sich bei jeder Verbindung mit einem neuen kryptografischen Nachweis aus ([Protokoll](protokoll.md)).

| Weg | Schutz |
| --- | --- |
| Bluetooth | Kopplung mit sechsstelligem Zufallscode vom Display, dazu die Zulassung |
| WLAN | WPA2, zufälliges Passwort mit 12 Zeichen (59 Bit, in der App erneuerbar), nur ein Gerät gleichzeitig, dazu die Zulassung |
| Nicht zugelassenes Gerät | bekommt keine Daten, kein Befehl wirkt, nach 90 Sekunden wird es getrennt |
| Zugelassenes anderes Gerät | sieht und löscht nur Pakete von sich und an sich, kann keine Zulassung fälschen |
| Abgleich | Zustimmung in jedem Browser, an den Schlüssel gebunden |
| USB | Ohne Freigabe am Stick (Taste A) nur Versionsangaben und Akkustand |

Bis zu sechs Browser sind möglich, der am längsten ungenutzte weicht. Unter Daten → Zugelassene Geräte lässt sich jeder einzeln entfernen, samt Kopplung und seinen Paketen.

**Geprüft im Emulator:** 18 Befehle ohne Zulassung, mit falschem und mit erfundenem Nachweis blieben ohne Antwort und Wirkung. Rund 9.000 zufällige und beschädigte Nachrichten, mit und ohne Zulassung, führten zu keinem Absturz. Die verbleibenden Grenzen stehen unter [Offene Punkte](offene-punkte.md).

## Noch nicht übertragene Messwerte

- **Neustart, Absturz, Verbindungsabriss:** Sie bleiben im Arbeitsspeicher des Sticks und werden beim nächsten Start geprüft übernommen.
- **Ausschalten, leerer Akku, Abschalten nach 10 Minuten ohne Verbindung:** Der Stick schreibt sie vorher verschlüsselt in den Flash (AES-256, HMAC-SHA512). Öffnen kann sie nur der Browser, der zuletzt angemeldet war.
- **Plötzlicher Stromverlust:** Sie gehen verloren. Dauerndes Schreiben würde den Flash abnutzen und die Funkmessung stören.

Jeder Datensatz hat eine eindeutige Nummer. Kommt er doppelt an, wird er einmal gespeichert.

## Löschen und Bereinigen

- **Nach der Übergabe:** Der Stick löscht den ganzen Bereich physisch, das Verzeichnis zuerst, und liest zur Kontrolle nach. Der Bereich ist direkt adressiert, es gibt also keine versteckten Kopien wie auf einer SSD.
- **Ein neues Paket ersetzt das alte erst, wenn es vollständig und geprüft ist.**
- **Nach 28 Starts oder Betriebsstunden** verfällt ein nicht abgeholtes Paket. Der Stick zählt selbst, eine falsche Uhrzeit im iPhone hat keine Wirkung.
- **Nach einem Stromausfall beim Löschen oder Übertragen:** Reste verschwinden beim nächsten Start, ebenso Pakete an entfernte Geräte.

Ein ausgeschalteter Stick kann nichts löschen. Bis zum nächsten Start schützt allein die Verschlüsselung.

## Browserdaten

- **Adresse:** Der Speicher gehört zur Domain. Der Wechsel von `/NEXUS/docs/` zu `/NEXUS/` verliert nichts, die alte Adresse leitet weiter. Ein anderer GitHub-Name oder eine eigene Domain wäre dagegen ein neuer, leerer Speicher: vorher sichern.
- **Safari:** [WebKit](https://webkit.org/blog/14403/updates-to-storage-policy/) kann Webseitendaten löschen, wenn du die Seite an sieben Tagen Safari-Nutzung nicht verwendest. Deshalb ist Safari der Zweitspeicher, die App warnt bei ungesicherten Änderungen.
- **Bluefy:** Ob dieselbe Frist in fremden Browser-Apps gilt, ist [nicht verlässlich dokumentiert](https://developer.apple.com/forums/thread/750682). Deshalb misst der Hardwaretest es: Die App zeigt, wann ihr Speicher angelegt wurde.
- **Abriss der Datenbank:** Seit iOS 17.4 gibt es Berichte über einen [Fehler](https://bugs.webkit.org/show_bug.cgi?id=277615), bei dem die Verbindung zur Datenbank im Betrieb abbricht, zuletzt mit iOS 18.2. NEXUS verbindet sich neu und wiederholt den Schreibvorgang. Laut den Berichten hilft manchmal nur, den Browser ganz zu schließen; das sagt die App dann. Der Stick löscht einen Messwert erst nach bestätigtem Speichern.

Kein Browserspeicher ersetzt eine Sicherung in der Dateien-App.
