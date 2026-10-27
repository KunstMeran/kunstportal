-- =====================================================================
-- Soft Delete fuer shop_kommission und shop_besitz
-- Datum: 2026-10-27
-- =====================================================================
--
-- Bis heute war Loeschen in den beiden Shop-Listen endgueltig, samt
-- Fotos: die Route entfernte die Zeile, loeschte die Eintraege in
-- shop_fotos und verwarf die Dateien im Storage. Der Papierkorb kannte
-- nur datev_bookings und invoices.
--
-- In den Listen stehen 346 bzw. 162 aus einer Excel uebernommene
-- Zeilen, an denen mehrere Leute arbeiten. Ein Fehlklick kostete bisher
-- eine Zeile mitsamt ihren Fotos, ohne jeden Weg zurueck.
--
-- Aufbau wie bei 20261026_soft-delete-datev-invoices.sql:
--   - Spalten deleted_at / deleted_by
--   - ein BEFORE-DELETE-Trigger als Sicherheitsnetz fuer jeden
--     Code-Pfad, der spaeter dazukommt, fuer Import-Scripts und fuer
--     manuelles SQL
-- Die Routen setzen deleted_at selbst und zusaetzlich deleted_by.
--
-- Die Fotos bleiben beim Loeschen unangetastet - ein wiederhergestellter
-- Eintrag ohne seine Fotos waere nur die halbe Wiederherstellung. Sie
-- haengen ueber shop_fotos.eintrag_id weiter an der Zeile und tauchen
-- wieder auf, sobald deleted_at auf NULL steht.
--
-- Keine Indizes auf deleted_at: bei 346 und 162 Zeilen liest PostgreSQL
-- ohnehin die ganze Tabelle.
--
-- Rueckbau:
--   DROP TRIGGER trg_soft_delete ON shop_kommission;
--   DROP TRIGGER trg_soft_delete ON shop_besitz;
--   DROP FUNCTION fn_soft_delete_shop_kommission();
--   DROP FUNCTION fn_soft_delete_shop_besitz();
-- =====================================================================

BEGIN;

-- ---------------------------------------------------------------------
-- 1. Spalten
-- ---------------------------------------------------------------------
ALTER TABLE shop_kommission ADD COLUMN IF NOT EXISTS deleted_at timestamptz;
ALTER TABLE shop_kommission ADD COLUMN IF NOT EXISTS deleted_by uuid;
ALTER TABLE shop_besitz     ADD COLUMN IF NOT EXISTS deleted_at timestamptz;
ALTER TABLE shop_besitz     ADD COLUMN IF NOT EXISTS deleted_by uuid;

COMMENT ON COLUMN shop_kommission.deleted_at IS
    'Soft Delete: NULL = aktiv, Zeitstempel = geloescht. Fotos bleiben erhalten.';
COMMENT ON COLUMN shop_besitz.deleted_at IS
    'Soft Delete: NULL = aktiv, Zeitstempel = geloescht. Fotos bleiben erhalten.';

-- ---------------------------------------------------------------------
-- 2. Trigger
-- ---------------------------------------------------------------------
-- RETURN NULL in einem BEFORE-DELETE bricht das DELETE ab: die Zeile
-- bleibt stehen, der Aufrufer sieht 0 betroffene Zeilen. Die Routen in
-- api/routes/shop-listen.js setzen deleted_at deshalb selbst per UPDATE
-- und verlassen sich nicht auf den Trigger.

CREATE OR REPLACE FUNCTION fn_soft_delete_shop_kommission()
RETURNS trigger
LANGUAGE plpgsql
AS $$
BEGIN
    IF OLD.deleted_at IS NULL THEN
        UPDATE shop_kommission SET deleted_at = now() WHERE id = OLD.id;
    END IF;
    RETURN NULL;
END;
$$;

CREATE OR REPLACE FUNCTION fn_soft_delete_shop_besitz()
RETURNS trigger
LANGUAGE plpgsql
AS $$
BEGIN
    IF OLD.deleted_at IS NULL THEN
        UPDATE shop_besitz SET deleted_at = now() WHERE id = OLD.id;
    END IF;
    RETURN NULL;
END;
$$;

DROP TRIGGER IF EXISTS trg_soft_delete ON shop_kommission;
CREATE TRIGGER trg_soft_delete
    BEFORE DELETE ON shop_kommission
    FOR EACH ROW EXECUTE FUNCTION fn_soft_delete_shop_kommission();

DROP TRIGGER IF EXISTS trg_soft_delete ON shop_besitz;
CREATE TRIGGER trg_soft_delete
    BEFORE DELETE ON shop_besitz
    FOR EACH ROW EXECUTE FUNCTION fn_soft_delete_shop_besitz();

-- ---------------------------------------------------------------------
-- 3. Ausnahme: der Import darf weiterhin wirklich loeschen
-- ---------------------------------------------------------------------
-- besitz_import.sql / kommission_import.sql beginnen mit DELETE FROM
-- und spielen die Liste komplett neu ein. Mit dem Trigger wuerde dieses
-- DELETE nichts mehr entfernen - die alten Zeilen blieben als
-- "geloescht" stehen und der Import legte 162 neue daneben.
--
-- Deshalb kann der Trigger fuer die Dauer einer Sitzung abgeschaltet
-- werden; scripts/server/shop-liste-import.sh tut das. Ausserhalb einer
-- solchen Sitzung ist die Variable nicht gesetzt und der Trigger greift.
CREATE OR REPLACE FUNCTION fn_soft_delete_shop_kommission()
RETURNS trigger
LANGUAGE plpgsql
AS $$
BEGIN
    IF current_setting('app.shop_import', true) = 'an' THEN
        RETURN OLD;   -- wirklich loeschen
    END IF;
    IF OLD.deleted_at IS NULL THEN
        UPDATE shop_kommission SET deleted_at = now() WHERE id = OLD.id;
    END IF;
    RETURN NULL;
END;
$$;

CREATE OR REPLACE FUNCTION fn_soft_delete_shop_besitz()
RETURNS trigger
LANGUAGE plpgsql
AS $$
BEGIN
    IF current_setting('app.shop_import', true) = 'an' THEN
        RETURN OLD;
    END IF;
    IF OLD.deleted_at IS NULL THEN
        UPDATE shop_besitz SET deleted_at = now() WHERE id = OLD.id;
    END IF;
    RETURN NULL;
END;
$$;

COMMIT;

SELECT 'shop_kommission' AS tabelle, COUNT(*) FILTER (WHERE deleted_at IS NULL) AS aktiv,
       COUNT(*) FILTER (WHERE deleted_at IS NOT NULL) AS geloescht FROM shop_kommission
UNION ALL
SELECT 'shop_besitz', COUNT(*) FILTER (WHERE deleted_at IS NULL),
       COUNT(*) FILTER (WHERE deleted_at IS NOT NULL) FROM shop_besitz;
