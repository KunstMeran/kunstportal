# Änderungen 16.12.2026 – PDF-Vorschau: Hinweis „In neuem Tab öffnen“

## Anlass

Meeting „Controlling Update“ 16.12.2026, To-do **E20** in
`docs/TODO_Meeting_2026-12-16.md`: Bei Adriana bleibt die PDF-Vorschau leer,
sie muss das PDF in einem anderen Fenster öffnen. Bei Sophie funktioniert sie.

## Ursache (Analyse)

Nicht serverseitig:
- `api/routes/storage.js` liefert mit `Content-Disposition: inline` und
  passendem `Content-Type`.
- Gleiche Herkunft, `X-Frame-Options: SAMEORIGIN` und `frame-ancestors 'self'`
  erlauben das iframe.

Sehr wahrscheinlich die Browser-Einstellung: In Chrome/Edge unter
*Einstellungen → Datenschutz und Sicherheit → Website-Einstellungen →
Weitere Inhaltseinstellungen → PDF-Dokumente* steht „PDFs herunterladen“.
Dann lädt das iframe die Datei herunter und bleibt leer. Ein Fehler wird
dabei nicht gemeldet (`iframe.onerror` feuert nicht), die Seite kann den
Fall also nicht erkennen.

**Lösung bei Adriana:** dort auf „PDFs in Chrome öffnen“ umstellen
(direkt: `chrome://settings/content/pdfDocuments`).

## Änderung

`public/app.html` (`#pdf-preview-modal`)
- Hinweiszeile über dem iframe: „Vorschau bleibt leer? In neuem Tab öffnen“
  – der Link ruft das bestehende `App.openPdfInNewTab()` auf.
- `modal-body` als Flex-Spalte, iframe füllt den Rest (`flex: 1`).
- Versionen der Übersetzungsdateien auf `20261216a`.

`public/js/translations/{de,it,en}.js`
- Neuer Schlüssel `modals.pdfBlankHint`.

`public/version.json`
- Punkt unter „Rechnungen“ im Eintrag `20261216a` (DE/IT/EN).

## Offen

Ob die Vorschau grundsätzlich immer in einem neuen Tab aufgehen soll
(Benutzereinstellung), wurde im Meeting nicht entschieden.

## Testen

1. Rechnung mit PDF → Vorschau öffnen → Hinweiszeile oben, PDF darunter.
2. Link „In neuem Tab öffnen“ → PDF im neuen Tab.
3. Sprache auf IT/EN → Hinweis übersetzt.
4. Chrome auf „PDFs herunterladen“ stellen → Vorschau leer, Link funktioniert.
