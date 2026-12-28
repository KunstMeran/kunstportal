# Änderungen 28.12.2026 – Verfügbar, Offene Kosten, Kostenstellen mit PL

Version **20261228a**. Nur Oberfläche, keine Migration.

## Anlass

Antwort von Adriana Ghimp vom 22.12.2026 auf das Update 20261222a. Dies ist
Paket 1 (Anzeige); Rechte und Preventivi folgen, siehe
`TODO_Meeting_2026-12-16.md`.

| Wunsch | Umsetzung |
|---|---|
| Budgetliste: „LINKED“ in „INVOICE“ umbenennen | Spalte „Rechnung“ / „Fattura“ / „Invoice“; bei den Rechnungen bleibt „Verknüpft“ |
| Spalte „OPEN COSTS“ nach „ACTUAL“ | „Offene Kosten“, sortierbar, auch unter „Weitere Filter“ |
| „AVAILABLE BUDGET (budget − planned)“ | überall auf der Projektseite |
| Summen über der Budgetliste | Budget, Geplant, Verfügbar, IST verknüpft, Offene Kosten |
| Kostenstellen mit PL oder Person, filterbar | Spalte und Auswahl „PL / Person“ in der Karte „Nach Kostentyp“ |
| Kategorie im Kostenformular = Kostenstellen | Feld „Kostenstelle“ mit Nummer, z. B. „5105 Produktionskosten“ |

## Berechnung

- **Verfügbar** = Budget − Geplant (vorher Budget − IST − Geplant). Gilt für
  Budget-Übersicht, Budget pro PL („Frei“), Kostenstellen und Budgetliste.
- **Offene Kosten** = Geplant − verknüpfte Rechnungen; negativ und rot, wenn
  die Rechnungen über dem Plan liegen.
- **nicht geplant** = IST-Kosten, die in keinem geplanten Betrag stecken:
  Rechnungen (oder ihr Rest) ohne Budgetposition und alles über dem geplanten
  Betrag einer Position. Sie werden in „Verfügbar“ **nicht** abgezogen und
  stehen deshalb als Hinweis daneben.

Beispiel: Budget 5.000 €, Transport geplant 1.200 €, Rechnung 1.500 €
verknüpft → Verfügbar 3.800 €, Offene Kosten −300 €, nicht geplant 300 €.

Unverändert: Projektliste, Dashboard und Reporting rechnen weiter mit
Budget − IST.

## Kostenstellen

- Eine Kostenstelle mit Budgetposition gehört dem PL dieser Position und
  zeigt alle Kosten darauf. Haben auch andere Kosten auf ihr, steht darunter
  klein „auch …“.
- Mit Filter: die Budgetpositionen dieses PL, darunter seine Kosten auf den
  übrigen Kostenstellen (ohne Budget). Bei einer Person nur ihre Kosten.

## Kostenformular

- Bei Ausstellungen stehen nur die 5xxx zur Auswahl, bei internen Projekten
  alle – wie in „Budget bearbeiten“. Eine schon gespeicherte andere
  Kostenstelle bleibt wählbar.
- Neu steht zuerst „Bitte wählen…“. Vorher war stillschweigend die erste
  Kategorie eingestellt.
- Gespeichert wird weiterhin der Name (`costs.category`).

## Technik (`public/js/app.js`)

`projektVerfuegbar()` ist die einzige Stelle mit der Formel.
`ungeplanteIst()` baut auf `istAnteile()` auf, verknüpfte Teile tragen dort
jetzt `planId`. `renderBudgetUebersicht()` zeichnet Kachel und Balken, nachdem
die Verknüpfungen geladen sind. Balken: rot = Geplant mit Rechnung, orange =
Geplant noch offen, grau = frei.

Nebenbei behoben: Der Balken der Budget-Übersicht wurde nicht gezeichnet, nur
seine Beschriftung.

## Tests

Neu `api/test/budget-verfuegbar.test.js`. Angepasst: `kosten-person`,
`kosten-projektauswahl`, `kosten-verknuepfen-teilbetrag`,
`kostentyp-filter`. Zusätzlich im Browser mit Testdaten angesehen (DE/IT).
