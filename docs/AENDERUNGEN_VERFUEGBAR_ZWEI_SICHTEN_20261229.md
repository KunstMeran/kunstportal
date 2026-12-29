# Änderungen 29.12.2026 – Verfügbar in zwei Sichten, Verknüpfungen, Projektliste

Version **20261229a**. Keine Migration, aber **API-Neustart nötig** (neue
Route `/costs/summen`) – macht `scripts/server/deploy.sh`.

Anlass: Mail von Adriana Ghimp vom 28.12.2026, 17:04 Uhr.

## 1. Verknüpfungen

**Fehler:** Wurde eine Budgetposition gelöscht, blieben ihre Rechnungen als
„verknüpft“ stehen und ließen sich nicht neu verknüpfen. Ursache: Kosten
werden weich gelöscht, die Zeile in `cost_links` bleibt, und die Abfragen
prüften nicht, ob es die Position noch gibt.

Jetzt zählen nur Verknüpfungen, deren beide Seiten es noch gibt – beim
Anzeigen und beim Prüfen des offenen Rests (`api/routes/cost-links.js`). Das
wirkt auch auf alle schon betroffenen Rechnungen, es ist nichts zu bereinigen.

Verknüpfung löschen braucht jetzt Schreibrecht auf Projekte statt Löschrecht.
Neu geprüft wird dabei, ob der Benutzer das Projekt sehen darf.

## 2. Zwei Sichten

| Begriff | Berechnung | IT | EN |
|---|---|---|---|
| Verfügbar (geplant) | Budget − Geplant | Disponibilità prevista | Planned availability |
| Verfügbar (IST) | Budget − IST | Disponibilità effettiva | Actual availability |

- **Budget-Übersicht:** zwei Kästen, je mit Betrag, Balken und Verfügbar.
- **Budget pro PL:** beide Werte je PL.
- **Kostenstellen und Budgetliste:** Verfügbar (geplant).
- **Projektliste und Dashboard:** Verfügbar (IST).

**IST in Projektliste und Dashboard** enthält jetzt auch von Hand erfasste
IST-Kosten, wie die Projektseite. Vorher war es nur DATEV, derselbe Begriff
hätte zwei verschiedene Beträge gezeigt. Reporting ist unverändert.

## 3. Projektliste: Spalten

Knopf „Spalten“ wie auf der Projektseite: ein- und ausblenden, verschieben,
Breite ziehen, pro Benutzer gespeichert (`projektListeSpalten`). Neu und
standardmäßig ausgeblendet: „Geplant“ und „Verfügbar (geplant)“.

## 4. Kostenstellen übersetzt

`costCenters` in den Sprachdateien, Anzeige über `App.kostenstelleText()`.
Gespeichert und verglichen wird weiter der deutsche Name bzw. die Nummer,
gespeicherte Filter gelten in jeder Sprache. Ohne Übersetzung erscheint der
deutsche Name.

- Englisch: 5101–5204 (20261229a), Italienisch: 5101–5204 (20261229b, die
  Texte waren im PDF der Mail abgeschnitten und kamen nach). Nur Frontend,
  kein API-Neustart nötig.
- Auf den Reporting-Seiten und in Exporten bleiben die Namen deutsch.

## Testen

1. Budgetposition mit Rechnung löschen → die Rechnung ist wieder „nicht
   verknüpft“ und lässt sich einer anderen Position zuordnen.
2. Als PL ohne Löschrecht eine Verknüpfung löschen → geht.
3. Projekt öffnen → zwei Kästen; Verfügbar (IST) stimmt mit der Projektliste
   überein.
4. Projektliste → „Spalten“ → „Verfügbar (geplant)“ einblenden, neu laden →
   bleibt.
5. Auf Englisch umstellen → Kostenstellen englisch.

Tests: `api/test/verfuegbar-zwei-sichten.test.js`, dazu angepasste.
