# MGS-Digital

**mosabo · Intelligente Belegverwaltung & Kontierung**  
Version 0.1.0 – lokal ausführbare Erstversion (Pilot)

## Starten

Docker Desktop bzw. Docker mit Compose installieren. ZIP entpacken, Terminal im Ordner `mgs-digital` öffnen:

```bash
docker compose up --build
```

Im Browser `http://localhost:8000` aufrufen. Die Anwendung ist lokal gebunden. Beenden mit `Strg+C`, danach optional `docker compose down`. Das Verzeichnis `data/` bleibt erhalten.

Alternativ ohne Docker (Python 3.11+ und Tesseract mit `deu` und `eng` installieren):

```bash
python -m venv .venv
# Windows: .venv\Scripts\activate
# Linux/macOS: source .venv/bin/activate
pip install -r requirements.txt
python -m uvicorn app.main:app --host 127.0.0.1 --port 8000
```

## Bedienung

1. Mandant und Monat auswählen. Der private Kontierungsstamm enthält die zehn dokumentierten Mandanten (Regelstand 14.12.2026 ergänzt um den Arbeitsablauf).
2. PDF/Bild unter **Belege & OCR** hinzufügen. Textschicht oder lokale Tesseract-OCR wird seitenweise gelesen; Original öffnen und prüfen. Maximal 30 MB/100 PDF-Seiten pro Upload. Bei mehrseitigen TIFFs wird nur das erste Bild gelesen.
3. Buchung erfassen: Betrag mit Vorzeichen, Datum, Belegnummer, Konto, Gegenkonto, Kommentar, Quelle und weitere MMS-Felder gemäß Originalvorlage. Exakter Textabgleich oder Auswahl aus Mandantenregeln vor allgemeinen Regeln; kein automatisches Buchen. Bei belegtem Betrag mit ungeklärtem Gegenkonto ist 1792 als ausdrücklich zu prüfende Zwischenkontierung verfügbar. Fehlender Betrag bleibt offen.
4. Z-Bon und Geschäftstag manuell prüfen; die Vortagsfunktion und Übernahme der letzten Kassengruppe unterstützen die Zuordnung. Originalreihenfolge bleibt erhalten. Bei SAM werden Bankbuchungen beim Export nach Datum sortiert.
5. Vorhandene `TRANSFER.CSV` kann in einen leeren Mandantenmonat eingelesen werden. Alle 15 Felder und Originalkopf werden übernommen; die Datei bleibt im privaten Datenordner. Die Buchungen sind zunächst offen. Nach tatsächlicher Prüfung können unveränderte Importbuchungen gesammelt freigegeben werden. Änderungen an bestätigten Buchungen erfordern zuerst ein ausdrückliches Zurücksetzen der Freigabe.
6. Unter **Prüfung & Export** Anfangs- und Endbestände von Kasse/Bank erfassen, mögliche Dubletten und 1792-Hinweise prüfen. Differenzen, ungültige Zeilen und fehlende Freigaben sperren den Export. Fehlende Bestände sind Warnungen und müssen ausdrücklich akzeptiert werden. Aufteilungen und Dubletten müssen am Original manuell geprüft werden; die App löscht keine Zahlung automatisch.
7. MMS-Format für den Mandanten bestätigen und `TRANSFER.CSV` exportieren. Die App liest die Datei erneut ein und vergleicht alle Felder. Im echten MMS-Programm zuerst einen Testimport in einer gesicherten Testumgebung durchführen.

## Format und Arbeitsgrundlagen

- `MGS_Kontierungsstamm_Gesamt.pdf`, Stand 14.12.2026: mandantenspezifische Regeln vor allgemeinen, Kasse 1000, Z-Bon-Gruppen, Kommentare und Vorlagen beibehalten.
- `MGS_Arbeitsablauf_PDF_zur_CSV.pdf`: Mandant, Texterkennung, Zahlungsabgleich, belegtes vorläufiges Konto 1792, Prüfung vor Ausgabe. Metaxa-Beispiele (DK Schanktechnik und kombinierter Atlas-Food-Code) als Hinweise, nicht als universelle Regel.
- `TRANSFER(1).CSV`: tatsächlich 14 Kopfzeilen einschließlich Versions- und Spaltenzeile, 15 Felder, 135 Buchungen; die deklarierte Anzahl 167 stimmt nicht. Die Anwendung meldet diese Differenz. Die Zeilen 1–14 sind als anonymisierte Struktur in `config/mms_header.json` hinterlegt, **keine Originalbuchungszeilen** werden mitgeliefert. Export verwendet Windows-1252, Semikolon, CRLF und TT.MM.JJJJ. Beim Import bleiben Kopf und Felder erhalten; Buchungszahl und Exportzeit werden aktualisiert. Bei neuen Dateien wird die Zahl verschiedener verwendeter Konten eingetragen; diese Metadatenannahme ist im MMS-Test zu bestätigen. Abr wird nicht geraten: bei neuen Buchungen muss es aus der bestätigten Vorlage übernommen werden (bei vorhandenen Buchungen wird das letzte Abr-Feld als editierbarer Vorschlag übernommen).
- Für Ay Balam und Rebira sind EXTF-Exporte ausdrücklich gesperrt, weil die originale EXTF-Vorlage fehlt. Andere mandantenspezifische CSV-Formate sind noch nicht implementiert. Die echte Importkompatibilität von MMS ist nicht nachgewiesen.

## GitHub

Das ZIP enthält privaten Kontierungsstamm, aber keine Originalbelege, keine echten Buchungszeilen und keine Zugangsdaten. **Das ZIP selbst nicht öffentlich hochladen.** Die Datei `private/rules.json`, `.env` und `data/` sind durch `.gitignore` ausgeschlossen. ZIP entpacken und ein vorzugsweise privates Repository `mgs-digital` anlegen:

```bash
git init
git add .
git status --short  # Vor Commit: private/rules.json, data/ und .env dürfen nicht auftauchen!
git commit -m "MGS-Digital initial version"
git branch -M main
git remote add origin https://github.com/DEIN-NAME/mgs-digital.git
git push -u origin main
```

Für einen neuen Rechner die private Regeldatei separat und geschützt übertragen. Ohne die Datei startet ein Demo-Mandant. `private/rules.json` ist ein strukturierter Auszug; vor produktiver Nutzung mit der aktuellen zentralen PDF abgleichen. Neue Regeln/Korrekturen werden nicht ungeprüft in den Stamm zurückgeschrieben: das Änderungsprotokoll lässt sich als JSON exportieren. Anpassungen am Stamm erfolgen kontrolliert in der privaten Datei; anschließend Anwendung neu starten. Neue Mandanten können dort ergänzt werden (kein grafischer Mandanteneditor in dieser Version).

## Architektur und Sicherheit

FastAPI/Python, responsive HTML/CSS/JavaScript, lokale JSON-Arbeitsstände und Originaldateien nach Mandant/Monat, Docker Compose. Die kompakte Architektur benötigt kein separates Frontend-Build und keine Cloud-Datenbank. Es gibt keine automatische Anbindung an eine bestehende mosabo-Plattform und keinen GitHub-Upload aus der App. Optional HTTP-Basic-Zugangsschutz: `.env.example` als `.env` kopieren und `MGS_USER`/`MGS_PASSWORD` setzen. Beim lokalen Start ohne Docker Umgebungsvariablen vor dem Start setzen. Keine produktive öffentliche Freigabe: TLS, Rollenrechte, verschlüsselte Speicherung, Malware-Prüfung, Sicherungs- und Löschkonzept, DSGVO-Prüfung und revisionssichere Protokollierung fehlen. Lokale Daten sind unverschlüsselt; Zugriff auf den Rechner/Ordner beschränken. Nur ein laufender Serverprozess pro Datenordner. Belege nur aus vertrauenswürdigen Quellen verarbeiten. Keine Übertragung an einen OCR-Cloudanbieter.

## Tests

```bash
pip install pytest httpx
python -m pytest -q
```

GitHub Actions führt die automatisierten Tests aus. Getestet werden MMS-Roundtrip, Feldanzahl, Zeichencodierung, Bestandsrechnung, Kontierungsvorrang, mögliche Dubletten, Vortagsregel, Import und HTTP-Arbeitsablauf. Kein Live-Test mit MMS oder mosabo. Docker-Start wurde in der Erstellungsumgebung nicht geprüft.

## Noch offen vor Produktivbetrieb

- Layoutspezifische Bankbewegungs- und Z-Bon-Erkennung, Folgeseiten, Aufteilungsautomatik, OCR-Betragsprüfung und automatische Mandantenerkennung. Diese Version bietet Texterkennung, manuelle Erfassung/Prüfung und regelbasierte Vorschläge; keine vollautomatische Buchhaltung.
- Revisionssicheres Archiv, rollenbasierte Benutzerverwaltung, Mehrbenutzerbetrieb und Mandantenpflege über die Oberfläche.
- Originale mandantenspezifische Exportvorlagen und echte Importtests, einschließlich EXTF.
- Einbindung in die vorhandene mosabo-Infrastruktur nach Vorliegen ihrer technischen Schnittstelle.
