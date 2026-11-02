#!/usr/bin/env python3
"""
Import "Bücher auf KOMMISSION" (Excel) -> Portal (shop_buecher_kommission)

Liest die Excel-Datei 1:1 ein (Blätter "2026" = bestand und "Archiv", Spalten A–S):
  - Eingabespalten (A–G, I, K, L, N–S) mit genau den Werten der Excel;
    Rechnungen wie "=3+2" bleiben als Rechnung erhalten (Wert + Formel)
  - Die ISBN (D) wird IMMER als Text übernommen – führende Nullen, Leerzeichen
    und mehrere Nummern in einer Zelle bleiben unverändert
  - Rechenspalten H (= F − G), J (= I × G), M (= L × G) werden wie in der Excel
    gerechnet. Fest eingetippte Werte bleiben fest (depot_fest / j_fest / m_fest).
  - Formeln, die auf eine andere Zeile oder ein anderes Blatt zeigen, lassen sich
    nicht als Zeilenregel abbilden: der von der Excel angezeigte Wert wird fest
    übernommen und die Zelle einzeln im Prüfbericht genannt.
  - Hintergrundfarben und Schriftfarben je Zelle
  - Notizen rechts neben der Tabelle (Spalten T–X) bleiben beim Eintrag erhalten
Danach wird jede Rechenzelle mit dem Wert aus der Excel verglichen (zweites Laden
mit data_only=True).

Fotos gibt es in dieser Excel nicht (keine Spalte Fotodokumentation) – es wird
also kein Ordner fotos/ angelegt. Fotos werden später am Handy über foto.html
nachgetragen.

Ausgabe (Ordner, Standard: data/shop-import/buecher-kommission):
  buecher_kommission_import.sql   -> auf dem Server mit psql einspielen
                                     (ersetzt alle Bücher-Kommission-Daten)
  Pruefbericht_Buecher_Kommission.md

Aufruf:
  python3 import_buecher_kommission.py "<Pfad zur Excel>" [Ausgabeordner]
"""
import sys, os, re, json, uuid, datetime, warnings
from collections import defaultdict

warnings.filterwarnings('ignore')
import openpyxl

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from import_shop_kommission import text, ist_formel, normalisiere, arithmetik, zahl, sql  # noqa: E402
from import_shop_besitz import Farben  # noqa: E402

NAMESPACE = uuid.UUID('6f1c2a52-6b5e-4c77-9d39-0a3c1f6b8a11')
BLAETTER = [
    # (Blattname in Excel, key, Kopfzeile)
    ('2026', 'bestand', 1),
    ('Archiv', 'archiv', 1),
]
SPALTEN_AS = 'ABCDEFGHIJKLMNOPQRS'
NOTIZ_SPALTEN = 'TUVWX'


# Ausgabe immer relativ zum Projekt, nicht zum aktuellen Ordner:
# die Anleitung ruft die Skripte aus database/import auf.
PROJEKT = os.path.dirname(os.path.dirname(os.path.dirname(os.path.abspath(__file__))))


def text_roh(v):
    """Wie text(), aber ohne strip() – für die ISBN (führende Nullen/Leerzeichen bleiben)"""
    if v is None:
        return None
    if isinstance(v, (datetime.datetime, datetime.date)):
        return v.strftime('%d.%m.%Y')
    if isinstance(v, float) and v.is_integer():
        v = int(v)
    s = str(v)
    return s if s.strip() else None


def berechne(z):
    """Rechenregeln der Excel: H = F − G, J = I × G, M = L × G"""
    o = lambda v: v or 0
    F, G, I, L = z['lief_stk'], z['verkauf_stk'], z['ep'], z['vp']
    H = z['depot_fest'] if z['depot_fest'] is not None else o(F) - o(G)
    J = z['j_fest'] if z['j_fest'] is not None else o(I) * o(G)
    M = z['m_fest'] if z['m_fest'] is not None else o(L) * o(G)
    return {'H': H, 'J': J, 'M': M}


EINGABE_TEXT = (('A', 'titel'), ('B', 'autor'), ('C', 'verlag'), ('E', 'lieferdatum'),
                ('N', 'fornitore'), ('O', 'kontakt'), ('P', 'ausstellung'),
                ('Q', 'datum_verkauf_rueckgabe'), ('R', 'datum_letzte_rechnung'), ('S', 'info'))
# Zahlenspalten der Eingabe; nur wo das Zielschema ein Formelfeld hat, wird die Rechnung mitgespeichert
EINGABE_ZAHLEN = (('F', 'lief_stk', True), ('G', 'verkauf_stk', True), ('I', 'ep', True),
                  ('K', 'prozent', False), ('L', 'vp', True))
RECHEN = {'H': 'depot_fest', 'J': 'j_fest', 'M': 'm_fest'}
STANDARD_REGEL = {'H': ('F-G',), 'J': ('I*G', 'G*I'), 'M': ('L*G', 'G*L')}
FREMDE_FORMEL = 'Formel nicht als Zeilenregel abbildbar (Wert fest übernommen)'


def lese_blatt(ws, wv, farben, blattname, key, kopf, bericht):
    """Liest ein Blatt. Rückgabe: (Zeilen-Dict excel_zeile -> eintrag, Excel-Summen je Rechenspalte)"""
    eintraege = {}
    summen_excel = defaultdict(float)
    for r in range(kopf + 1, ws.max_row + 1):
        zellen = {c: ws[f'{c}{r}'] for c in SPALTEN_AS + NOTIZ_SPALTEN}
        werte = {c: zellen[c].value for c in zellen}
        if all(werte[c] in (None, '') for c in SPALTEN_AS + NOTIZ_SPALTEN):
            continue
        # Summenzeile (Formel über einen Bereich, z.B. =SUM(F3:F26)) nicht übernehmen
        if any(ist_formel(werte[c]) and ':' in str(werte[c]) for c in 'FGHJM'):
            teile = ', '.join(f'{c}: {werte[c]}' for c in 'FGHJM' if werte[c])
            bericht['Nicht importierte Zeilen'].append(
                f'{blattname}, Zeile {r}: Summenzeile ({teile}) – nicht importiert, im Portal als Summe unter der Tabelle')
            continue
        # Markierungszeile: nur Spalte A gefüllt, keine Daten (z.B. "kontaktiert mit Abrechnung")
        if all(werte[c] in (None, '') for c in SPALTEN_AS[1:] + NOTIZ_SPALTEN):
            bericht['Nicht importierte Zeilen'].append(
                f'{blattname}, Zeile {r}: Markierungszeile „{text(werte["A"])}“ (nur Spalte A, keine Daten) – nicht importiert')
            continue

        herkunft = f'{blattname}!{r}'
        z = {
            'id': str(uuid.uuid5(NAMESPACE, f'buecher_kommission|{blattname}|{r}')),
            'blatt': key, 'position': r, 'excel_herkunft': herkunft,
            'isbn': text_roh(werte['D']),
            'depot_fest': None, 'j_fest': None, 'm_fest': None,
            'text_zellen': {}, 'notizen_rechts': {},
        }
        for col, feld in EINGABE_TEXT:
            z[feld] = text(werte[col])
        if isinstance(werte['D'], str) and werte['D'] != werte['D'].strip():
            sichtbar = werte['D'].replace('\n', '\\n')
            bericht['Hinweise'].append(f'{herkunft} D: ISBN „{sichtbar}“ mit Leerzeichen/Umbruch – unverändert als Text übernommen')

        # Eingabespalten mit Zahlen – Rechnungen wie "=3+2" bleiben als Formel erhalten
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

        # Rechenspalten -> Regel der Excel oder fester Wert
        for col, feld in RECHEN.items():
            v = werte[col]
            if v is None or v == '':
                continue
            if ist_formel(v):
                n = normalisiere(v, r)
                if n in STANDARD_REGEL[col]:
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
        for col in 'HJM':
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
                bericht['Abweichung Excel ↔ Portal'].append(f'{herkunft} {col}: Excel {wv[f"{col}{r}"].value}, Portal {ergebnis[col]}')
            if ew is not None:
                summen_excel[col] += ew

        # Fest eingetippte Werte melden (mit dem, was die Formel der Spalte ergäbe)
        de = lambda x: f'{x:,.2f}'.replace(',', 'X').replace('.', ',').replace('X', '.')
        o = lambda v: v or 0
        ueblich = {'H': o(z['lief_stk']) - o(z['verkauf_stk']), 'J': o(z['ep']) * o(z['verkauf_stk']),
                   'M': o(z['vp']) * o(z['verkauf_stk'])}
        for col, feld in RECHEN.items():
            if z[feld] is not None:
                u = ueblich[col]
                zusatz = f' (Formel ergäbe {de(u)})' if abs(u - z[feld]) > 0.005 else ''
                bericht['Fest eingetippt statt Formel'].append(f'{herkunft} {col}: {de(z[feld])}{zusatz}')

        # Farben je Zelle
        hintergrund, schrift = {}, {}
        for col in SPALTEN_AS:
            c = zellen[col]
            if c.fill is not None and c.fill.fill_type == 'solid':
                h = farben.hex(c.fill.fgColor)
                if h and h != '#FFFFFF':
                    hintergrund[col] = h
            if c.value not in (None, '') and c.font is not None and c.font.color is not None:
                s = farben.hex(c.font.color)
                if s and s != '#000000':
                    schrift[col] = s
        z['markierung'] = {k: v for k, v in (('hintergrund', hintergrund), ('schrift', schrift)) if v}

        for col in NOTIZ_SPALTEN:
            if werte[col] not in (None, ''):
                z['notizen_rechts'][col] = text(werte[col])
                bericht['Notiz rechts neben der Tabelle (beim Eintrag gespeichert)'].append(f'{herkunft} {col}: „{text(werte[col])}“')
        eintraege[r] = z
    return eintraege, summen_excel


SPALTEN = ['id', 'blatt', 'position', 'titel', 'autor', 'verlag', 'isbn', 'lieferdatum',
           'lief_stk', 'lief_stk_formel', 'verkauf_stk', 'verkauf_stk_formel', 'depot_fest',
           'ep', 'ep_formel', 'j_fest', 'prozent', 'vp', 'vp_formel', 'm_fest',
           'fornitore', 'kontakt', 'ausstellung', 'datum_verkauf_rueckgabe', 'datum_letzte_rechnung',
           'info', 'notizen_rechts', 'markierung', 'text_zellen', 'excel_herkunft']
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
        fh.write('-- Import "Bücher auf KOMMISSION" – erzeugt von database/import/import_buecher_kommission.py\n')
        fh.write(f'-- Quelle: {os.path.basename(excel)} · erstellt {datetime.datetime.now():%d.%m.%Y %H:%M}\n')
        fh.write('-- ACHTUNG: ersetzt alle bisherigen Einträge der Liste "Bücher auf Kommission" im Portal.\n-- Fotos, die im Portal nachgetragen wurden, werden gemerkt und wieder\n-- an ihre Zeile gehängt.\n\n')
        fh.write('BEGIN;\n')
        fh.write(sql_fotos_merken('buecher_kommission', 'shop_buecher_kommission', ['blatt', 'titel', 'autor', 'verlag'], 'titel'))
        fh.write("DELETE FROM shop_fotos WHERE liste = 'buecher_kommission';\n")
        fh.write('DELETE FROM shop_buecher_kommission;\n\n')
        for z in zeilen:
            werte = [sql(json.dumps(z[s], ensure_ascii=False)) + '::jsonb' if s in JSON_SPALTEN else sql(z.get(s))
                     for s in SPALTEN]
            fh.write(f'INSERT INTO shop_buecher_kommission ({", ".join(SPALTEN)}) VALUES ({", ".join(werte)});\n')
        fh.write('\n')
        fh.write(sql_fotos_zurueck('buecher_kommission', 'shop_buecher_kommission', ['blatt', 'titel', 'autor', 'verlag']))
        fh.write('\nCOMMIT;\n\n')
        fh.write('SELECT blatt, COUNT(*) AS eintraege FROM shop_buecher_kommission GROUP BY blatt ORDER BY blatt;\n')
        fh.write("SELECT COUNT(*) AS fotos FROM shop_fotos WHERE liste = 'buecher_kommission';\n")
        fh.write("SELECT COUNT(*) AS verwaiste_fotos FROM shop_fotos_verwaist WHERE liste = 'buecher_kommission';\n")


def schreibe_bericht(pfad, excel, statistik, bericht):
    fmt = lambda v: f'{v:,.2f}'.replace(',', 'X').replace('.', ',').replace('X', '.')
    with open(pfad, 'w', encoding='utf-8') as fh:
        fh.write('# Prüfbericht Import „Bücher auf KOMMISSION“\n\n')
        fh.write(f'Quelle: `{os.path.basename(excel)}` · erstellt {datetime.datetime.now():%d.%m.%Y %H:%M}\n\n')
        fh.write('Diese Liste hat keine Spalte Fotodokumentation – es werden keine Fotos übernommen.\n\n')
        fh.write('## Übersicht\n\n| Blatt | Einträge | Summe Depot Stk. (H) | Summe Totale EP (J) | Summe Totale VP (M) |\n')
        fh.write('|---|---:|---:|---:|---:|\n')
        for s in statistik.values():
            se = s['summen_excel']
            fh.write(f"| {s['name']} | {s['zeilen']} | {fmt(se.get('H', 0))} | {fmt(se.get('J', 0))} | {fmt(se.get('M', 0))} |\n")
        abw = bericht.get('Abweichung Excel ↔ Portal', [])
        fh.write('\n**Kontrolle:** Jede Rechenzelle (H, J, M) wurde nachgerechnet und mit dem Wert verglichen, '
                 'den die Excel anzeigt – '
                 + ('alle identisch.' if not abw else f'{len(abw)} Abweichungen, siehe unten.') + '\n\n')
        erklaerung = {
            'Fest eingetippt statt Formel': 'Diese Werte sind in der Excel von Hand eingetragen statt gerechnet. '
                                            'Sie bleiben im Portal genau so (dort markiert). Bitte prüfen, ob sie stimmen.',
            FREMDE_FORMEL: 'Diese Formeln passen nicht ins Schema der Spalte – sie zeigen auf eine andere Zeile, '
                           'ein anderes Blatt oder eine andere Spalte und lassen sich nicht als Regel der eigenen '
                           'Zeile abbilden. Übernommen wurde der Wert, den die Excel anzeigt – im Portal steht er '
                           'fest. Jede dieser Zellen gehört einmal durchgesehen.',
            'Formel mit Zellbezug (Wert übernommen)': 'Ein Eingabefeld enthält eine Formel mit Bezug auf andere Zellen – '
                                                      'der berechnete Wert wurde übernommen, die Formel bleibt als Text daneben stehen.',
            'Nicht importierte Zeilen': 'Diese Zeilen der Excel sind keine Daten (Markierungs- oder Summenzeilen) und '
                                        'stehen deshalb nicht in der Tabelle.',
            'Notiz rechts neben der Tabelle (beim Eintrag gespeichert)': 'Diese Notizen stehen in der Excel außerhalb der '
                                                                          'eigentlichen Spalten. Im Portal stehen sie klein unter „INFO“.',
        }
        for titel in ['Abweichung Excel ↔ Portal', 'Nicht importierte Zeilen', FREMDE_FORMEL,
                      'Fest eingetippt statt Formel', 'Formel mit Zellbezug (Wert übernommen)', 'Text in Zahlenspalte (als Text übernommen)',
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
    aus = sys.argv[2] if len(sys.argv) > 2 else os.path.join(PROJEKT, 'data', 'shop-import', 'buecher-kommission')
    os.makedirs(aus, exist_ok=True)

    print('Lese Formeln …', flush=True)
    wb_f = openpyxl.load_workbook(excel)
    print('Lese Werte …', flush=True)
    wb_v = openpyxl.load_workbook(excel, data_only=True)
    farben = Farben(wb_f)

    zeilen, statistik = [], {}
    bericht = defaultdict(list)
    for blattname, key, kopf in BLAETTER:
        if blattname not in wb_f.sheetnames:
            bericht['Hinweise'].append(f'Blatt "{blattname}" fehlt in der Excel – vorhanden: {wb_f.sheetnames}')
            continue
        ws = wb_f[blattname]
        for bereich in ws.merged_cells.ranges:
            bericht['Hinweise'].append(f'{blattname}: verbundene Zellen {bereich} – Inhalt steht im Portal bei der ersten Zeile')
        if ws._images:
            bericht['Hinweise'].append(f'{blattname}: {len(ws._images)} Bild(er) im Blatt – diese Liste hat keine Fotospalte, nicht übernommen')
        eintraege, summen = lese_blatt(ws, wb_v[blattname], farben, blattname, key, kopf, bericht)
        zeilen.extend(eintraege.values())
        statistik[key] = {'name': blattname, 'zeilen': len(eintraege), 'summen_excel': dict(summen)}

    pfad_sql = os.path.join(aus, 'buecher_kommission_import.sql')
    pfad_b = os.path.join(aus, 'Pruefbericht_Buecher_Kommission.md')
    schreibe_sql(pfad_sql, excel, zeilen)
    schreibe_bericht(pfad_b, excel, statistik, bericht)
    print(json.dumps({'zeilen': len(zeilen), 'statistik': statistik,
                      'bericht': {k: len(v) for k, v in bericht.items()}}, ensure_ascii=False, indent=1))
    print('SQL:', pfad_sql)
    print('Prüfbericht:', pfad_b)


if __name__ == '__main__':
    main()
