# Kommission: Marge Kunsthaus in der Summenzeile (17.12.2026)

Wunsch Helga (17.12.2026): "Ist es möglich, dass auch schon die Marge
fürs Kunsthaus automatisch berechnet wird."

## Rechnung

Aus den Summen der angezeigten (gefilterten) Zeilen:

- **brutto** = Totale VK (N) − Totale Künstler (J)
- **netto (ohne 22 % IVA)** = Totale VK (N) / 1,22 − Totale Künstler (J)

Der Verkaufspreis ist inkl. 22 % IVA, netto zieht nur diese IVA heraus.
Der Künstlerbetrag J bleibt unverändert (Betrag, den das Kunsthaus dem
Künstler auszahlt), unabhängig von der Abrechnungsart.

Beispiel Former Angelika: Verkauf 644,00 €, Totale Künstler 372,00 €
→ brutto 272,00 €, netto 155,87 €.

## Anzeige

Nur in der Summenzeile unter der Kommissionsliste (`#kom-zaehler`),
hinten angehängt: "· Marge Kunsthaus brutto … · netto (ohne 22 % IVA) …".
Sie folgt dem Filter wie die übrigen Summen: Mit Filter auf eine*n
Kunsthandwerker*in steht dort die Marge für diese Person.

Keine Änderung an Excel-Export, Gruppen-Kopfzeilen oder Datenbank.

## Geänderte Dateien

- `public/js/shop-listen.js`: `IVA_FAKTOR_VERKAUF` (1,22), `margeKunsthaus(summeN, summeJ)`
- `public/js/app.js`: `renderShopKommission()` – Summenzeile ergänzt
- `public/js/translations/de.js|en.js|it.js`: `margeKunsthausBrutto`, `margeNettoOhneIva`
  (IT: "· margine Kunsthaus lordo", "· netto (senza IVA 22%)")
- `public/app.html`: Cache-Versionen shop-listen.js 20261217b, app.js 20261217a,
  translations 20261217a
- Test: `api/test/kommission-marge-kunsthaus.test.js`

## Offen / mit Helga prüfen

- Bei Künstler*innen mit "Rechnung mit IVA" enthält J ggf. selbst IVA, die das
  Kunsthaus als Vorsteuer zurückbekommt. Die Netto-Marge rechnet J trotzdem
  voll ab. Falls Helga das anders braucht, pro Abrechnungsart unterscheiden.
