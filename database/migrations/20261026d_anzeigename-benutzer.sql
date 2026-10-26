-- =====================================================================
-- Anzeigename der Benutzer aus Microsoft Entra uebernehmen
-- =====================================================================
--
-- Gemeldet am 26.10.2026: "es gibt eine userin da steht nur ihr nachname
-- bei den anderen ueberall vor u nachname".
--
-- Ursache: die Tabelle users hatte kein Feld fuer den Anzeigenamen. Bei
-- der Erstanmeldung setzte api/routes/auth.js
--
--     username = email.split('@')[0]
--
-- Bei "anna.rossi@..." ergibt das "anna.rossi" und sieht nach Vor- und
-- Nachname aus. Bei "rossi@..." ergibt es "rossi" - also nur der
-- Nachname. Das ID-Token von Entra enthaelt den vollen Anzeigenamen im
-- Claim "name", der wurde aber nur in die Session geschrieben und nie
-- gespeichert.
--
-- Diese Migration legt die Spalte an. Gefuellt wird sie beim naechsten
-- Login jedes Benutzers automatisch (auth.js). Solange sie leer ist,
-- zeigt die Oberflaeche weiter username an - niemand bleibt also
-- namenlos.
-- =====================================================================

BEGIN;

ALTER TABLE users
    ADD COLUMN IF NOT EXISTS display_name text;

COMMENT ON COLUMN users.display_name IS
    'Anzeigename aus dem Entra-ID-Token (Claim "name"). Wird bei jedem Login aktualisiert. Leer bei externen Benutzern ohne Login - dort gilt username.';

COMMIT;
