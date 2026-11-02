-- Migration: Zahlungsarten fuer Rechnungen
-- Datum: 2026-11-02
--
-- Eine Rechnung bekommt eine Zahlungsart. Wer eine Rechnung als bezahlt
-- markieren darf und mit welchen Zahlungsarten, steht pro Workspace.
--
-- Vier Schluessel, bewusst ohne Umlaute und klein geschrieben (sie
-- stehen so in der DB, in der API und im Frontend):
--
--   ueberweisung   Ueberweisung
--   kreditkarte    Kreditkarte
--   bar            Bar / Kassa
--   sepa           SEPA-Lastschrift
--
-- Regeln (festgelegt am 02.11.2026):
--   - Admins (users.role = 'admin') duerfen immer alles und alle vier
--     Arten. Das steht NICHT in der Datenbank, sondern in
--     api/middleware/auth.js - die Rolle wird dort frisch gelesen.
--   - Fuer alle anderen gilt workspaces.zahlungsarten: wer mindestens
--     eine erlaubte Art hat, darf Rechnungen als bezahlt markieren,
--     aber nur mit einer der erlaubten Arten.
--   - Ueber mehrere Workspaces hinweg gilt die VEREINIGUNGSMENGE. Das
--     passt zur uebrigen Aggregation in user_permissions, wo die
--     hoechste Stufe gewinnt (MAX) - eine Erlaubnis in einem Workspace
--     wird durch einen anderen nicht zurueckgenommen.
--
-- invoices.zahlungsart darf NULL sein: "noch keine Angabe". Bestehende
-- Rechnungen bleiben damit unveraendert.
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
-- Tabellenschema pro Prozess, sonst wird zahlungsart als unbekannte
-- Spalte mit HTTP 400 abgewiesen.

-- ==========================================================
-- Hilfsfunktion: die vier gueltigen Schluessel an einer Stelle
-- ==========================================================
-- So steht der Wertebereich nur einmal im SQL und beide CHECKs
-- verwenden ihn. IMMUTABLE, damit er in einem CHECK zulaessig ist.
CREATE OR REPLACE FUNCTION zahlungsart_schluessel()
RETURNS text[]
LANGUAGE sql
IMMUTABLE
AS $$ SELECT ARRAY['ueberweisung', 'kreditkarte', 'bar', 'sepa']::text[] $$;

COMMENT ON FUNCTION zahlungsart_schluessel() IS
    'Die vier gueltigen Zahlungsart-Schluessel: ueberweisung, kreditkarte, bar, sepa';

-- ==========================================================
-- Rechnung: welche Zahlungsart wurde verwendet?
-- ==========================================================
ALTER TABLE invoices
    ADD COLUMN IF NOT EXISTS zahlungsart text;

-- CHECK vorher verwerfen, damit die Migration wiederholbar bleibt -
-- ADD CONSTRAINT kennt kein IF NOT EXISTS.
ALTER TABLE invoices DROP CONSTRAINT IF EXISTS invoices_zahlungsart_check;
ALTER TABLE invoices ADD CONSTRAINT invoices_zahlungsart_check
    CHECK (zahlungsart IS NULL OR zahlungsart = ANY (zahlungsart_schluessel()));

COMMENT ON COLUMN invoices.zahlungsart IS
    'Zahlungsart der Rechnung: ueberweisung, kreditkarte, bar, sepa. NULL = noch keine Angabe';

-- ==========================================================
-- Workspace: welche Zahlungsarten sind dort erlaubt?
-- ==========================================================
-- Leeres Array = niemand aus diesem Workspace darf Rechnungen als
-- bezahlt markieren. Das ist die Vorgabe fuer bestehende Workspaces:
-- die Erlaubnis wird bewusst von Hand angekreuzt.
ALTER TABLE workspaces
    ADD COLUMN IF NOT EXISTS zahlungsarten text[] NOT NULL DEFAULT '{}'::text[];

ALTER TABLE workspaces DROP CONSTRAINT IF EXISTS workspaces_zahlungsarten_check;
ALTER TABLE workspaces ADD CONSTRAINT workspaces_zahlungsarten_check
    CHECK (zahlungsarten <@ zahlungsart_schluessel());

COMMENT ON COLUMN workspaces.zahlungsarten IS
    'Erlaubte Zahlungsarten dieses Workspace (Teilmenge von ueberweisung, kreditkarte, bar, sepa); leer = darf nicht als bezahlt markieren';

-- ==========================================================
-- user_permissions: erlaubte Zahlungsarten mitliefern
-- ==========================================================
-- Die Sicht fasst die Workspaces eines Benutzers zusammen. Sie bekommt
-- EINE neue Spalte zahlungsarten; alle bisherigen Spalten bleiben
-- unveraendert in Name, Typ und Reihenfolge.
--
-- Das DROP davor ist Absicht: in der Historie gibt es zwei Varianten
-- der Sicht (ueber users bzw. ueber auth.users, user_email als text
-- bzw. varchar). CREATE OR REPLACE VIEW kann einen Spaltentyp nicht
-- aendern und wuerde dann abbrechen. Es haengt nichts an der Sicht -
-- sie wird nur von der API gelesen.
DROP VIEW IF EXISTS user_permissions;

CREATE OR REPLACE VIEW user_permissions AS
WITH zahlungsarten_je_benutzer AS (
    -- Vereinigungsmenge ueber alle aktiven Workspaces des Benutzers
    SELECT uw.user_id,
           array_agg(DISTINCT za ORDER BY za) AS zahlungsarten
      FROM user_workspaces uw
      JOIN workspaces w ON w.id = uw.workspace_id AND w.is_active = true
      CROSS JOIN LATERAL unnest(w.zahlungsarten) AS za
     GROUP BY uw.user_id
)
SELECT
    u.id as user_id,
    u.email as user_email,
    MAX(w.access_dashboard) as access_dashboard,
    MAX(w.access_projekte) as access_projekte,
    MAX(w.access_rechnungen) as access_rechnungen,
    MAX(w.access_bewegungen) as access_bewegungen,
    MAX(w.access_lieferanten) as access_lieferanten,
    MAX(w.access_mitglieder) as access_mitglieder,
    MAX(w.access_einnahmen) as access_einnahmen,
    MAX(w.access_konfiguration) as access_konfiguration,
    MAX(w.access_inventar) as access_inventar,
    MAX(w.access_reporting) as access_reporting,
    BOOL_OR(w.rechnungen_nur_zugewiesene) as rechnungen_nur_zugewiesene,
    BOOL_OR(uw.is_admin) as is_workspace_admin,
    -- Benutzer ohne Workspace oder ohne angekreuzte Art: leeres Array,
    -- nicht NULL - die API kann es dann ohne Sonderfall durchreichen.
    COALESCE(za.zahlungsarten, '{}'::text[]) as zahlungsarten
FROM users u
LEFT JOIN user_workspaces uw ON u.id = uw.user_id
LEFT JOIN workspaces w ON uw.workspace_id = w.id AND w.is_active = true
LEFT JOIN zahlungsarten_je_benutzer za ON za.user_id = u.id
GROUP BY u.id, u.email, za.zahlungsarten;

COMMENT ON VIEW user_permissions IS
    'Aggregierte Berechtigungen pro Benutzer ueber alle aktiven Workspaces; zahlungsarten ist die Vereinigungsmenge der erlaubten Zahlungsarten';

-- ==========================================================
-- Rechte (siehe 20261026g_rechte-nachziehen.sql)
-- ==========================================================
-- Die Sicht wird neu angelegt und hat damit die Rechte der alten nicht
-- mehr. Ohne diesen Block liest die Anwendung sie nicht mehr:
-- "permission denied for view user_permissions".
DO $$
BEGIN
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'kunstmeran_app') THEN
        GRANT SELECT ON user_permissions TO kunstmeran_app;
        GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE invoices TO kunstmeran_app;
        GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE workspaces TO kunstmeran_app;
        GRANT EXECUTE ON FUNCTION zahlungsart_schluessel() TO kunstmeran_app;
    END IF;
END $$;

-- Kontrolle nach dem Einspielen:
--   SELECT zahlungsart_schluessel();
--   SELECT column_name FROM information_schema.columns
--    WHERE table_name = 'user_permissions' AND column_name = 'zahlungsarten';
--   SELECT name, zahlungsarten FROM workspaces ORDER BY name;
