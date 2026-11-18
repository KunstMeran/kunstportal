-- Migration: Der Kostentyp gehoert zur Buchung, nicht zum PDF
-- Datum: 2026-11-18
--
-- Gemeldet am 18.11.2026: "bei den Strukturkosten bleibt der Kostentyp
-- nicht".
--
-- Der Kostentyp einer Bewegung stand an zwei Stellen:
--
--   datev_bookings.kostentyp   geschrieben vom Dropdown in der
--                              Bewegungsliste
--   invoices.kostentyp         geschrieben von der Massenzuweisung in
--                              der Projektansicht, wenn an der Zeile
--                              ein PDF haengt
--
-- Angezeigt wurde bei jeder Zeile MIT PDF ausschliesslich der Wert der
-- Rechnung (invoices.kostentyp). Zwei Folgen:
--
--   1. Wer in der Bewegungsliste einen Kostentyp waehlte oder
--      entfernte, schrieb in die Buchung - und sah nach dem Neuladen
--      wieder den Wert der Rechnung. Die Auswahl "blieb nicht".
--   2. Ein PDF haengt an ALLEN Buchungszeilen mit derselben
--      Rechnungsnummer. Eine Rechnung, die auf mehrere Konten
--      aufgeteilt ist, konnte deshalb nur EINEN Kostentyp haben. Bei
--      den Strukturkosten ist genau das der Normalfall.
--
-- Ab jetzt gilt: der Kostentyp steht an der Buchungszeile
-- (datev_bookings.kostentyp) und nur dort. Die Oberflaeche liest und
-- schreibt nichts anderes mehr.
--
-- Diese Migration zieht die bestehenden Daten nach: Buchungen ohne
-- eigenen Kostentyp bekommen den Wert der Rechnung, den die Oberflaeche
-- bisher fuer sie angezeigt hat. Zugeordnet wird wie in der Oberflaeche
-- (public/js/data-adapter.js, getRechnungenMitStatus), in dieser
-- Rangfolge:
--
--   1. invoices.linked_booking_id = datev_bookings.id
--   2. datev_bookings.linked_invoice_id = invoices.id
--   3. gleiche Partita IVA und gleiche Rechnungsnummer ("/" zaehlt
--      nicht mit: "1/1405" = "11405")
--
-- Eine Buchung, die schon einen Kostentyp hat, wird NICHT angefasst.
-- Das ist der Wert, den jemand in der Bewegungsliste gewaehlt hat und
-- bisher nicht zu sehen bekam - er ist die juengere Absicht.
--
-- invoices.kostentyp bleibt stehen und wird nicht geleert. Die Spalte
-- wird fuer Zeilen mit Buchung nicht mehr gelesen; fuer PDFs ohne
-- Buchung ist sie weiterhin die einzige Stelle.
--
-- Wiederholbar: ein zweiter Lauf findet keine Buchung ohne Kostentyp
-- mehr, die er fuellen koennte - ausser jemand hat ihn inzwischen
-- bewusst entfernt. Der Runner fuehrt die Datei deshalb genau einmal
-- aus (schema_migrations). Kein eigenes BEGIN/COMMIT, der Runner fasst
-- die Datei ein (siehe api/scripts/migrate.js).
--
-- Ausfuehren:
--   cd api && npm run migrate

DO $$
DECLARE
    anzahl integer;
BEGIN
    UPDATE datev_bookings b
       SET kostentyp    = quelle.kostentyp,
           kostentyp_am = COALESCE(b.kostentyp_am, quelle.stand)
      FROM (
            SELECT DISTINCT ON (b2.id)
                   b2.id AS buchung_id,
                   btrim(i.kostentyp) AS kostentyp,
                   COALESCE(i.updated_at, i.created_at)::date AS stand
              FROM datev_bookings b2
              JOIN invoices i
                ON i.deleted_at IS NULL
               AND i.kostentyp IS NOT NULL
               AND btrim(i.kostentyp) <> ''
               AND (   i.linked_booking_id = b2.id
                    OR b2.linked_invoice_id = i.id
                    OR (    i.partita_iva = COALESCE(b2.partita_iva, '')
                        AND btrim(COALESCE(i.invoice_number, '')) <> ''
                        AND btrim(COALESCE(b2.dokument_nr, '')) <> ''
                        AND replace(btrim(i.invoice_number), '/', '')
                          = replace(btrim(b2.dokument_nr), '/', '')))
             WHERE b2.deleted_at IS NULL
               AND (b2.kostentyp IS NULL OR btrim(b2.kostentyp) = '')
             ORDER BY b2.id,
                      -- dieselbe Rangfolge wie in der Oberflaeche
                      (i.linked_booking_id IS NOT DISTINCT FROM b2.id) DESC,
                      (b2.linked_invoice_id IS NOT DISTINCT FROM i.id) DESC,
                      i.created_at,
                      i.id
           ) quelle
     WHERE b.id = quelle.buchung_id;

    GET DIAGNOSTICS anzahl = ROW_COUNT;
    RAISE NOTICE 'Kostentyp von der Rechnung an die Buchung uebernommen: % Buchung(en).', anzahl;
END $$;

-- Kontrolle nach dem Einspielen:
--   -- Buchungen mit Kostentyp
--   SELECT count(*) FROM datev_bookings
--    WHERE deleted_at IS NULL AND kostentyp IS NOT NULL AND kostentyp <> '';
--   -- Rechnungen, deren Kostentyp an keiner Buchung angekommen ist
--   -- (PDFs ohne Buchung - erwartet; alles andere ansehen)
--   SELECT i.id, i.file_name, i.kostentyp FROM invoices i
--    WHERE i.deleted_at IS NULL AND i.kostentyp IS NOT NULL AND i.kostentyp <> ''
--      AND NOT EXISTS (SELECT 1 FROM datev_bookings b
--                       WHERE b.deleted_at IS NULL AND b.kostentyp = i.kostentyp
--                         AND (i.linked_booking_id = b.id OR b.linked_invoice_id = i.id));
