# Änderungen 28.12.2026 – mehrere Preventivi, erster Betrag bleibt

Version **20261228c**. Paket 3 aus der Antwort von Adriana Ghimp vom
22.12.2026 („scegliere più di un solo preventivo e sommarli“, „il primo
importo inserito dovrebbe rimanere salvato quando si seleziona un altro
preventivo“).

## Mehrere wählen

- Je Position lassen sich beliebig viele Preventivi wählen.
- **Geplanter Betrag = Summe der gewählten.** Neu gerechnet wird beim Wählen,
  Abwählen, Löschen und wenn sich der Preis eines gewählten ändert.
- Ist keines mehr gewählt, bleibt der letzte Betrag stehen.
- Im Kostenformular gilt dasselbe für das Feld „Angebotsbetrag“, die
  MwSt-Behandlung rechnet mit der Summe.

## Erster Betrag

Wird zum ersten Mal ein Preventivo gewählt, bleibt der bis dahin eingegebene
Betrag als eigenes Preventivo „Erster Betrag (geplant)“ vorne in der Liste.
Man kann ihn wieder wählen, dazuzählen, umbenennen oder löschen.

Nicht angelegt wird er, wenn schon eines gewählt ist oder ein Preventivo
genau diesen Betrag hat. Beträge, die vor diesem Update überschrieben
wurden, lassen sich nicht zurückholen.

## Technik

- `20261228b_preventivi-mehrere.sql` entfernt den Index „höchstens eines
  gewählt“.
- `api/routes/cost-preventivi.js`: `uebernimmSumme()`, `sichereErstenBetrag()`.
  Das Kostenformular speichert Betrag und ersten Betrag selbst und schickt
  deshalb `betrag_uebernehmen: false`, beim Löschen als Parameter.
- Tests: `preventivi.test.js`, `preventivi-im-kostenformular.test.js`.

## Testen

1. Position mit 244 € → Preventivo über 300 € hinzufügen und wählen →
   Betrag 300 €, „Erster Betrag (geplant)“ 244 € steht in der Liste.
2. Beide wählen → 544 €. Eines abwählen → Betrag des anderen.
3. Dasselbe über den Knopf mit dem Dokumentsymbol in der Budgetliste.
