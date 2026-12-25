# MGS-Digital – mosabo

Öffentliche Testversion der digitalen Belegverwaltung. Diese statische Vorschau beinhaltet die drei Abo-Stufen, die mosabo-Bilder und Tarife, den Scanner sowie die Belegsortierung und die CSV-Vorschau.

## Auf GitHub Pages veröffentlichen

1. ZIP-Datei entpacken.
2. Ein Repository namens `MGS-Digital` anlegen oder ein dafür vorgesehenes Test-Repository nutzen.
3. `index.html`, `.nojekyll` und `README.md` direkt in den Stammordner des Repositorys hochladen. Nicht die ZIP-Datei hochladen. Commit speichern.
4. Unter **Settings → Pages** `Deploy from a branch`, Branch `main`, Folder `/(root)` auswählen und speichern.
5. Den in GitHub Pages angezeigten Link nach erfolgreich abgeschlossenem Deployment öffnen.

## Änderungen

Bei späteren Updates genügt es, die `index.html` im gleichen Repository auszutauschen und zu committen. Die Bildmotive sind in der HTML-Datei eingebettet. OCR- und PDF-Bibliotheken werden bei Bedarf aus dem Internet geladen.

## Datenschutz und Demo

Nur fiktive bzw. anonymisierte Testbelege verwenden. Keine echten Mandantendaten, vertraulichen Kontierungsstämme, Belege, Zugangsdaten oder API-Schlüssel in ein öffentliches Repository hochladen. Die öffentliche Demo nutzt lokalen Browserspeicher und bietet keine produktive Anmeldung, serverseitige Kontingentprüfung oder Zahlungsabwicklung. GitHub Pages ist ausschließlich für die statische Testvorschau vorgesehen, nicht für den kommerziellen Livebetrieb.
