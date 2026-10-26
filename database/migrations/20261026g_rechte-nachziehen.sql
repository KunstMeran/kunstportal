-- =====================================================================
-- Rechte nachziehen und dauerhaft sicherstellen
-- =====================================================================
--
-- Festgestellt am 26.10.2026 auf dem Server:
--
--   - Alle Tabellen gehoeren postgres.
--   - Der Anwendungsbenutzer heisst kunstmeran_app und hat seine Rechte
--     PRO TABELLE per GRANT.
--   - pg_default_acl ist leer: es gibt keine Default-Privilegien.
--
-- Daraus folgt: jede Tabelle, die nach dem damaligen
--
--     GRANT ALL ON ALL TABLES IN SCHEMA public TO kunstmeran_app;
--
-- angelegt wurde, ist fuer die Anwendung unsichtbar. Der Fehler zeigt
-- sich nicht beim Einspielen, sondern erst wenn jemand die Funktion
-- benutzt:
--
--     permission denied for table <name>
--
-- Diese Migration tut zwei Dinge:
--
--   1. Sie zieht die Rechte auf allen vorhandenen Tabellen und Sequenzen
--      nach und meldet, welche gefehlt haben. Das ist die Diagnose: die
--      Liste zeigt, welche Funktionen bisher nicht benutzbar waren.
--
--   2. Sie setzt Default-Privilegien. Ab dann bekommt jede neue Tabelle
--      die Rechte automatisch - fuer alles, was postgres oder
--      kunstmeran_app anlegt. Default-Privilegien haengen am erzeugenden
--      Benutzer, nicht an der Datenbank, deshalb beide.
--
-- Trotzdem gehoert in jede neue Migration, die eine Tabelle anlegt, ein
-- ausdruecklicher GRANT. Default-Privilegien greifen nicht, wenn eine
-- Tabelle einmal von einem dritten Benutzer angelegt wird.
--
-- Muss als postgres laufen (ALTER DEFAULT PRIVILEGES FOR ROLE postgres).
-- Siehe scripts/server/README-migrationen.md.
--
-- Der Rollenname laesst sich ueberschreiben:
--     SELECT set_config('app.db_role', 'andere_rolle', false);
-- =====================================================================

BEGIN;

DO $$
DECLARE
    rolle    text := coalesce(nullif(current_setting('app.db_role', true), ''), 'kunstmeran_app');
    obj      record;
    gefehlt  text[] := ARRAY[]::text[];
BEGIN
    IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = rolle) THEN
        RAISE WARNING 'Rolle % existiert nicht - diese Migration tut nichts. Richtigen Namen ueber app.db_role setzen.', rolle;
        RETURN;
    END IF;

    -- ---- 1. Tabellen -------------------------------------------------
    FOR obj IN
        SELECT c.relname
          FROM pg_class c
          JOIN pg_namespace n ON n.oid = c.relnamespace
         WHERE n.nspname = 'public'
           AND c.relkind IN ('r', 'p')          -- Tabellen, auch partitionierte
         ORDER BY c.relname
    LOOP
        -- Vor dem GRANT festhalten, ob es gefehlt hat - danach waere es
        -- nicht mehr erkennbar, und genau diese Liste ist die Diagnose.
        IF NOT has_table_privilege(rolle, format('public.%I', obj.relname), 'SELECT') THEN
            gefehlt := gefehlt || obj.relname;
        END IF;

        EXECUTE format('GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE public.%I TO %I',
                       obj.relname, rolle);
    END LOOP;

    -- ---- 2. Sequenzen ------------------------------------------------
    -- Ohne USAGE auf der Sequenz schlaegt ein INSERT in eine Tabelle mit
    -- serial-Spalte fehl, obwohl die Tabellenrechte stimmen.
    FOR obj IN
        SELECT c.relname
          FROM pg_class c
          JOIN pg_namespace n ON n.oid = c.relnamespace
         WHERE n.nspname = 'public' AND c.relkind = 'S'
         ORDER BY c.relname
    LOOP
        EXECUTE format('GRANT USAGE, SELECT ON SEQUENCE public.%I TO %I',
                       obj.relname, rolle);
    END LOOP;

    -- ---- 3. Schema ---------------------------------------------------
    EXECUTE format('GRANT USAGE ON SCHEMA public TO %I', rolle);

    -- ---- Bericht -----------------------------------------------------
    IF array_length(gefehlt, 1) > 0 THEN
        RAISE WARNING 'Diese Tabellen waren fuer % nicht lesbar und sind es jetzt: %',
            rolle, array_to_string(gefehlt, ', ');
        RAISE WARNING 'Funktionen, die darauf zugreifen, haben bisher mit "permission denied" abgebrochen.';
    ELSE
        RAISE NOTICE 'Alle Tabellen waren bereits fuer % freigegeben.', rolle;
    END IF;
END $$;

-- ---------------------------------------------------------------------
-- Default-Privilegien
-- ---------------------------------------------------------------------
-- Ab hier bekommt jede neue Tabelle die Rechte automatisch. Die
-- Anweisungen sind wiederholbar: ein zweiter Lauf ueberschreibt
-- denselben Eintrag in pg_default_acl.
DO $$
DECLARE
    rolle   text := coalesce(nullif(current_setting('app.db_role', true), ''), 'kunstmeran_app');
    erzeuger text;
BEGIN
    IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = rolle) THEN
        RETURN;
    END IF;

    -- Fuer beide Benutzer, die hier Tabellen anlegen: postgres (per
    -- Migration) und die Anwendungsrolle selbst.
    FOREACH erzeuger IN ARRAY ARRAY['postgres', rolle]
    LOOP
        IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = erzeuger) THEN
            CONTINUE;
        END IF;
        EXECUTE format(
            'ALTER DEFAULT PRIVILEGES FOR ROLE %I IN SCHEMA public
             GRANT SELECT, INSERT, UPDATE, DELETE ON TABLES TO %I', erzeuger, rolle);
        EXECUTE format(
            'ALTER DEFAULT PRIVILEGES FOR ROLE %I IN SCHEMA public
             GRANT USAGE, SELECT ON SEQUENCES TO %I', erzeuger, rolle);
        RAISE NOTICE 'Default-Privilegien gesetzt: was % anlegt, ist fuer % nutzbar.', erzeuger, rolle;
    END LOOP;
END $$;

COMMIT;

-- =====================================================================
-- Kontrolle nach dem Einspielen
-- =====================================================================
--
-- Default-Privilegien vorhanden?
--   SELECT defaclrole::regrole, defaclobjtype, defaclacl FROM pg_default_acl;
--
-- Eine einzelne Tabelle pruefen:
--   SELECT has_table_privilege('kunstmeran_app', 'public.imports', 'SELECT');
--
-- Alle Tabellen auf einmal:
--   SELECT c.relname, has_table_privilege('kunstmeran_app', c.oid, 'SELECT') AS lesbar
--     FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace
--    WHERE n.nspname='public' AND c.relkind='r' ORDER BY 2, 1;
-- =====================================================================
