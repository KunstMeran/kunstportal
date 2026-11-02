#!/usr/bin/env python3
"""
Import "Bücher im BESITZ" (Excel) -> Portal (shop_buecher_besitz)

Liest die Excel-Datei 1:1 ein (ein Blatt "2026", Spalten A–R):
  - Eingabespalten (A–H, J–N, Q, R) mit genau den Werten der Excel;
    Rechnungen wie "=152-8+38" bleiben als Rechnung erhalten (Wert + Formel)
  - Die ISBN (E) wird IMMER als Text übernommen – führende Nullen, Leerzeichen
    und Umbrüche bleiben unverändert
  - Gruppenzeilen (nur Spalte A gefüllt, z.B. "Eigenproduktionen Kunsthaus") kommen
    als eigene Zeile in das Feld gruppe; gruppe_zu wird für alle folgenden Zeilen
    nach unten aufgefüllt
  - Rechenspalten werden wie in der Excel gerechnet:
        I = G − H − J   bzw. G − H          (i_basis 'GHJ' / 'GH')
        O = M × G       bzw. M × H          (o_basis 'G' / 'H')
        P = H × N       bzw. H × Q          (p_basis 'N' / 'Q')
    Fest eingetippte Werte bleiben fest (depot_fest / o_fest / p_fest).
  - Formeln, die auf eine andere Zeile, ein anderes Blatt oder eine andere Spalte
    zeigen, lassen sich nicht als Zeilenregel abbilden: der von der Excel angezeigte
    Wert wird fest übernommen und die Zelle einzeln im Prüfbericht genannt.
  - #REF!-Fehlerwerte in Textspalten werden als leer übernommen und gemeldet
  - Der Legendenblock am Tabellenende ("Abwertung Bücher Inventar", …) sind keine
    Daten – er wird nicht importiert, sondern im Prüfbericht genannt
  - Hintergrundfarben und Schriftfarben je Zelle
  - Notizen rechts neben der Tabelle (Spalten S–W) bleiben beim Eintrag erhalten
Danach wird jede Rechenzelle mit dem Wert aus der Excel verglichen (zweites Laden
mit data_only=True).

Fotos gibt es in dieser Excel nicht (keine Spalte Fotodokumentation) – es wird
also kein Ordner fotos/ angelegt. Fotos werden später am Handy über foto.html
nachgetragen.

Ausgabe (Ordner, Standard: data/shop-import/buecher-besitz):
  buecher_besitz_import.sql   -> auf dem Server mit psql einspielen
                                 (ersetzt alle Bücher-Besitz-Daten)
  Pruefbericht_Buecher_Besitz.md

Aufruf:
  python3 import_buecher_besitz.py "<Pfad zur Excel>" [Ausgabeordner]
"""
import sys, os, re, json, uuid, datetime, warnings
from collections import defaultdict

warnings.filterwarnings('ignore')
import openpyxl

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from import_shop_kommission import text, ist_formel, normalisiere, arithmetik, zahl, sql  # noqa: E402
from import_shop_besitz import Farben  # noqa: E402
from import_buecher_kommission import text_roh, FREMDE_FORMEL  # noqa: E402

NAMESPACE = uuid.UUID('6f1c2a52-6b5e-4c77-9d39-0a3c1f6b8a11')
BLATT = '2026'
KOPF = 1
SPALTEN_AR = 'ABCDEFGHIJKLMNOPQR'
NOTIZ_SPALTEN = 'STUVW'
# Ab dieser Zeile steht keine Tabelle mehr, sondern die Legende zur Abwertung der Bücher
LEGENDE_MUSTER = re.compile(r'^Abwertung\b', re.I)


# Ausgabe immer relativ zum Projekt, nicht zum aktuellen Ordner:
# die Anleitung ruft die Skripte aus database/import auf.
PROJEKT = os.path.dirname(os.path.dirname(os.path.dirname(os.path.abspath(__file__))))


def berechne(z):
    """Rechenregeln der Excel: I = G − H − J (oder G − H), O = M × G (oder M × H), P = H × N (oder H × Q)"""
    o = lambda v: v or 0
    G, H, J, M, N, Q = (z['lief_stk'], z['verkauf_stk'], z['ausgeschieden'],
                        z['ep'], z['vp'], z['reduzierter_preis'])
    I = z['depot_fest'] if z['depot_fest'] is not None else (
        o(G) - o(H) - o(J) if z['i_basis'] == 'GHJ' else o(G) - o(H))
    O = z['o_fest'] if z['o_fest'] is not None else o(M) * (o(G) if z['o_basis'] == 'G' else o(H))
    P = z['p_fest'] if z['p_fest'] is not None else o(H) * (o(N) if z['p_basis'] == 'N' else o(Q))
    return {'I': I, 'O': O, 'P': P}


EINGABE_TEXT = (('A', 'titel'), ('B', 'autor'), ('C', 'verlag'), ('D', 'jahr'),
                ('F', 'lieferdatum'), ('R', 'info'))
# Zahlenspalten der Eingabe; nur wo das Zielschema ein Formelfeld hat, wird die Rechnung mitgespeichert
EINGABE_ZAHLEN = (('G', 'lief_stk', True), ('H', 'verkauf_stk', True), ('J', 'ausgeschieden', True),
                  ('K', 'auf_kommission', False), ('L', 'archiv_shop', False),
                  ('M', 'ep', True), ('N', 'vp', True), ('Q', 'reduzierter_preis', False))
RECHEN = {'I': 'depot_fest', 'O': 'o_fest', 'P': 'p_fest'}
# normalisierte Formel -> Wert für i_basis / o_basis / p_basis
BASIS_REGEL = {
    'I': ({'G-H-J': 'GHJ', 'G-H': 'GH'}, 'i_basis'),
    'O': ({'M*G': 'G', 'G*M': 'G', 'M*H': 'H', 'H*M': 'H'}, 'o_basis'),
    'P': ({'H*N': 'N', 'N*H': 'N', 'H*Q': 'Q', 'Q*H': 'Q'}, 'p_basis'),
}


def markierung(zellen, farben):
    """Hintergrund- und Schriftfarben je Zelle, wie sie in der Excel stehen"""
    hintergrund, schrift = {}, {}
    for col in SPALTEN_AR:
        c = zellen[col]
        if c.fill is not None and c.fill.fill_type == 'solid':
            h = farben.hex(c.fill.fgColor)
            if h and h != '#FFFFFF':
                hintergrund[col] = h
        if c.value not in (None, '') and c.font is not None and c.font.color is not None:
            s = farben.hex(c.font.color)
            if s and s != '#000000':
                schrift[col] = s
    return {k: v for k, v in (('hintergrund', hintergrund), ('schrift', schrift)) if v}


def lese_blatt(ws, wv, farben, bericht):
    """Liest das Blatt. Rückgabe: Zeilen-Dict excel_zeile -> eintrag"""
    eintraege = {}
    gruppe = None
    position = 0
    legende = False
    for r in range(KOPF + 1, ws.max_row + 1):
        zellen = {c: ws[f'{c}{r}'] for c in SPALTEN_AR + NOTIZ_SPALTEN}
        werte = {c: zellen[c].value for c in zellen}
        if all(werte[c] in (None, '') for c in SPALTEN_AR + NOTIZ_SPALTEN):
            continue
        inhalt = ' | '.join(f'{c}: „{text(werte[c])}“' for c in SPALTEN_AR if werte[c] not in (None, ''))
        # Legendenblock am Tabellenende: ab "Abwertung Bücher Inventar" kommen keine Daten mehr
        if legende or (text(werte['A']) and LEGENDE_MUSTER.match(text(werte['A']))):
            legende = True
            bericht['Nicht importierte Zeilen'].append(
                f'Zeile {r}: {inhalt} – nicht importiert, Legende am Tabellenende')
            continue
        # Summenzeile (Formel über einen Bereich, z.B. =SUM(G3:G96)) nicht übernehmen
        if any(ist_formel(werte[c]) and ':' in str(werte[c]) for c in 'GHIJKLOP'):
            bericht['Nicht importierte Zeilen'].append(
                f'Zeile {r}: Summenzeile ({inhalt}) – nicht importiert, im Portal als Summe unter der Tabelle')
            continue

        position += 1
        herkunft = f'{BLATT}!{r}'
        z = {
            'id': str(uuid.uuid5(NAMESPACE, f'buecher_besitz|{BLATT}|{r}')),
            'position': position, 'excel_herkunft': herkunft,
            'gruppe': None, 'gruppe_zu': None,
            'isbn': text_roh(werte['E']),
            'i_basis': 'GHJ', 'o_basis': 'G', 'p_basis': 'N',
            'depot_fest': None, 'o_fest': None, 'p_fest': None,
            'text_zellen': {}, 'notizen_rechts': {},
        }

        # Gruppenzeile: nur Spalte A gefüllt -> Überschrift, gilt für alle folgenden Zeilen
        if all(werte[c] in (None, '') for c in SPALTEN_AR[1:] + NOTIZ_SPALTEN):
            gruppe = text(werte['A'])
            z['gruppe'], z['gruppe_zu'] = gruppe, gruppe
            for col, feld in EINGABE_TEXT:
                z[feld] = None
            for col, feld, hat_formelfeld in EINGABE_ZAHLEN:
                z[feld] = None
                if hat_formelfeld:
                    z[feld + '_formel'] = None
            z['markierung'] = markierung(zellen, farben)
            bericht['Gruppenzeilen'].append(f'{herkunft}: „{gruppe}“ – Überschrift, gilt für die folgenden Zeilen')
            eintraege[r] = z
            continue
        z['gruppe_zu'] = gruppe

        for col, feld in EINGABE_TEXT:
            v = werte[col]
            if isinstance(v, str) and '#REF!' in v:
                bericht['#REF!-Fehlerwert in der Excel (als leer übernommen)'].append(f'{herkunft} {col}: {v}')
                v = None
            z[feld] = text(v)
        if isinstance(werte['E'], str) and werte['E'] != werte['E'].strip():
            sichtbar = werte['E'].replace('\n', '\\n').replace('\xa0', '[NBSP]')
            bericht['Hinweise'].append(f'{herkunft} E: ISBN „{sichtbar}“ mit Leerzeichen/Umbruch – unverändert als Text übernommen')

        # Eingabespalten mit Zahlen – Rechnungen wie "=152-8+38" bleiben als Formel erhalten
        for col, feld, hat_formelfeld in EINGABE_ZAHLEN:
            v = werte[col]
            if hat_formelfeld:
                z[feld + '_formel'] = None
            if ist_formel(v):
                a = arithmetik(v)
                if a is not None and hat_formelfeld:
                    z[feld], z[feld + '_formel'] = a, v
                elif a is not None:
                    z[feld] = a
                    bericht['Hinweise'].append(f'{herkunft} {col}: Rechnung {v} – im Zielschema gibt es kein Formelfeld, nur der Wert {a} wird übernommen')
                else:
                    z[feld] = zahl(wv[f'{col}{r}'].value)
                    if hat_formelfeld:
                        z[feld + '_formel'] = v
                    bericht['Formel mit Zellbezug (Wert übernommen)'].append(f'{herkunft} {col}: {v} → {z[feld]}')
            else:
                z[feld] = zahl(v)
                if v not in (None, '') and z[feld] is None:
                    z['text_zellen'][col] = text(v)
                    bericht['Text in Zahlenspalte (als Text übernommen)'].append(f'{herkunft} {col}: "{v}"')

        # Rechenspalten -> Regel der Excel (i_basis/o_basis/p_basis) oder fester Wert
        for col, feld in RECHEN.items():
            v = werte[col]
            if v is None or v == '':
                continue
            if ist_formel(v):
                n = normalisiere(v, r)
                regeln, basisfeld = BASIS_REGEL[col]
                if n in regeln:
                    z[basisfeld] = regeln[n]
                    continue
                z[feld] = zahl(wv[f'{col}{r}'].value)
                woher = ' (Bezug auf eine andere Zeile bzw. ein anderes Blatt)' if re.search(r'[A-Z]{1,2}\d', n) or '!' in n else ''
                bericht[FREMDE_FORMEL].append(f'{herkunft} {col}: {v}{woher} → fester Wert {z[feld]}')
            else:
                z[feld] = zahl(v)
                if z[feld] is None:
                    z['text_zellen'][col] = text(v)
                    bericht['Text in Zahlenspalte (als Text übernommen)'].append(f'{herkunft} {col}: "{v}"')

        # Kontrolle: Portal-Rechnung == Excel-Wert
        ergebnis = berechne(z)
        for col in 'IOP':
            if col in z['text_zellen']:
                continue  # Text wird 1:1 angezeigt
            if werte[col] in (None, ''):
                z['text_zellen'][col] = ''
                bericht['Hinweise'].append(f'{herkunft} {col}: in der Excel leer (keine Formel) – bleibt im Portal leer')
                continue
            roh = wv[f'{col}{r}'].value
            if isinstance(roh, str) and roh.startswith('#'):
                # Die Excel selbst zeigt einen Fehlerwert (z.B. #VALUE!, weil eine Eingabespalte Text enthält)
                z['text_zellen'][col] = ''
                bericht['Hinweise'].append(f'{herkunft} {col}: Excel zeigt {roh} (eine Eingabespalte der Rechnung enthält Text) – bleibt im Portal leer')
                continue
            ew = zahl(roh)
            if ew is None or abs(ew - ergebnis[col]) > 0.005:
                bericht['Abweichung Excel ↔ Portal'].append(f'{herkunft} {col}: Excel {roh}, Portal {ergebnis[col]}')

        # Fest eingetippte Werte melden (mit dem, was die Formel der Spalte ergäbe)
        de = lambda x: f'{x:,.2f}'.replace(',', 'X').replace('.', ',').replace('X', '.')
        o = lambda v: v or 0
        ueblich = {'I': o(z['lief_stk']) - o(z['verkauf_stk']) - o(z['ausgeschieden']),
                   'O': o(z['ep']) * o(z['lief_stk']),
                   'P': o(z['verkauf_stk']) * o(z['vp'])}
        for col, feld in RECHEN.items():
            if z[feld] is not None:
                u = ueblich[col]
                zusatz = f' (Standardformel ergäbe {de(u)})' if abs(u - z[feld]) > 0.005 else ''
                bericht['Fest eingetippt statt Formel'].append(f'{herkunft} {col}: {de(z[feld])}{zusatz}')

        z['markierung'] = markierung(zellen, farben)

        for col in NOTIZ_SPALTEN:
            if werte[col] not in (None, ''):
                z['notizen_rechts'][col] = text(werte[col])
                bericht['Notiz rechts neben der Tabelle (beim Eintrag gespeichert)'].append(f'{herkunft} {col}: „{text(werte[col])}“')
        eintraege[r] = z
    return eintraege


SPALTEN = ['id', 'position', 'gruppe', 'gruppe_zu', 'titel', 'autor', 'verlag', 'jahr', 'isbn', 'lieferdatum',
           'lief_stk', 'lief_stk_formel', 'verkauf_stk', 'verkauf_stk_formel', 'depot_fest', 'i_basis',
           'ausgeschieden', 'ausgeschieden_formel', 'auf_kommission', 'archiv_shop',
           'ep', 'ep_formel', 'vp', 'vp_formel', 'o_basis', 'o_fest', 'p_basis', 'p_fest',
           'reduzierter_preis', 'info', 'notizen_rechts', 'markierung', 'text_zellen', 'excel_herkunft']
JSON_SPALTEN = ('notizen_rechts', 'markierung', 'text_zellen')


# ---------------------------------------------------------------------------
# Fotos, die im Portal dazugekommen sind, ueberleben das Neu-Einspielen
# ---------------------------------------------------------------------------
# Die SQL ersetzt die ganze Liste. Fotos aus der Excel kommen dabei neu
# mit - Fotos, die jemand im Portal oder am Handy nachgetragen hat,
# waeren sonst weg. Die werden deshalb vorher gemerkt und danach wieder
# an ihre Zeile gehaengt.
#
# Woran man sie erkennt: der Import benennt seine Dateien
# "kom_<id8>_<laufende Nummer>.jpg", die API haengt beim Hochladen
# stattdessen einen Zeitstempel an (13 Stellen). Alles mit einer langen
# Zahl am Ende stammt also aus dem Portal.
PORTAL_FOTO = r"_[0-9]{12,}\.[A-Za-z]+$"


def sql_fotos_merken(liste, tabelle, schluessel, herkunft):
    """SQL-Block: Portal-Fotos samt Erkennungsmerkmalen ihrer Zeile sichern."""
    felder = ',\n           '.join(
        f"lower(btrim(coalesce(e.{sp}::text, ''))) AS s{i}" for i, sp in enumerate(schluessel))
    return (
        f"-- Fotos, die im Portal dazugekommen sind, mit ihrer Zeile merken\n"
        f"CREATE TEMP TABLE portal_fotos AS\n"
        f"SELECT f.id, f.pfad, f.dateiname, f.sortierung, f.created_at, f.created_by,\n"
        f"       {felder},\n"
        f"       coalesce(nullif(e.{herkunft}, ''), 'ohne Namen') AS herkunft\n"
        f"  FROM shop_fotos f\n"
        f"  JOIN {tabelle} e ON e.id = f.eintrag_id\n"
        f" WHERE f.liste = '{liste}' AND f.dateiname ~ '{PORTAL_FOTO}';\n\n")


def sql_fotos_zurueck(liste, tabelle, schluessel):
    """SQL-Block: gemerkte Fotos wieder anhaengen, Rest ins Auffangbecken."""
    bedingung = '\n           AND '.join(
        f"lower(btrim(coalesce(e.{sp}::text, ''))) = p.s{i}" for i, sp in enumerate(schluessel))
    return (
        f"-- Portal-Fotos wieder anhaengen: dieselbe Zeile wird ueber ihre\n"
        f"-- Bezeichnung wiedergefunden, weil die Zeilennummer der Excel sich\n"
        f"-- zwischen zwei Staenden verschiebt.\n"
        f"INSERT INTO shop_fotos (id, liste, eintrag_id, pfad, dateiname, sortierung, created_at, created_by)\n"
        f"SELECT p.id, '{liste}', z.id, p.pfad, p.dateiname, 1000 + p.sortierung, p.created_at, p.created_by\n"
        f"  FROM portal_fotos p\n"
        f"  JOIN LATERAL (SELECT e.id FROM {tabelle} e\n"
        f"                 WHERE {bedingung}\n"
        f"                 ORDER BY e.position LIMIT 1) z ON true;\n\n"
        f"-- Was sich nicht zuordnen liess, geht nicht verloren: die Datei\n"
        f"-- bleibt im Storage, der Eintrag wandert ins Auffangbecken.\n"
        f"INSERT INTO shop_fotos_verwaist (id, liste, pfad, dateiname, herkunft, created_at, created_by)\n"
        f"SELECT p.id, '{liste}', p.pfad, p.dateiname, p.herkunft, p.created_at, p.created_by\n"
        f"  FROM portal_fotos p\n"
        f" WHERE NOT EXISTS (SELECT 1 FROM shop_fotos f WHERE f.id = p.id);\n\n")

def schreibe_sql(pfad, excel, zeilen):
    with open(pfad, 'w', encoding='utf-8') as fh:
        fh.write('-- Import "Bücher im BESITZ" – erzeugt von database/import/import_buecher_besitz.py\n')
        fh.write(f'-- Quelle: {os.path.basename(excel)} · erstellt {datetime.datetime.now():%d.%m.%Y %H:%M}\n')
        fh.write('-- ACHTUNG: ersetzt alle bisherigen Einträge der Liste "Bücher im Besitz" im Portal.\n-- Fotos, die im Portal nachgetragen wurden, werden gemerkt und wieder\n-- an ihre Zeile gehängt.\n\n')
        fh.write('BEGIN;\n')
        fh.write(sql_fotos_merken('buecher_besitz', 'shop_buecher_besitz', ['titel', 'autor', 'verlag', 'jahr'], 'titel'))
        fh.write("DELETE FROM shop_fotos WHERE liste = 'buecher_besitz';\n")
        fh.write('DELETE FROM shop_buecher_besitz;\n\n')
        for z in zeilen:
            werte = [sql(json.dumps(z[s], ensure_ascii=False)) + '::jsonb' if s in JSON_SPALTEN else sql(z.get(s))
                     for s in SPALTEN]
            fh.write(f'INSERT INTO shop_buecher_besitz ({", ".join(SPALTEN)}) VALUES ({", ".join(werte)});\n')
        fh.write('\n')
        fh.write(sql_fotos_zurueck('buecher_besitz', 'shop_buecher_besitz', ['titel', 'autor', 'verlag', 'jahr']))
        fh.write('\nCOMMIT;\n\n')
        fh.write('SELECT COUNT(*) AS eintraege FROM shop_buecher_besitz;\n')
        fh.write('SELECT gruppe_zu, COUNT(*) AS eintraege FROM shop_buecher_besitz GROUP BY gruppe_zu ORDER BY gruppe_zu;\n')
        fh.write("SELECT COUNT(*) AS fotos FROM shop_fotos WHERE liste = 'buecher_besitz';\n")
        fh.write("SELECT COUNT(*) AS verwaiste_fotos FROM shop_fotos_verwaist WHERE liste = 'buecher_besitz';\n")


def schreibe_bericht(pfad, excel, zeilen, summen, bericht):
    fmt = lambda v: f'{v:,.2f}'.replace(',', 'X').replace('.', ',').replace('X', '.')
    gruppen = defaultdict(int)
    for z in zeilen:
        if z['gruppe'] is None:
            gruppen[z['gruppe_zu'] or '(ohne Gruppe)'] += 1
    with open(pfad, 'w', encoding='utf-8') as fh:
        fh.write('# Prüfbericht Import „Bücher im BESITZ“\n\n')
        fh.write(f'Quelle: `{os.path.basename(excel)}` (Blatt „{BLATT}“) · erstellt {datetime.datetime.now():%d.%m.%Y %H:%M}\n\n')
        fh.write('Diese Liste hat keine Spalte Fotodokumentation – es werden keine Fotos übernommen.\n\n')
        fh.write('## Übersicht\n\n| Zeilen | davon Gruppenzeilen | Depot Stk. (I) | Totale EP (O) | Totale VP (P) |\n')
        fh.write('|---:|---:|---:|---:|---:|\n')
        gz = sum(1 for z in zeilen if z['gruppe'] is not None)
        fh.write(f"| {len(zeilen)} | {gz} | {fmt(summen['I'])} | {fmt(summen['O'])} | {fmt(summen['P'])} |\n")
        fh.write('\n### Einträge je Gruppe (ohne die Gruppenzeilen selbst)\n\n| Gruppe | Einträge |\n|---|---:|\n')
        for name, anzahl in gruppen.items():
            fh.write(f'| {name} | {anzahl} |\n')
        abw = bericht.get('Abweichung Excel ↔ Portal', [])
        fh.write('\n**Kontrolle:** Jede Rechenzelle (I, O, P) wurde nachgerechnet und mit dem Wert verglichen, '
                 'den die Excel anzeigt – '
                 + ('alle identisch.' if not abw else f'{len(abw)} Abweichungen, siehe unten.') + '\n\n')
        erklaerung = {
            'Fest eingetippt statt Formel': 'Diese Werte sind in der Excel von Hand eingetragen statt gerechnet. '
                                            'Sie bleiben im Portal genau so (dort markiert). Bitte prüfen, ob sie stimmen.',
            FREMDE_FORMEL: 'Diese Formeln passen nicht ins Schema der Spalte – sie zeigen auf eine andere Zeile, '
                           'ein anderes Blatt oder eine andere Spalte und lassen sich nicht als Regel der eigenen '
                           'Zeile abbilden. Übernommen wurde der Wert, den die Excel anzeigt – im Portal steht er '
                           'fest. Jede dieser Zellen gehört einmal durchgesehen.',
            'Nicht importierte Zeilen': 'Diese Zeilen der Excel sind keine Daten und stehen deshalb nicht in der Tabelle.',
            'Gruppenzeilen': 'Diese Zeilen sind Überschriften (nur Spalte A gefüllt). Sie stehen als eigene Zeile '
                             'im Feld gruppe; bei allen folgenden Einträgen steht die Gruppe in gruppe_zu.',
            '#REF!-Fehlerwert in der Excel (als leer übernommen)': 'In der Excel steht hier ein kaputter Verweis. '
                                                                   'Das Feld bleibt im Portal leer und gehört von Hand nachgetragen.',
            'Formel mit Zellbezug (Wert übernommen)': 'Ein Eingabefeld enthält eine Formel mit Bezug auf andere Zellen – '
                                                      'der berechnete Wert wurde übernommen, die Formel bleibt als Text daneben stehen.',
            'Notiz rechts neben der Tabelle (beim Eintrag gespeichert)': 'Diese Notizen stehen in der Excel außerhalb der '
                                                                          'eigentlichen Spalten (S–W). Im Portal stehen sie klein unter „INFO“.',
        }
        for titel in ['Abweichung Excel ↔ Portal', 'Nicht importierte Zeilen', 'Gruppenzeilen', FREMDE_FORMEL,
                      'Fest eingetippt statt Formel', '#REF!-Fehlerwert in der Excel (als leer übernommen)',
                      'Formel mit Zellbezug (Wert übernommen)', 'Text in Zahlenspalte (als Text übernommen)',
                      'Notiz rechts neben der Tabelle (beim Eintrag gespeichert)', 'Hinweise']:
            eintraege = bericht.get(titel, [])
            if not eintraege:
                continue
            fh.write(f'## {titel} ({len(eintraege)})\n\n')
            if titel in erklaerung:
                fh.write(erklaerung[titel] + '\n\n')
            for e in eintraege:
                fh.write(f'- {e}\n')
            fh.write('\n')


def main():
    if len(sys.argv) < 2:
        print(__doc__)
        sys.exit(1)
    excel = sys.argv[1]
    aus = sys.argv[2] if len(sys.argv) > 2 else os.path.join(PROJEKT, 'data', 'shop-import', 'buecher-besitz')
    os.makedirs(aus, exist_ok=True)

    print('Lese Formeln …', flush=True)
    wb_f = openpyxl.load_workbook(excel)
    print('Lese Werte …', flush=True)
    wb_v = openpyxl.load_workbook(excel, data_only=True)
    if BLATT not in wb_f.sheetnames:
        print(f'Blatt "{BLATT}" fehlt – vorhanden: {wb_f.sheetnames}')
        sys.exit(1)
    ws = wb_f[BLATT]
    bericht = defaultdict(list)
    for bereich in ws.merged_cells.ranges:
        bericht['Hinweise'].append(f'Verbundene Zellen {bereich}: Inhalt steht im Portal bei der ersten Zeile')
    if ws._images:
        bericht['Hinweise'].append(f'{len(ws._images)} Bild(er) im Blatt – diese Liste hat keine Fotospalte, nicht übernommen')

    eintraege = lese_blatt(ws, wb_v[BLATT], Farben(wb_f), bericht)
    zeilen = list(eintraege.values())
    summen = defaultdict(float)
    for z in zeilen:
        if z['gruppe'] is not None:
            continue
        for col, v in berechne(z).items():
            summen[col] += v or 0

    pfad_sql = os.path.join(aus, 'buecher_besitz_import.sql')
    pfad_b = os.path.join(aus, 'Pruefbericht_Buecher_Besitz.md')
    schreibe_sql(pfad_sql, excel, zeilen)
    schreibe_bericht(pfad_b, excel, zeilen, summen, bericht)
    print(json.dumps({'zeilen': len(zeilen), 'summen': summen,
                      'bericht': {k: len(v) for k, v in bericht.items()}}, ensure_ascii=False, indent=1))
    print('SQL:', pfad_sql)
    print('Prüfbericht:', pfad_b)


if __name__ == '__main__':
    main()
