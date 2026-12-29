# Projektsoftware Kunsthaus Meran

Webanwendung zur Verwaltung von Projekten, Budgets, Rechnungen und Personalstunden fuer das Kunsthaus Meran.

**Version:** 2.0
**Stand:** August 2026
**Backend:** Hetzner VPS (PostgreSQL + Express.js)

---

## Projektstruktur

```
kunstmeran-app/
├── public/                    # Frontend (statische Dateien)
│   ├── index.html             # Login-Seite
│   ├── app.html               # Hauptanwendung
│   ├── css/
│   │   ├── style.css
│   │   └── tokens.css
│   ├── js/
│   │   ├── app.js             # Hauptlogik
│   │   ├── auth.js            # Authentifizierung
│   │   ├── config.js          # Konfiguration
│   │   ├── data.js            # Datenmodelle
│   │   ├── data-adapter.js    # API-Adapter
│   │   └── ...
│   └── assets/
│       ├── icons/             # SVG Icons
│       └── logo.png
│
├── database/                  # Datenbank
│   └── migrations/            # SQL-Migrationen (58 Dateien)
│
├── docs/                      # Dokumentation
│   ├── HETZNER_MIGRATION_PLAN.md
│   ├── HETZNER_SETUP_ANLEITUNG.md
│   ├── database-schema.md
│   └── guides/
│       ├── Benutzerhandbuch.md
│       ├── Administrator.md
│       └── Technische_Dokumentation.md
│
├── .env.example               # Umgebungsvariablen-Vorlage
├── .gitignore
├── package.json
└── README.md
```

---

## Features

### Hauptmodule
- **Dashboard** - Projektuebersicht mit Kostenauswertung
- **Projekte** - Projektverwaltung mit Budgetplanung
- **EK-Rechnungen** - DATEV-Import, PDF-Verknuepfung, Status-Tracking
- **Lieferanten** - Stammdatenverwaltung mit Partita IVA
- **Mitglieder** - Mitgliederverwaltung mit Beitragszahlungen
- **Shop & Kasse** - Inventar, Verkaeufe, Kassenabschluss
- **Zeiterfassung** - Stundenerfassung fuer Personal
- **Reporting** - Deckungsbeitragsrechnung, Bilanz/GuV

### Berechtigungssystem
4-stufiges Berechtigungssystem pro Modul:
- `none` - Kein Zugriff
- `read` - Nur lesen
- `write` - Bearbeiten
- `delete` - Loeschen

---

## Technologie-Stack

| Komponente | Technologie |
|------------|-------------|
| Frontend | HTML5, CSS3, Vanilla JavaScript |
| Backend | Express.js (Node.js) |
| Datenbank | PostgreSQL 16 |
| Auth | Session-basiert (httpOnly Cookies) |
| Hosting | Hetzner VPS CX21 |
| Reverse Proxy | Caddy (automatisches SSL) |

---

## Installation

### Lokal (Entwicklung)
```bash
# Repository klonen
git clone <repo-url>
cd kunstmeran-app

# Dependencies installieren
npm install

# .env konfigurieren
cp .env.example .env
# .env bearbeiten mit DB-Credentials

# Server starten
npm start
```

### Hetzner (Produktion)
Siehe [docs/HETZNER_SETUP_ANLEITUNG.md](docs/HETZNER_SETUP_ANLEITUNG.md)

---

## Datenbank

**34 Tabellen** mit Row-Level-Security (RLS):
- Kern: `projects`, `invoices`, `suppliers`, `datev_bookings`
- Budget: `budget_entries`, `chart_of_accounts`, ...
- Shop: `shop_artikel`, `shop_verkaeufe`, `shop_kassenabschluss`, ...
- Berechtigungen: `workspaces`, `user_workspaces`, `users`

Vollstaendiges Schema: [docs/database-schema.md](docs/database-schema.md)

---

## Migration von Supabase

Detaillierter Migrationsplan: [docs/HETZNER_MIGRATION_PLAN.md](docs/HETZNER_MIGRATION_PLAN.md)

---

## Tests

Ohne Datenbank und ohne laufenden Server lauffaehig (`node:test`, keine
zusaetzlichen Abhaengigkeiten):

```bash
cd api
npm test
```

Zusaetzlich ein Smoke-Test gegen eine laufende Instanz, der jeden
Endpunkt mit jeder Methode ohne Session gegen HTTP 401 prueft:

```bash
API_BASE_URL=http://localhost:3000/api/v1 npm run test:smoke
```

Nach Aenderungen an `api/middleware/crud.js`, `api/middleware/auth.js`
oder `api/routes/auth.js` bitte beides laufen lassen.

---

## Update einspielen

Auf dem Server, als Benutzer `kunstmeran`:

```bash
cd /var/www/kunstmeran/app
./scripts/server/deploy.sh
```

Backup, Code, Migrationen, Neustart und Prüfung in der richtigen
Reihenfolge; ohne fehlerfreie Migration kein Neustart. Einzelheiten:
[docs/AENDERUNGEN_DEPLOY_SCRIPT_20261228.md](docs/AENDERUNGEN_DEPLOY_SCRIPT_20261228.md)

---

## Migrationen

Eingespielte Migrationen stehen in der Tabelle `schema_migrations`:

```bash
cd api
npm run migrate:status     # Was ist eingespielt, was offen?
npm run migrate            # offene Dateien einspielen
```

Neue Migrationsdateien mit Praefix `YYYYMMDD_` benennen, damit die
alphabetische Reihenfolge der zeitlichen entspricht. Vor dem Einspielen
immer ein Backup ziehen.

---

## Version und "Was ist neu"

Das Portal prueft selbst, ob der Server eine neuere Version hat, zeigt
dann den Knopf "Aktualisieren" und danach einmal "Was ist neu". Bei
jedem Update, das Dateien unter `public/` aendert:

1. `public/app.html`: `<meta name="app-version">` hochzaehlen
2. `public/version.json`: `"version"` auf denselben Wert
3. `public/version.json`: Eintrag in `"neu"` ergaenzen (de/it/en)

`api/test/portal-version.test.js` schlaegt an, wenn etwas davon fehlt.
Einzelheiten: [docs/AENDERUNGEN_VERSIONSHINWEIS_20261118.md](docs/AENDERUNGEN_VERSIONSHINWEIS_20261118.md)

---

## Shop

- [docs/SHOP_LISTEN_IMPORT.md](docs/SHOP_LISTEN_IMPORT.md) - Excel-Listen
  einspielen und Fotos am Handy nachtragen
- [docs/SHOP_KONZEPT.html](docs/SHOP_KONZEPT.html) - fuer die Abstimmung:
  wie der Shop heute laeuft (Excel-Listen, Kassabuch, DATEV, Besucher),
  was dabei dreifach erfasst wird und wie es stattdessen gehen koennte
- [docs/AENDERUNGEN_SHOP_DEPOT_20261222.md](docs/AENDERUNGEN_SHOP_DEPOT_20261222.md) -
  Shop: Depot geht bei jedem Verkauf zurück (22.12.2026)
- [docs/AENDERUNGEN_VERFUEGBAR_ZWEI_SICHTEN_20261229.md](docs/AENDERUNGEN_VERFUEGBAR_ZWEI_SICHTEN_20261229.md) -
  Verfügbar (geplant) und (IST), Spalten der Projektliste, Verknüpfungen
  gelöschter Positionen, Kostenstellen übersetzt
- [docs/AENDERUNGEN_PREVENTIVI_20261228.md](docs/AENDERUNGEN_PREVENTIVI_20261228.md) -
  mehrere Preventivi wählen und summieren, erster Betrag bleibt erhalten
- [docs/AENDERUNGEN_IST_KOSTEN_RECHT_20261228.md](docs/AENDERUNGEN_IST_KOSTEN_RECHT_20261228.md) -
  Recht „IST-Kosten erfassen“, Preventivi löschen mit Schreibrecht
- [docs/AENDERUNGEN_BUDGET_ANZEIGE_20261228.md](docs/AENDERUNGEN_BUDGET_ANZEIGE_20261228.md) -
  Projektseite: Verfügbar = Budget − Geplant, Offene Kosten, Kostenstellen
  mit PL / Person, Kostenstelle im Kostenformular
- [docs/AENDERUNGEN_BUDGETLISTE_RECHNUNGEN_20261222.md](docs/AENDERUNGEN_BUDGETLISTE_RECHNUNGEN_20261222.md) -
  Projektseite: Budgetliste und Rechnungen als zwei Listen, Kosten einer
  Person zuordnen, Budget pro PL immer sichtbar
- [docs/AENDERUNGEN_PROJEKTDETAIL_20261102.md](docs/AENDERUNGEN_PROJEKTDETAIL_20261102.md) -
  Projekt-Detailansicht: Rechnungskontrolle in der Bewegungstabelle,
  Zahlungsarten je Workspace, geplante Positionen gefiltert
- [docs/BUECHER_LISTEN.md](docs/BUECHER_LISTEN.md) - die zwei Buecher-Listen
  (auf Kommission / im Besitz): Rechenregeln, Technik, Einspielen
- [docs/AENDERUNGEN_SHOPLISTEN_20261102.md](docs/AENDERUNGEN_SHOPLISTEN_20261102.md) -
  Kommission und Besitz vom 02.11.2026: Maske scrollt, Excel-Export folgt
  dem Filter, Uebersicht zeigt verkaufte Stueck und Einkaufspreis
- [docs/SHOP_DURCHSICHT_20261027.md](docs/SHOP_DURCHSICHT_20261027.md) -
  Bestandsaufnahme des Moduls: was doppelt ist, was nicht mehr schreibt,
  welche Wege es gibt. **Vor Arbeiten am alten Shop-Modul lesen.**

---

## Shop-Listen aus der Excel

Die Listen "Kunsthandwerk und Objekte auf Kommission" und "... im
Besitz" werden aus den Excel-Dateien eingespielt: erzeugen mit
`database/import/import_shop_*.py`, einspielen auf dem Server mit
`scripts/server/shop-liste-import.sh`. Der ganze Weg inkl. Pruefbericht
und Kontrolle danach: [docs/SHOP_LISTEN_IMPORT.md](docs/SHOP_LISTEN_IMPORT.md)

---

## Backups

`scripts/server/backup.sh` sichert Datenbank und Storage auf dem Server.
Einrichtung inkl. Cron, Offsite-Uebertragung und Wiederherstellung:
[docs/BACKUP_ANLEITUNG.md](docs/BACKUP_ANLEITUNG.md)

---

## Sicherheit

- [docs/SECURITY.md](docs/SECURITY.md) - Haertung von Server, Datenbank und Anwendung
- [docs/AENDERUNGEN_20261026.md](docs/AENDERUNGEN_20261026.md) - Sicherheitskorrekturen vom 26.10.2026 inkl. Deployment-Reihenfolge
- [docs/AENDERUNGEN_BARBARA_20261026_27.md](docs/AENDERUNGEN_BARBARA_20261026_27.md) - Punkte aus der Besprechung vom 26.10.2026 und die Nachtraege vom 27.10.: Deployment-Reihenfolge und was danach zu pruefen ist

Die API benoetigt `AZURE_TENANT_ID` und `AZURE_CLIENT_ID` in der `.env`,
um die SSO-Tokens zu pruefen, und startet ohne diese Werte bewusst nicht.
Siehe `.env.example`.

---

## Kontakt

Controlling Solutions
Entwicklung & Support
