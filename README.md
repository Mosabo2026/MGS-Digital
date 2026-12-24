# MGS-Digital auf GitHub Pages

## GitHub

Die ZIP entpacken und ihren Inhalt im Hauptordner des bestehenden Repositorys **MGS-Digital** hinzufügen oder ersetzen. Der enthaltene Ordner `assets` enthält PDF-Anzeige und lokale Texterkennung. In **Settings → Pages** bleibt der bisherige Veröffentlichungszweig eingestellt.

## Azure

Das separate Azure-Codepaket im Home-Verzeichnis der Azure Cloud Shell hochladen. Für die Funktions-App `mgs-digital` unter **API → CORS** den Ursprung `https://mosabo2026.github.io` belassen oder ergänzen. Die App-Einstellungen `DOCUMENT_INTELLIGENCE_ENDPOINT` und `DOCUMENT_INTELLIGENCE_KEY` werden weiterverwendet.

```bash
az functionapp deployment source config-zip \
  --resource-group MGS \
  --name mgs-digital \
  --src ~/MGS-Digital-Azure-v3.zip \
  --build-remote true
```

In der Azure-Funktions-App **recognizeReceipt → Funktionsschlüssel** öffnen und einen eigenen Schlüssel für diese einzelne Funktion erzeugen. Unter **Meine Belege → TRANSFER automatisch vorbereiten → Azure-Belegerkennung verbinden** die Azure-Standarddomäne und diesen Schlüssel eingeben. Die Seite hält den Schlüssel bis zum Trennen, Schließen oder Neuladen im Arbeitsspeicher. Den Schlüssel der Funktion an berechtigte MGS-Mitarbeitende geben.

## Kontierung

Unter **Private Mandantenregeln laden (MGS)** die separate JSON-Datei lokal auswählen und im Feld **Mandant / Firmenname** den gewünschten Mandanten eintragen. Private Regeln und echte Belege gehören ins MGS-Arbeitsgerät. Das öffentliche Repository enthält die Webseiten-Dateien.

Azure liest Belege und liefert bei geeigneten Bankauszügen Tabellen. Eine Bankbewegung braucht einen eindeutigen Betrag mit Richtung und einen Buchungstag. Kassenberichte mit eindeutig ausgewiesenen Einzelbewegungen, Anfangs- und Endbestand werden abgeglichen. Berichte und Zahlungen mit ungeklärten Angaben erscheinen zur Prüfung. Je nach Scan und Banklayout kann die Erkennung unterschiedlich ausfallen.

Für den ersten Funktionstest einen fiktiven EUR-Beleg oder einen entsprechend freigegebenen Testbeleg hochladen. Eine fertig vorbereitete CSV vor dem echten MMS-Import mit dem Original und den vorhandenen Buchungen abgleichen.
