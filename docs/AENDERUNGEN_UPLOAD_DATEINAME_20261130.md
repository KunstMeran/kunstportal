# PDF-Upload auf Buchungen: „Ungueltiger Dateiname“ (30.11.2026)

Gemeldet: Eine ICA-Quittung (Comune di Merano, 20/10/2026) ließ sich bei
den Bewegungen nicht als PDF hochladen. Meldung:
„Upload fehlgeschlagen: Ungueltiger Dateiname“.

## Ursache

Am PDF lag es nicht. Beim Upload auf eine Buchung baut das Portal einen
eigenen Dateinamen (`public/js/app.js`, `uploadPdfFile`):

    <Jahr>_<PartitaIVA>_<DokumentNr bzw. RechnungId>_<Zeitstempel>.pdf

Browser und Server haben die Zeichen unterschiedlich streng geprüft:

| Stelle | Regel bisher |
|---|---|
| Browser, `sanitize` | ersetzte nur `: / \ ? * " < > |` und Leerzeichen |
| Server, `ERLAUBTES_SEGMENT` in `api/routes/storage.js` | erlaubt nur `A–Z a–z 0–9 _ . -` und Leerzeichen |

Zeichen dazwischen (z. B. `°`, `(`, `)`, `+`, `,`, `&`, `'`, `#`, `€`,
Umlaute) kamen durch den Browser, der Server lehnte sie ab (HTTP 400).
Die strenge Server-Regel stammt aus dem Sicherheitsfix gegen
Pfadausbruch (Commit `ce8e5e0`) und bleibt unverändert.

## Änderung

`sanitize` in `uploadPdfFile` verwendet jetzt dieselbe Regel wie der
Server: alles außer `A–Z a–z 0–9 _ . -` wird zu `-`, mehrere `-`
hintereinander werden zu einem.

    N° 4/2026            → N-4-2026
    Rif. 18758397 (ICA)  → Rif.-18758397-ICA-
    id:206969            → id-206969

Geprüft: Für diese und weitere Beispielwerte besteht der fertige
Dateiname die Server-Regel; `node --check public/js/app.js` ohne Fehler.

`public/version.json` auf `20261130a` gesetzt (mit Eintrag unter
„Was ist neu“, DE/IT/EN), damit geöffnete Portale den Hinweis
„Aktualisieren“ zeigen und das neue `app.js` laden.

## Einspielen

Nur Frontend (`public/`): Dateien auf den Server bringen wie gewohnt,
kein Neustart der API, keine Migration.

Bestehende Dateinamen und Verknüpfungen sind nicht betroffen.
