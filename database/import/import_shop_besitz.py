#!/usr/bin/env python3
"""
Import "Kunsthandwerk und Objekte im Besitz" (Excel) -> Portal (shop_besitz + shop_fotos)

Liest die Excel-Datei 1:1 ein (Blatt "2026", Spalten A–R):
  - Eingabespalten mit genau den Werten der Excel; Rechnungen wie "=5+10" oder "=58,82*0,6*1,22"
    bleiben als Rechnung erhalten
  - Rechenspalten F (= D − E), I (= D × H), K (= J × E), L (= F × H) werden wie in der Excel gerechnet.
    Fest eingetippte Werte bleiben fest, "=SUM(J*E)-100" wird als Korrektur −100 übernommen.
  - Fotos (Spalte Q) je Zeile, verkleinert (max. 1600 px, JPEG)
  - Hintergrundfarben und Schriftfarben je Zelle, Zahlenformat je Zelle (wo es von der Spalte abweicht)
  - Notizen rechts neben der Tabelle (Spalten S–X) bleiben beim Eintrag erhalten
Danach wird jede Rechenzelle mit dem Wert aus der Excel verglichen.

Ausgabe (Ordner, Standard: data/shop-import/besitz):
  besitz_import.sql   -> auf dem Server mit psql einspielen (ersetzt alle Besitz-Daten)
  fotos/              -> nach STORAGE_PATH/shop-fotos kopieren
  Pruefbericht_Besitz.md

Aufruf:
  python3 import_shop_besitz.py "<Pfad zur Excel>" [Ausgabeordner]
"""
import sys, os, re, io, json, uuid, shutil, subprocess, tempfile, datetime, warnings
from collections import defaultdict, Counter

warnings.filterwarnings('ignore')
import openpyxl
from PIL import Image

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from import_shop_kommission import text, ist_formel, normalisiere, arithmetik, zahl, sql  # noqa: E402

NAMESPACE = uuid.UUID('6f1c2a52-6b5e-4c77-9d39-0a3c1f6b8a11')
BLATT = '2026'
SPALTEN_AR = 'ABCDEFGHIJKLMNOPQR'
NOTIZ_SPALTEN = 'STUVWX'
MAX_PX, JPEG_QUALITAET = 1600, 82

# Standard je Spalte (wie der Großteil der Zellen in der Excel) – Abweichungen werden je Zelle gespeichert
STANDARD_FORMAT = {'H': 'eur2', 'I': 'eur2', 'J': 'buchhaltung', 'K': 'eur2', 'L': 'eur2'}
STANDARD_HINTERGRUND = {'J': '#92D050'}


# Ausgabe immer relativ zum Projekt, nicht zum aktuellen Ordner:
# die Anleitung ruft die Skripte aus database/import auf.
PROJEKT = os.path.dirname(os.path.dirname(os.path.dirname(os.path.abspath(__file__))))


def format_art(nf):
    if not nf or nf == 'General':
        return 'allgemein'
    if '"-"' in nf:
        return 'buchhaltung'
    if '0.00' in nf:
        return 'eur2'
    if '#,##0' in nf:
        return 'eur0'
    return 'allgemein'


class Farben:
    """Excel-Farben (RGB oder Designfarbe mit Aufhellung) -> '#RRGGBB'"""

    def __init__(self, wb):
        self.palette = []
        try:
            xml = wb.loaded_theme.decode('utf-8') if isinstance(wb.loaded_theme, bytes) else wb.loaded_theme
            for name in ('lt1', 'dk1', 'lt2', 'dk2', 'accent1', 'accent2', 'accent3', 'accent4', 'accent5', 'accent6'):
                m = re.search(rf'<a:{name}>.*?(?:srgbClr val="(\w+)"|lastClr="(\w+)")', xml, re.S)
                self.palette.append((m.group(1) or m.group(2)) if m else '000000')
        except Exception:
            self.palette = ['FFFFFF', '000000', 'E7E6E6', '44546A', '5B9BD5', 'ED7D31', 'A5A5A5', 'FFC000', '4472C4', '70AD47']

    def hex(self, farbe):
        if farbe is None:
            return None
        try:
            if farbe.type == 'rgb' and isinstance(farbe.rgb, str):
                return '#' + farbe.rgb[-6:].upper()
            if farbe.type == 'theme' and farbe.theme is not None and farbe.theme < len(self.palette):
                basis = self.palette[farbe.theme]
                r, g, b = (int(basis[i:i + 2], 16) for i in (0, 2, 4))
                t = farbe.tint or 0
                f = (lambda c: c * (1 + t)) if t < 0 else (lambda c: c + (255 - c) * t)
                return '#%02X%02X%02X' % tuple(max(0, min(255, round(f(c)))) for c in (r, g, b))
        except Exception:
            return None
        return None


def berechne(z):
    """Gleiche Logik wie ShopListen.berechneBesitz (public/js/shop-listen.js)"""
    o = lambda v: v or 0
    D, E, H, J = z['stueckzahl'], z['verkauf'], z['ep'], z['vp']
    F = z['depot_fest'] if z['depot_fest'] is not None else o(D) - o(E)
    I = z['i_fest'] if z['i_fest'] is not None else o(D) * o(H)
    K = z['k_fest'] if z['k_fest'] is not None else o(J) * o(E) + o(z['k_korrektur'])
    L = z['l_fest'] if z['l_fest'] is not None else o(F) * o(H)
    return {'F': F, 'I': I, 'K': K, 'L': L}


EINGABE_ZAHLEN = (('D', 'stueckzahl'), ('E', 'verkauf'), ('H', 'ep'), ('J', 'vp'))
EINGABE_TEXT = (('A', 'objekt'), ('B', 'beschreibung'), ('C', 'hersteller'), ('G', 'besitz'),
                ('M', 'datum_eingang'), ('N', 'datum_ausgang'), ('O', 'verkaufsart'), ('P', 'standort'), ('R', 'zusatzinfo'))
RECHEN = {'F': 'depot_fest', 'I': 'i_fest', 'K': 'k_fest', 'L': 'l_fest'}
STANDARD_REGEL = {'F': ('D-E',), 'I': ('D*H', 'H*D'), 'K': ('J*E', 'E*J'), 'L': ('F*H', 'H*F')}


def lese_blatt(ws, wv, farben, bericht):
    eintraege = {}
    bilder_zeilen = set()
    for bild in ws._images:
        try:
            bilder_zeilen.add(bild.anchor._from.row + 1)
        except AttributeError:
            pass
    position = 0
    for r in range(2, ws.max_row + 1):
        zellen = {c: ws[f'{c}{r}'] for c in SPALTEN_AR + NOTIZ_SPALTEN}
        werte = {c: zellen[c].value for c in zellen}
        if all(werte[c] in (None, '') for c in SPALTEN_AR + NOTIZ_SPALTEN) and r not in bilder_zeilen:
            continue
        # Vorbereitete Leerzeilen (nur Formeln/Vorgaben, kein Objekt, keine Zahl) nicht übernehmen
        if all(werte[c] in (None, '') for c in 'ABCDHJMNQR' + NOTIZ_SPALTEN) and r not in bilder_zeilen \
                and not werte['E']:
            bericht['Hinweise'].append(f'Zeile {r}: leere Vorlagezeile (nur Formeln/Vorgaben wie „{werte["G"] or ""} / {werte["O"] or ""} / {werte["P"] or ""}“) – nicht übernommen')
            continue
        position += 1
        herkunft = f'{BLATT}!{r}'
        z = {
            'id': str(uuid.uuid5(NAMESPACE, f'besitz|{BLATT}|{r}')),
            'position': position, 'excel_herkunft': herkunft,
            'depot_fest': None, 'i_fest': None, 'k_fest': None, 'k_korrektur': None, 'l_fest': None,
            'text_zellen': {}, 'formate': {}, 'notizen_rechts': {},
        }
        for col, feld in EINGABE_TEXT:
            v = werte[col]
            if col in 'MN' and isinstance(v, datetime.datetime) and v.year < 1950:
                # Zahl (z.B. Jahr 2008) in einer Datumszelle – Excel zeigt "30.06.1905"
                tage = (v - datetime.datetime(1899, 12, 30)).days
                tage = tage - 1 if tage <= 60 else tage
                bericht['Hinweise'].append(f'{herkunft} {col}: Zahl {tage} in Datumszelle (Excel zeigt {v:%d.%m.%Y}) – als „{tage}“ übernommen')
                v = tage
            z[feld] = text(v)
        if zellen['M'].value is not None and isinstance(werte['M'], int):
            bericht['Hinweise'].append(f'{herkunft} M: nur Jahreszahl „{werte["M"]}“ – als Text übernommen')
        if isinstance(werte['M'], str) and re.search(r'\d{5}', werte['M']):
            bericht['Hinweise'].append(f'{herkunft} M: Datum „{werte["M"]}“ sieht nach Tippfehler aus – unverändert übernommen')

        for col, feld in EINGABE_ZAHLEN:
            v = werte[col]
            z[feld + '_formel'] = None
            if ist_formel(v):
                a = arithmetik(v)
                if a is not None:
                    z[feld], z[feld + '_formel'] = a, v
                else:
                    z[feld] = zahl(wv[f'{col}{r}'].value)
                    bericht['Formel mit Zellbezug (Wert übernommen)'].append(f'{herkunft} {col}: {v} → {z[feld]}')
            else:
                z[feld] = zahl(v)
                if v not in (None, '') and z[feld] is None:
                    z['text_zellen'][col] = text(v)
                    bericht['Text in Zahlenspalte (als Text übernommen)'].append(f'{herkunft} {col}: "{v}"')

        for col, feld in RECHEN.items():
            v = werte[col]
            if v is None or v == '':
                continue
            if ist_formel(v):
                n = normalisiere(v, r)
                if n in STANDARD_REGEL[col]:
                    continue
                m = re.fullmatch(r'(?:SUM\()?(J\*E|E\*J)\)?([+-][\d.]+)', n) if col == 'K' else None
                if m:
                    z['k_korrektur'] = float(m.group(2))
                    bericht['Formel mit Korrektur'].append(f'{herkunft} K: {v} → J × E {m.group(2).replace(".", ",")}')
                    continue
                z[feld] = zahl(wv[f'{col}{r}'].value)
                bericht['Ungewöhnliche Formel (Wert fest übernommen)'].append(f'{herkunft} {col}: {v} → {z[feld]}')
            else:
                z[feld] = zahl(v)
                if z[feld] is None:
                    z['text_zellen'][col] = text(v)
                    bericht['Text in Zahlenspalte (als Text übernommen)'].append(f'{herkunft} {col}: "{v}"')

        # Kontrolle: Portal-Rechnung == Excel-Wert
        ergebnis = berechne(z)
        for col in 'FIKL':
            if col in z['text_zellen']:
                continue
            if werte[col] in (None, ''):
                z['text_zellen'][col] = ''
                bericht['Hinweise'].append(f'{herkunft} {col}: in der Excel leer (keine Formel) – bleibt im Portal leer')
                continue
            ew = zahl(wv[f'{col}{r}'].value)
            if ew is None or abs(ew - ergebnis[col]) > 0.005:
                bericht['Abweichung Excel ↔ Portal'].append(f'{herkunft} {col}: Excel {wv[f"{col}{r}"].value}, Portal {ergebnis[col]}')

        de = lambda x: f'{x:,.2f}'.replace(',', 'X').replace('.', ',').replace('X', '.')
        o = lambda v: v or 0
        ueblich = {'F': o(z['stueckzahl']) - o(z['verkauf']), 'I': o(z['stueckzahl']) * o(z['ep']),
                   'K': o(z['vp']) * o(z['verkauf']), 'L': (o(z['stueckzahl']) - o(z['verkauf'])) * o(z['ep'])}
        for col, feld in RECHEN.items():
            if z[feld] is not None:
                u = ueblich[col]
                zusatz = f' (Formel ergäbe {de(u)})' if abs(u - z[feld]) > 0.005 else ''
                bericht['Fest eingetippt statt Formel'].append(f'{herkunft} {col}: {de(z[feld])}{zusatz}')

        # Farben und Zahlenformate je Zelle
        hintergrund, schrift = {}, {}
        for col in SPALTEN_AR:
            c = zellen[col]
            if c.fill is not None and c.fill.fill_type == 'solid':
                h = farben.hex(c.fill.fgColor)
                if h and h != '#FFFFFF' and h != STANDARD_HINTERGRUND.get(col):
                    hintergrund[col] = h
            elif col in STANDARD_HINTERGRUND:
                hintergrund[col] = 'none'
            if c.value not in (None, '') and c.font is not None and c.font.color is not None:
                s = farben.hex(c.font.color)
                if s and s != '#000000':
                    schrift[col] = s
            if col in STANDARD_FORMAT and c.value not in (None, ''):
                art = format_art(c.number_format)
                if art != STANDARD_FORMAT[col]:
                    z['formate'][col] = art
        z['markierung'] = {k: v for k, v in (('hintergrund', hintergrund), ('schrift', schrift)) if v}

        for col in NOTIZ_SPALTEN:
            if werte[col] not in (None, ''):
                z['notizen_rechts'][col] = text(werte[col])
                bericht['Notiz rechts neben der Tabelle (beim Eintrag gespeichert)'].append(f'{herkunft} {col}: „{text(werte[col])}“')
        eintraege[r] = z
    return eintraege


def speichere_fotos(fotos, foto_dir, bericht):
    tmp = tempfile.mkdtemp()
    ergebnis = []
    pro_eintrag = Counter()
    for f in fotos:
        z, bild = f['z'], f['bild']
        fmt = (bild.format or '').lower()
        try:
            daten = bild._data()
            if fmt in ('emf', 'wmf'):
                quelle = os.path.join(tmp, f'b{f["nr"]}.{fmt}')
                with open(quelle, 'wb') as fh:
                    fh.write(daten)
                subprocess.run(['soffice', '--headless', '--convert-to', 'png', '--outdir', tmp, quelle],
                               stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL, timeout=180)
                img = Image.open(os.path.join(tmp, f'b{f["nr"]}.png'))
                bericht['Hinweise'].append(f'{z["excel_herkunft"]}: Bild im Format {fmt.upper()} in PNG umgewandelt')
            else:
                img = Image.open(io.BytesIO(daten))
            img.load()
            if img.mode in ('RGBA', 'LA', 'P'):
                img = img.convert('RGBA')
                weiss = Image.new('RGB', img.size, 'white')
                weiss.paste(img, mask=img.split()[-1])
                img = weiss
            else:
                img = img.convert('RGB')
            img.thumbnail((MAX_PX, MAX_PX))
            sort = pro_eintrag[z['id']]
            pro_eintrag[z['id']] += 1
            name = f'bes_{z["id"][:8]}_{sort + 1}.jpg'
            img.save(os.path.join(foto_dir, name), 'JPEG', quality=JPEG_QUALITAET, optimize=True)
            ergebnis.append({'id': str(uuid.uuid5(NAMESPACE, f'foto|{z["id"]}|{sort}')), 'eintrag_id': z['id'],
                             'pfad': f'shop-fotos/{name}', 'dateiname': name, 'sortierung': sort})
        except Exception as e:
            bericht['Hinweise'].append(f'{z["excel_herkunft"]}: Bild ({fmt}) konnte nicht übernommen werden – {e}')
    shutil.rmtree(tmp, ignore_errors=True)
    return ergebnis


SPALTEN = ['id', 'position', 'objekt', 'beschreibung', 'hersteller',
           'stueckzahl', 'stueckzahl_formel', 'verkauf', 'verkauf_formel', 'depot_fest', 'besitz',
           'ep', 'ep_formel', 'i_fest', 'vp', 'vp_formel', 'k_fest', 'k_korrektur', 'l_fest',
           'datum_eingang', 'datum_ausgang', 'verkaufsart', 'standort', 'zusatzinfo',
           'notizen_rechts', 'markierung', 'formate', 'text_zellen', 'excel_herkunft']
JSON_SPALTEN = ('notizen_rechts', 'markierung', 'formate', 'text_zellen')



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

def schreibe_sql(pfad, excel, zeilen, foto_zeilen):
    with open(pfad, 'w', encoding='utf-8') as fh:
        fh.write('-- Import "Kunsthandwerk und Objekte im Besitz" – erzeugt von database/import/import_shop_besitz.py\n')
        fh.write(f'-- Quelle: {os.path.basename(excel)} · erstellt {datetime.datetime.now():%d.%m.%Y %H:%M}\n')
        fh.write('-- ACHTUNG: ersetzt alle bisherigen Besitz-Einträge im Portal.\n-- Fotos aus der Excel kommen neu mit; Fotos, die im Portal nachgetragen\n-- wurden, werden gemerkt und wieder an ihre Zeile gehängt.\n\n')
        fh.write('BEGIN;\n')
        fh.write(sql_fotos_merken('besitz', 'shop_besitz', ['objekt', 'hersteller', 'beschreibung'], 'objekt'))
        fh.write("DELETE FROM shop_fotos WHERE liste = 'besitz';\n")
        fh.write('DELETE FROM shop_besitz;\n\n')
        for z in zeilen:
            werte = [sql(json.dumps(z[s], ensure_ascii=False)) + '::jsonb' if s in JSON_SPALTEN else sql(z.get(s))
                     for s in SPALTEN]
            fh.write(f'INSERT INTO shop_besitz ({", ".join(SPALTEN)}) VALUES ({", ".join(werte)});\n')
        fh.write('\n')
        for f in foto_zeilen:
            fh.write('INSERT INTO shop_fotos (id, liste, eintrag_id, pfad, dateiname, sortierung) VALUES '
                     f"({sql(f['id'])}, 'besitz', {sql(f['eintrag_id'])}, {sql(f['pfad'])}, {sql(f['dateiname'])}, {f['sortierung']});\n")
        fh.write('\n')
        fh.write(sql_fotos_zurueck('besitz', 'shop_besitz', ['objekt', 'hersteller', 'beschreibung']))
        fh.write('\nCOMMIT;\n\n')
        fh.write('SELECT COUNT(*) AS eintraege FROM shop_besitz;\n')
        fh.write("SELECT COUNT(*) AS verwaiste_fotos FROM shop_fotos_verwaist WHERE liste = 'besitz';\n")
        fh.write("SELECT COUNT(*) AS fotos FROM shop_fotos WHERE liste = 'besitz';\n")


def schreibe_bericht(pfad, excel, zeilen, foto_anzahl, summen, bericht):
    fmt = lambda v: f'{v:,.2f}'.replace(',', 'X').replace('.', ',').replace('X', '.')
    with open(pfad, 'w', encoding='utf-8') as fh:
        fh.write('# Prüfbericht Import „Kunsthandwerk und Objekte im Besitz“\n\n')
        fh.write(f'Quelle: `{os.path.basename(excel)}` (Blatt „{BLATT}“) · erstellt {datetime.datetime.now():%d.%m.%Y %H:%M}\n\n')
        fh.write('## Übersicht\n\n| Einträge | Fotos | Depot Stk. (F) | Totale EP (I) | Totale VP (K) | Totale Warenwert (L) |\n')
        fh.write('|---:|---:|---:|---:|---:|---:|\n')
        fh.write(f"| {len(zeilen)} | {foto_anzahl} | {fmt(summen['F'])} | {fmt(summen['I'])} | {fmt(summen['K'])} | {fmt(summen['L'])} |\n")
        abw = bericht.get('Abweichung Excel ↔ Portal', [])
        fh.write('\n**Kontrolle:** Jede Rechenzelle (F, I, K, L) wurde mit dem Wert der Excel verglichen – '
                 + ('alle identisch.' if not abw else f'{len(abw)} Abweichungen, siehe unten.') + '\n\n')
        erklaerung = {
            'Fest eingetippt statt Formel': 'Diese Werte sind in der Excel von Hand eingetragen statt gerechnet. '
                                            'Sie bleiben im Portal genau so (dort markiert). Bitte prüfen, ob sie stimmen.',
            'Formel mit Korrektur': 'Die Formel zieht einen festen Betrag ab – im Portal als Korrektur der Zeile übernommen.',
            'Ungewöhnliche Formel (Wert fest übernommen)': 'Die Formel passt nicht ins übliche Schema – der Wert wurde fest übernommen.',
            'Formel mit Zellbezug (Wert übernommen)': 'Ein Eingabefeld enthält eine Formel mit Bezug auf andere Zellen – der berechnete Wert wurde übernommen.',
            'Notiz rechts neben der Tabelle (beim Eintrag gespeichert)': 'Diese Notizen stehen in der Excel außerhalb der Tabelle (ohne Überschrift). '
                                                                          'Im Portal stehen sie klein unter „Zusatzinfo“.',
        }
        for titel in ['Abweichung Excel ↔ Portal', 'Fest eingetippt statt Formel', 'Formel mit Korrektur',
                      'Ungewöhnliche Formel (Wert fest übernommen)', 'Formel mit Zellbezug (Wert übernommen)',
                      'Text in Zahlenspalte (als Text übernommen)', 'Notiz rechts neben der Tabelle (beim Eintrag gespeichert)', 'Hinweise']:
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
    aus = sys.argv[2] if len(sys.argv) > 2 else os.path.join(PROJEKT, 'data', 'shop-import', 'besitz')
    foto_dir = os.path.join(aus, 'fotos')
    os.makedirs(foto_dir, exist_ok=True)
    for f in os.listdir(foto_dir):
        try:
            os.remove(os.path.join(foto_dir, f))
        except OSError:
            pass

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
    eintraege = lese_blatt(ws, wb_v[BLATT], Farben(wb_f), bericht)

    nummern = sorted(eintraege)
    fotos = []
    for nr, bild in enumerate(ws._images):
        try:
            zeile, spalte = bild.anchor._from.row + 1, bild.anchor._from.col + 1
        except AttributeError:
            bericht['Hinweise'].append(f'Bild {nr + 1} ohne Position – nicht übernommen')
            continue
        ziel = zeile if zeile in eintraege else max([n for n in nummern if n <= zeile], default=None)
        if ziel is None:
            bericht['Hinweise'].append(f'Bild in Zeile {zeile} gehört zu keinem Eintrag – nicht übernommen')
            continue
        if ziel != zeile:
            bericht['Hinweise'].append(f'Bild in Zeile {zeile} (ohne Eintrag) → Zeile {ziel} zugeordnet')
        spalte_b = openpyxl.utils.get_column_letter(spalte)
        if spalte_b != 'Q':
            bericht['Hinweise'].append(f'Bild in Spalte {spalte_b}, Zeile {zeile} → als Foto übernommen')
        fotos.append({'z': eintraege[ziel], 'bild': bild, 'nr': nr})

    print(f'Speichere {len(fotos)} Fotos …', flush=True)
    foto_zeilen = speichere_fotos(fotos, foto_dir, bericht)
    zeilen = list(eintraege.values())
    summen = defaultdict(float)
    for z in zeilen:
        for col, v in berechne(z).items():
            summen[col] += v or 0

    pfad_sql = os.path.join(aus, 'besitz_import.sql')
    pfad_b = os.path.join(aus, 'Pruefbericht_Besitz.md')
    schreibe_sql(pfad_sql, excel, zeilen, foto_zeilen)
    schreibe_bericht(pfad_b, excel, zeilen, len(foto_zeilen), summen, bericht)
    print(json.dumps({'zeilen': len(zeilen), 'fotos': len(foto_zeilen), 'summen': summen,
                      'bericht': {k: len(v) for k, v in bericht.items()}}, ensure_ascii=False, indent=1))
    print('SQL:', pfad_sql)
    print('Prüfbericht:', pfad_b)


if __name__ == '__main__':
    main()
