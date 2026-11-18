-- Migration: Preventivi (Angebote) zu einer geplanten Kostenposition
-- Datum: 2026-11-18
--
-- Gewuenscht am 18.11.2026: "Projektdetail: da sollte man einfuegen
-- koennen Preventivo 1, Preis 1, Angebots-Anhang 1 und eine
-- Beschreibung, und dann soll man so viele Preventivi wie man mag
-- hinzufuegen. Dann Zeile 2, da moechte ich Sache 2, Preventivo 2 usw.
-- mit Betrag."
--
-- Auf Rueckfrage festgelegt:
--   - Die Preventivi haengen an der geplanten Kostenposition (costs,
--     cost_type = 'Provisorisch'). Die Position ist "die Sache", ihre
--     Zeile steht wie bisher in der Bewegungstabelle des Projekts.
--   - Je Position laesst sich EIN Preventivo als das gewaehlte
--     kennzeichnen. Sein Betrag wird der geplante Betrag der Position
--     (costs.amount); verknuepft mit der spaeteren Rechnung wird wie
--     bisher die Position (cost_links).
--
-- Bisher hatte eine geplante Position genau ein Angebot: Betrag,
-- Angebotsnummer und ein PDF direkt an der Zeile (costs.amount,
-- costs.invoice_number, costs.file_path). Diese Felder bleiben, wie sie
-- sind - es wird nichts in die neue Tabelle umgezogen.
--
-- Ein Preventivo:
--
--   bezeichnung   wer bzw. was - "Preventivo 1", Name des Anbieters
--   betrag        Preis, so wie er als geplante Kosten zaehlen soll
--   beschreibung  frei
--   file_path     Anhang im Ordner costs (wie die Belege zu Kosten)
--   gewaehlt      das gewaehlte Preventivo der Position - hoechstens
--                 eines, dafuer sorgt der Teilindex
--
-- Geloescht wird weich (deleted_at), wie bei costs.
--
-- ON DELETE CASCADE: costs werden im Betrieb ebenfalls nur weich
-- geloescht. Verschwindet eine Position doch einmal ganz aus der
-- Tabelle, gehen ihre Preventivi mit - ohne die Position sind sie
-- nicht mehr zuzuordnen.
--
-- Wiederholbar: alle Anweisungen sind IF NOT EXISTS. Kein eigenes
-- BEGIN/COMMIT - der Migrations-Runner fasst die Datei ein (siehe
-- api/scripts/migrate.js).
--
-- Ausfuehren (wiederholbar):
--   cd api && npm run migrate
--
-- Danach die API neu starten (neue Route /api/v1/cost-preventivi).

CREATE TABLE IF NOT EXISTS cost_preventivi (
    id           uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    cost_id      uuid NOT NULL REFERENCES costs(id) ON DELETE CASCADE,
    bezeichnung  text NOT NULL,
    betrag       numeric(12,2) NOT NULL DEFAULT 0,
    beschreibung text,
    file_path    text,
    gewaehlt     boolean NOT NULL DEFAULT false,
    created_at   timestamptz NOT NULL DEFAULT now(),
    updated_at   timestamptz NOT NULL DEFAULT now(),
    created_by   uuid,
    updated_by   uuid,
    deleted_at   timestamptz,
    deleted_by   uuid,
    CONSTRAINT cost_preventivi_bezeichnung_check CHECK (btrim(bezeichnung) <> ''),
    CONSTRAINT cost_preventivi_betrag_check CHECK (betrag >= 0)
);

COMMENT ON TABLE cost_preventivi IS
    'Preventivi (Angebote) zu einer geplanten Kostenposition. Beliebig viele je Position, hoechstens eines gewaehlt.';
COMMENT ON COLUMN cost_preventivi.gewaehlt IS
    'Das gewaehlte Preventivo der Position. Sein Betrag wird beim Waehlen nach costs.amount geschrieben.';
COMMENT ON COLUMN cost_preventivi.file_path IS
    'Anhang, Pfad unterhalb des Speicherorts: costs/preventivo-<id>.<endung>';

-- Die Preventivi einer Position, ohne die geloeschten
CREATE INDEX IF NOT EXISTS idx_cost_preventivi_cost
    ON cost_preventivi (cost_id)
 WHERE deleted_at IS NULL;

-- Hoechstens EIN gewaehltes Preventivo je Position. Als Teilindex,
-- damit beliebig viele nicht gewaehlte und geloeschte daneben stehen
-- koennen.
CREATE UNIQUE INDEX IF NOT EXISTS uq_cost_preventivi_gewaehlt
    ON cost_preventivi (cost_id)
 WHERE gewaehlt AND deleted_at IS NULL;

-- ==========================================================
-- Rechte (siehe 20261026g_rechte-nachziehen.sql)
-- ==========================================================
DO $$
BEGIN
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'kunstmeran_app') THEN
        GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE cost_preventivi TO kunstmeran_app;
    END IF;
END $$;

-- Kontrolle nach dem Einspielen:
--   \d cost_preventivi
--   SELECT count(*) FROM cost_preventivi;   -- 0
