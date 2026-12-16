# Änderungen 16.12.2026 – Browser-Zurück bleibt im Portal

## Anlass

Meeting „Controlling Update“ 16.12.2026, To-do **B10** in
`docs/TODO_Meeting_2026-12-16.md`: Wer im Browser auf Zurück klickt (oft
versehentlich, z. B. Maustaste), verlässt das Portal und muss alles neu
öffnen. Gewünscht: Zurück soll im Tool bleiben.

## Ursache

Das Portal ist eine einzige Seite; Ansichtswechsel und Projektseite
standen nicht im Browser-Verlauf. Zurück führte deshalb auf die Seite
davor (Login oder fremde Seite).

## Änderung

`public/js/app.js` – neuer Abschnitt „BROWSER-VERLAUF“:
- `merkeVerlauf({view, projekt})`: erster Aufruf `replaceState`, danach
  `pushState` nur bei echter Änderung (Neuzeichnen derselben Ansicht legt
  nichts an). Einträge tragen `km: true`.
- `showView()` → trägt die Ansicht ein.
- `openProjectFullpage()` → trägt Ansicht + Projekt ein.
- `starteVerlauf()` (im Start nach der ersten Ansicht) registriert
  `popstate` → `wendeVerlaufAn(zustand)`:
  1. offene Popups (`.modal-overlay.show`) schließen
  2. Projekt schließen, wenn der Eintrag kein/ein anderes Projekt hat
  3. Ansicht wechseln (nur mit Zugriff, `hasAccessToView`)
  4. Projekt öffnen, wenn der Eintrag eins hat (Vorwärts)
  Währenddessen wird nichts eingetragen (`verlaufWirdAngewandt`).
- `closeProjectFullpage()`: Wird das Projekt mit „Schließen“ zugemacht,
  verlässt `history.back()` den Projekt-Eintrag; das ausgelöste
  `popstate` wird übersprungen (`verlaufPopIgnorieren`).

`public/version.json` – Punkt „Allgemein“ im Eintrag `20261216a`.

## Grenzen

- Am allerersten Eintrag (direkt nach dem Laden) führt Zurück weiterhin
  aus dem Portal.
- Ein Popup mit nicht gespeicherten Eingaben wird bei Zurück geschlossen
  (vorher war das ganze Portal weg).

## Testen

1. Dashboard → Projekte → Projekt öffnen → Zurück: Projekt zu, Liste da.
2. Noch einmal Zurück: Dashboard.
3. Vorwärts: Projekte, nochmal Vorwärts: Projekt wieder offen.
4. Projekt öffnen → „Schließen“ → Zurück: vorherige Ansicht (nicht noch
   einmal dieselbe Liste).
5. Popup öffnen → Zurück: Popup zu.
6. Sprache wechseln (Neuzeichnen) → Zurück führt nicht auf dieselbe Ansicht.
