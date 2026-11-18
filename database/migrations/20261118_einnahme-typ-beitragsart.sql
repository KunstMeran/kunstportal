-- Migration: Typ und Beitragsart einer Einnahme
-- Datum: 2026-11-18
--
-- Gewuenscht am 18.11.2026 fuer die Einnahmenplanung:
--   - statt des freien Felds "Name / Bezeichnung" eine Auswahl
--     (Sponsoring, Spende, Oeffentlicher Beitrag, Crowdfunding,
--     Anderes); eine eigene Bezeichnung nur noch bei "Anderes"
--   - zusaetzlich waehlbar: Publikation, Investition oder Ordentlicher
--     Beitrag
--
-- Der Typ-Filter ueber der Liste filterte bisher auf ein Feld, das es
-- in der Tabelle nicht gab - er fand deshalb nie etwas. Die Werte, die
-- er anbot (Zuschuss Provinz / Gemeinde / Region / Stiftung,
-- Mitgliedsbeitrag, Erloese, Sonstige), konnte man nirgends eingeben.
--
-- Zwei Spalten auf funding_sources. Die Schluessel sind bewusst ohne
-- Umlaute und klein geschrieben (sie stehen so in der DB, in der API
-- und im Frontend):
--
--   typ          sponsoring             Sponsoring
--                spende                 Spende
--                oeffentlicher_beitrag  Oeffentlicher Beitrag
--                crowdfunding           Crowdfunding
--                anderes                Anderes - mit eigener Bezeichnung
--                                       in funding_sources.name
--
--   beitragsart  publikation            Publikation
--                investition            Investition
--                ordentlich             Ordentlicher Beitrag
--                NULL                   keine Angabe (freiwillig, bei
--                                       jedem Typ waehlbar)
--
-- Bestehende Einnahmen bekommen den Typ 'anderes'. Ihr bisheriger Name
-- ist damit die Bezeichnung und bleibt unveraendert stehen - es wird
-- nichts geraten und nichts umbenannt. Wer eine alte Einnahme einem der
-- vier festen Typen zuordnen will, stellt sie im Formular um.
--
-- funding_sources.name bleibt Pflicht (NOT NULL) und wird ueberall
-- weiterverwendet (Abgabestelle bei Rechnungen, Projektseite,
-- Liquiditaetsplanung). Bei den vier festen Typen setzt das Frontend
-- den Namen aus Typ, Geber und Beitragsart zusammen, z. B.
-- "Oeffentlicher Beitrag – Autonome Provinz Bozen (Investition)".
--
-- Dieselben Werte stehen in api/routes/funding-sources.js
-- (EINNAHME_TYPEN, EINNAHME_BEITRAGSARTEN) und in public/js/app.js.
-- api/test/einnahme-typ-beitragsart.test.js prueft, dass die drei
-- Stellen uebereinstimmen.
--
-- Wiederholbar: alle Anweisungen sind IF NOT EXISTS bzw. werden vorher
-- verworfen. Kein eigenes BEGIN/COMMIT - der Migrations-Runner fasst die
-- Datei ein, damit Migration und Eintrag in schema_migrations in einer
-- Transaktion stehen (siehe api/scripts/migrate.js).
--
-- Ausfuehren (wiederholbar):
--   cd api && npm run migrate
--
-- Danach die API neu starten: middleware/spalten.js cacht das
-- Tabellenschema pro Prozess, sonst werden typ und beitragsart als
-- unbekannte Spalten mit HTTP 400 abgewiesen.

-- ==========================================================
-- Typ der Einnahme
-- ==========================================================
-- NOT NULL mit Default: bestehende Zeilen bekommen beim Anlegen der
-- Spalte 'anderes', und ein Aufrufer, der keinen Typ mitschickt, auch.
ALTER TABLE funding_sources
    ADD COLUMN IF NOT EXISTS typ text NOT NULL DEFAULT 'anderes';

-- CHECK vorher verwerfen, damit die Migration wiederholbar bleibt -
-- ADD CONSTRAINT kennt kein IF NOT EXISTS.
ALTER TABLE funding_sources DROP CONSTRAINT IF EXISTS funding_sources_typ_check;
ALTER TABLE funding_sources ADD CONSTRAINT funding_sources_typ_check
    CHECK (typ IN ('sponsoring', 'spende', 'oeffentlicher_beitrag', 'crowdfunding', 'anderes'));

COMMENT ON COLUMN funding_sources.typ IS
    'Typ der Einnahme: sponsoring, spende, oeffentlicher_beitrag, crowdfunding, anderes (eigene Bezeichnung in name)';

-- ==========================================================
-- Art des Beitrags
-- ==========================================================
-- Freiwillig und bei jedem Typ waehlbar, deshalb ohne NOT NULL und
-- ohne Default: NULL heisst "keine Angabe".
ALTER TABLE funding_sources
    ADD COLUMN IF NOT EXISTS beitragsart text;

ALTER TABLE funding_sources DROP CONSTRAINT IF EXISTS funding_sources_beitragsart_check;
ALTER TABLE funding_sources ADD CONSTRAINT funding_sources_beitragsart_check
    CHECK (beitragsart IS NULL OR beitragsart IN ('publikation', 'investition', 'ordentlich'));

COMMENT ON COLUMN funding_sources.beitragsart IS
    'Art des Beitrags: publikation, investition, ordentlich (Ordentlicher Beitrag). NULL = keine Angabe.';

-- ==========================================================
-- Rechte (siehe 20261026g_rechte-nachziehen.sql)
-- ==========================================================
DO $$
BEGIN
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'kunstmeran_app') THEN
        GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE funding_sources TO kunstmeran_app;
    END IF;
END $$;

-- Kontrolle nach dem Einspielen:
--   SELECT typ, beitragsart, count(*) FROM funding_sources
--    GROUP BY typ, beitragsart ORDER BY typ, beitragsart;
--   -- direkt nach dem ersten Lauf: alle Zeilen typ = 'anderes', beitragsart leer
