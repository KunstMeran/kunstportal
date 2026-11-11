# Zeit erfassen: Mitarbeiter-Auswahl (11.11.2026)

Gemeldet: Mitarbeiter von Kunst Meran konnten im Popup „Zeit erfassen“
keinen Mitarbeiter auswählen. Im Feld stand nur „Bitte wählen…“.

**Keine Migration.** API-Neustart nötig (neue Route), Frontend über neue
Cache-Version (`?v=20261111a`) automatisch.

## Ursache

Das Popup holte die Mitarbeiterliste über `GET /api/v1/users`. Diese
Route hängt am Modul **Konfiguration** (`api/routes/users.js`). Normale
Mitarbeiter haben dort kein Leserecht, der Server antwortete mit 403, und
die Liste blieb leer. Bei Admins fiel es nicht auf.

Die Lieferantenliste hing genauso am Modul **Lieferanten**
(`/api/v1/suppliers`). Wer dieses Recht nicht hat, hätte auch dort eine
leere Liste gesehen.

## Entscheidung

| Wer | Mitarbeiter-Feld | Lieferanten-Feld |
|---|---|---|
| Admin | alle Mitarbeiter, frei wählbar | alle Lieferanten |
| alle anderen | nur sie selbst, Feld fix (gesperrt) | alle Lieferanten |

## Umsetzung

**API: `api/routes/zeiterfassung.js`**

- Neu: `GET /api/v1/zeiterfassung/auswahl` braucht nur das Recht
  „Projekte lesen“. Die Route liefert
  `{ nurEigene, mitarbeiter: [{id, name}], lieferanten: [{partita_iva, fornitore_name}] }`.
  Der Name kommt aus `display_name`, sonst `username`, sonst `email`.
  Heikle Felder wie Rolle oder Stundensatz sind nicht dabei.
- `POST /zeiterfassung`: Nicht-Admins dürfen nur `user_id` = eigene Id
  oder `NULL` (Lieferanten-Eintrag) schreiben, sonst gibt es 403.
- `PUT /zeiterfassung/:id`: Dieselbe Regel gilt für den neuen Wert. Dazu
  darf ein Nicht-Admin keinen bestehenden Eintrag eines anderen
  Mitarbeiters ändern (403). Lieferanten-Einträge darf jeder ändern.
- Die Hilfsfunktion `darfFuerBenutzerBuchen(req, userId)` wird für den
  Test exportiert.

**Frontend**

- `api-client.js`: neue Methode `getZeitAuswahl()`.
- `app.js`: neue Methode `populateTimeEntryDropdowns(userId, partitaIva)`.
  Sie ersetzt `populateTimeSupplierDropdown` und befüllt beide Felder.
  Sie wird von `showNewTimeEntryForm` und `editTimeEntry` verwendet. Für
  Nicht-Admins gibt es kein „Bitte wählen…“, der eigene Name ist gewählt
  und das Feld ist gesperrt (`disabled`).
- `app.html`: Cache-Version für `api-client.js` und `app.js` auf
  `20261111a`.

**Test:** `api/test/zeiterfassung-mitarbeiterauswahl.test.js` (9 Tests).
Gesamtlauf: 577 bestanden, 0 fehlgeschlagen.

## Nicht geändert

- `DELETE /zeiterfassung/:id` prüft weiterhin nur das Recht „Projekte
  löschen“, nicht den Besitzer des Eintrags.
- `GET /zeiterfassung` liefert weiterhin alle sichtbaren Einträge. Die
  Filterung nach eigenen Einträgen macht wie bisher die Oberfläche.
