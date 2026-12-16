-- Migration: persönliche Einstellungen je Benutzer
-- Datum: 2026-12-16
--
-- Wunsch Sophie (16.12.2026): Spaltenbreiten, Spalten-Reihenfolge,
-- ausgeblendete Spalten, eingeklappte Karten, gespeicherte Filter und
-- Zeilen pro Seite sollen pro Benutzer gespeichert sein - nicht nur im
-- Browser, sondern auch auf einem anderen Gerät gelten.
--
-- Eine Zeile je Benutzer und Schlüssel, der Wert als JSON. Welche
-- Schlüssel erlaubt sind, prüft api/routes/einstellungen.js.
--
-- Kein eigenes BEGIN/COMMIT: der Runner fasst die Datei in eine
-- Transaktion (api/scripts/migrate.js).
--
-- Ausfuehren (als Eigentümer der Tabellen, siehe
-- scripts/server/README-migrationen.md):
--   cd /var/www/kunstmeran/app/api
--   sudo -u postgres \
--     MIGRATE_DATABASE_URL="postgresql:///kunstmeran?host=/var/run/postgresql" \
--     node scripts/migrate.js

CREATE TABLE IF NOT EXISTS benutzer_einstellungen (
    user_id     uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    schluessel  text NOT NULL,
    wert        jsonb NOT NULL,
    updated_at  timestamptz NOT NULL DEFAULT now(),
    PRIMARY KEY (user_id, schluessel),
    CONSTRAINT benutzer_einstellungen_schluessel_check CHECK (schluessel ~ '^[A-Za-z0-9_.-]{1,60}$')
);

COMMENT ON TABLE benutzer_einstellungen IS
    'Persönliche Einstellungen der Oberfläche je Benutzer (Spalten, Filter, Karten, Zeilen pro Seite)';

-- Rechte (siehe 20261026g_rechte-nachziehen.sql)
DO $$
BEGIN
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'kunstmeran_app') THEN
        GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE benutzer_einstellungen TO kunstmeran_app;
    END IF;
END $$;

-- Kontrolle nach dem Einspielen:
--   \d benutzer_einstellungen
