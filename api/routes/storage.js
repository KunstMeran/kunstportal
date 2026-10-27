// =====================================================================
// Storage - Dateien ausliefern, hochladen, loeschen
// =====================================================================
//
// SICHERHEIT (behoben am 26.10.2026)
// ----------------------------------
// Die Routen setzten "folder" und "filename" ungeprueft in einen Pfad:
//
//     path.join(STORAGE_PATH, req.params.folder, req.params.filename)
//
// Express trennt die Pfadsegmente VOR dem Dekodieren. Ein prozentkodierter
// Schraegstrich bleibt deshalb beim Routing in einem Segment und wird erst
// danach zu "/". Damit war Folgendes moeglich:
//
//     GET /api/v1/storage/invoices/..%2F..%2Fapi%2F.env
//         -> /var/www/kunstmeran/api/.env
//
// Die GET-Route verlangte nur requireAuth, keine Modulberechtigung - jeder
// angemeldete Benutzer konnte damit SESSION_SECRET und DB-Passwort lesen
// und anschliessend Sitzungen faelschen. Der Upload hatte dasselbe Problem
// beim Schreiben (Zielordner aus params, Dateiname aus der Query).
//
// Jetzt gilt fuer jeden Pfad, der aus einem Request stammt:
//   1. Jedes Segment muss dem Muster ERLAUBTES_SEGMENT entsprechen -
//      damit sind "..", "/" und "\" ausgeschlossen.
//   2. Der oberste Ordner muss in ERLAUBTE_ORDNER stehen.
//   3. Der fertige Pfad muss nach path.resolve() unterhalb von
//      STORAGE_PATH liegen. Diese dritte Pruefung ist bewusst redundant:
//      sie faengt auch Faelle ab, an die bei 1 und 2 niemand gedacht hat.
// =====================================================================

const express = require("express");
const router = express.Router();
const path = require("path");
const fs = require("fs");
const multer = require("multer");
const { requireAuth, requirePermission, nurZugewieseneRechnungen, rechnungZugewiesenSql } = require("../middleware/auth");

const STORAGE_PATH = process.env.STORAGE_PATH || "/var/www/kunstmeran/storage";

// Oberste Ordner, die es geben darf. Neue Ordner hier eintragen - das ist
// Absicht: ein Tippfehler im Frontend soll keinen neuen Ordner anlegen.
const ERLAUBTE_ORDNER = new Set([
    "invoices",   // Rechnungs-PDFs
    "costs",      // Belege zu Kosten
    "inventar",   // Inventar
    "documents",  // documents/inventar/<id>/...
    "shop-fotos"  // Fotodokumentation der Shop-Listen (Kommission/Besitz)
]);

// Ein Segment: Buchstaben, Ziffern, Punkt, Unterstrich, Minus, Leerzeichen.
// Kein Schraegstrich, kein Backslash, kein Doppelpunkt.
const ERLAUBTES_SEGMENT = /^[\w .-]+$/;

// Welches Modul ein Ordner braucht.
//
// Bis zum 26.10.2026 verlangten die lesenden Routen nur requireAuth, also
// gar keine Modulberechtigung. Ein Zugang mit ausschliesslich
// Zeiterfassungsrechten konnte damit /storage/invoices aufrufen, die
// Namen aller Rechnungs-PDFs auslesen und sie einzeln herunterladen.
//
// Die Zuordnung ist bewusst explizit: ein Ordner ohne Eintrag wird
// abgewiesen, nicht durchgelassen.
const ORDNER_MODUL = {
    invoices:  'rechnungen',
    costs:     'projekte',
    inventar:  'inventar',
    documents: 'inventar',  // documents/inventar/<id>/...
    // Die Fotos haengen an den Shop-Listen, die unter 'einnahmen' liegen -
    // dieselbe Berechtigung, die api/routes/shop-listen.js beim Hochladen prueft.
    'shop-fotos': 'einnahmen'
};

/**
 * Prueft ein einzelnes Pfadsegment.
 * @throws {Error} mit status 400
 */
function pruefeSegment(segment, bezeichnung) {
    const wert = String(segment ?? "");

    if (!wert || wert === "." || wert === ".." || !ERLAUBTES_SEGMENT.test(wert)) {
        const err = new Error(`Ungueltiger ${bezeichnung}`);
        err.status = 400;
        throw err;
    }
    return wert;
}

/**
 * Baut einen Pfad unterhalb von STORAGE_PATH aus geprueften Segmenten.
 *
 * @param {string} ordner   oberster Ordner (muss in ERLAUBTE_ORDNER stehen)
 * @param {string[]} weitere weitere Segmente (Unterordner, Dateiname)
 * @returns {string} absoluter Pfad
 * @throws {Error} mit status 400
 */
function sichererPfad(ordner, ...weitere) {
    const ersterTeil = pruefeSegment(ordner, "Ordner");

    if (!ERLAUBTE_ORDNER.has(ersterTeil)) {
        const err = new Error(`Unbekannter Ordner: ${ersterTeil}`);
        err.status = 400;
        throw err;
    }

    const segmente = weitere
        .filter((s) => s !== undefined && s !== null)
        .map((s) => pruefeSegment(s, "Pfad"));

    const ziel = path.resolve(STORAGE_PATH, ersterTeil, ...segmente);
    const wurzel = path.resolve(STORAGE_PATH);

    // Dritte Pruefung: liegt der fertige Pfad wirklich unterhalb?
    if (ziel !== wurzel && !ziel.startsWith(wurzel + path.sep)) {
        const err = new Error("Pfad ausserhalb des Speicherorts");
        err.status = 400;
        throw err;
    }

    return ziel;
}

/**
 * Prueft die Modulberechtigung passend zum angefragten Ordner.
 *
 * requirePermission() braucht den Modulnamen zum Zeitpunkt der
 * Registrierung - hier steht er erst zur Laufzeit fest, weil er vom
 * Ordner in der URL abhaengt. Deshalb diese Middleware, die
 * requirePermission mit dem ermittelten Modul aufruft.
 */
function requirePermissionFuerOrdner(stufe) {
    return (req, res, next) => {
        const ordner = String(req.params.folder ?? '');
        const modul = ORDNER_MODUL[ordner];

        if (!modul) {
            return res.status(400).json({ error: `Unbekannter Ordner: ${ordner}` });
        }
        return requirePermission(modul, stufe)(req, res, next);
    };
}

/**
 * Darf dieser Benutzer diese Rechnungsdatei sehen?
 *
 * Greift nur bei der Einstellung "nur zugewiesene Rechnungen" und nur im
 * Ordner invoices. Ohne diese Pruefung waere die Einschraenkung in der
 * Rechnungsliste wirkungslos: der Ordner listet die Dateinamen, und die
 * PDFs enthalten mehr als die Liste - Adressen, Positionen,
 * Bankverbindung.
 *
 * Eine Datei ist freigegeben, wenn es dazu eine nicht geloeschte
 * Rechnung MIT Projekt gibt. Dateien ohne zugehoerige Rechnung bleiben
 * gesperrt - lieber eine Verweigerung zu viel als eine zu wenig.
 */
async function rechnungsdateiFreigegeben(pool, ordner, dateiname) {
    const result = await pool.query(
        `SELECT 1
           FROM invoices
          WHERE deleted_at IS NULL
            AND ${rechnungZugewiesenSql()}
            AND (file_name = $1 OR file_path = $2 OR file_path LIKE '%/' || $1)
          LIMIT 1`,
        [dateiname, `${ordner}/${dateiname}`]
    );
    return result.rows.length > 0;
}

/** Namen aller Dateien, die der Benutzer im Ordner invoices sehen darf. */
async function freigegebeneRechnungsdateien(pool) {
    const result = await pool.query(
        `SELECT file_name, file_path
           FROM invoices
          WHERE deleted_at IS NULL AND ${rechnungZugewiesenSql()}`
    );

    const namen = new Set();
    for (const zeile of result.rows) {
        if (zeile.file_name) namen.add(zeile.file_name);
        if (zeile.file_path) namen.add(String(zeile.file_path).split("/").pop());
    }
    return namen;
}

/** Einheitliche Fehlerantwort. */
function antworte(res, err, kontext) {
    if (err && err.status === 400) {
        return res.status(400).json({ error: err.message });
    }
    console.error(`${kontext} error:`, err);
    return res.status(500).json({
        error: process.env.NODE_ENV === "production" ? "Interner Serverfehler" : err.message
    });
}

const CONTENT_TYPES = {
    ".pdf": "application/pdf",
    ".jpg": "image/jpeg",
    ".jpeg": "image/jpeg",
    ".png": "image/png",
    ".gif": "image/gif",
    // Die Fotodokumentation laedt WebP hoch (api/routes/shop-listen.js);
    // ohne diesen Eintrag kaeme es als octet-stream und das <img> blieb leer.
    ".webp": "image/webp"
};

/** Datei ausliefern - gemeinsam fuer beide GET-Routen. */
function liefereDatei(res, dateiPfad, dateiName) {
    if (!fs.existsSync(dateiPfad) || !fs.statSync(dateiPfad).isFile()) {
        return res.status(404).json({ error: "File not found" });
    }

    const ext = path.extname(dateiName).toLowerCase();
    res.setHeader("Content-Type", CONTENT_TYPES[ext] || "application/octet-stream");

    // dateiName ist geprueft und enthaelt weder Anfuehrungszeichen noch
    // Zeilenumbrueche - der Header kann damit nicht manipuliert werden.
    res.setHeader("Content-Disposition", `inline; filename="${dateiName}"`);

    fs.createReadStream(dateiPfad).pipe(res);
}

// ---------------------------------------------------------------------
// Upload-Konfiguration
// ---------------------------------------------------------------------
const storage = multer.diskStorage({
    destination: (req, file, cb) => {
        try {
            const ziel = sichererPfad(req.params.folder || "invoices");
            fs.mkdirSync(ziel, { recursive: true });
            cb(null, ziel);
        } catch (err) {
            cb(err);
        }
    },
    filename: (req, file, cb) => {
        try {
            // Bei multipart/form-data ist req.body hier noch nicht gefuellt,
            // deshalb kommt ein gewuenschter Name aus der Query.
            const gewuenscht = req.query.filename;
            const name = gewuenscht
                ? pruefeSegment(gewuenscht, "Dateiname")
                : `${Date.now()}_${path.basename(String(file.originalname || "datei"))}`;

            // Auch den erzeugten Namen pruefen: originalname kommt vom Client.
            cb(null, pruefeSegment(name, "Dateiname"));
        } catch (err) {
            cb(err);
        }
    }
});

const upload = multer({
    storage: storage,
    limits: { fileSize: 50 * 1024 * 1024 }, // 50 MB
    fileFilter: (req, file, cb) => {
        const erlaubt = ["application/pdf", "image/jpeg", "image/png", "image/gif"];
        if (erlaubt.includes(file.mimetype)) {
            cb(null, true);
        } else {
            const err = new Error("Invalid file type. Only PDF and images allowed.");
            err.status = 400;
            cb(err);
        }
    }
});

// ---------------------------------------------------------------------
// GET /:folder - Dateien eines Ordners auflisten
// ---------------------------------------------------------------------
router.get("/:folder", requireAuth, requirePermissionFuerOrdner("read"), async (req, res) => {
    try {
        const ordnerPfad = sichererPfad(req.params.folder);

        if (!fs.existsSync(ordnerPfad)) {
            return res.json([]);
        }

        let eintraege = fs.readdirSync(ordnerPfad, { withFileTypes: true })
            .filter((e) => e.isFile());

        // Einschraenkung "nur zugewiesene Rechnungen": nur Dateien zeigen,
        // zu denen es eine Rechnung mit Projekt gibt.
        if (req.params.folder === "invoices" && nurZugewieseneRechnungen(req)) {
            const freigegeben = await freigegebeneRechnungsdateien(req.app.locals.pool);
            eintraege = eintraege.filter((e) => freigegeben.has(e.name));
        }

        res.json(
            eintraege
                .map((e) => ({
                    name: e.name,
                    path: `${req.params.folder}/${e.name}`,
                    size: fs.statSync(path.join(ordnerPfad, e.name)).size
                }))
        );
    } catch (err) {
        antworte(res, err, "GET storage/:folder");
    }
});

// ---------------------------------------------------------------------
// GET /:folder/:filename
// ---------------------------------------------------------------------
router.get("/:folder/:filename", requireAuth, requirePermissionFuerOrdner("read"), async (req, res) => {
    try {
        const name = pruefeSegment(req.params.filename, "Dateiname");

        if (req.params.folder === "invoices" && nurZugewieseneRechnungen(req)) {
            const erlaubt = await rechnungsdateiFreigegeben(req.app.locals.pool, req.params.folder, name);
            if (!erlaubt) {
                // Bewusst 404 und nicht 403: ein 403 wuerde bestaetigen,
                // dass es die Datei gibt.
                return res.status(404).json({ error: "File not found" });
            }
        }

        liefereDatei(res, sichererPfad(req.params.folder, name), name);
    } catch (err) {
        antworte(res, err, "GET storage/:folder/:filename");
    }
});

// ---------------------------------------------------------------------
// GET /:folder/:subfolder/:filename
// ---------------------------------------------------------------------
router.get("/:folder/:subfolder/:filename", requireAuth, requirePermissionFuerOrdner("read"), async (req, res) => {
    try {
        const name = pruefeSegment(req.params.filename, "Dateiname");
        liefereDatei(res, sichererPfad(req.params.folder, req.params.subfolder, name), name);
    } catch (err) {
        antworte(res, err, "GET storage/:folder/:subfolder/:filename");
    }
});

// ---------------------------------------------------------------------
// POST /:folder - Datei hochladen
// ---------------------------------------------------------------------
router.post("/:folder", requireAuth, requirePermissionFuerOrdner("write"), (req, res) => {
    upload.single("file")(req, res, (err) => {
        if (err) {
            return antworte(res, err, "POST storage/:folder");
        }
        if (!req.file) {
            return res.status(400).json({ error: "No file uploaded" });
        }

        res.json({
            success: true,
            filename: req.file.filename,
            path: `${req.params.folder}/${req.file.filename}`,
            size: req.file.size
        });
    });
});

// ---------------------------------------------------------------------
// DELETE /:folder/:filename
// ---------------------------------------------------------------------
router.delete("/:folder/:filename", requireAuth, requirePermissionFuerOrdner("delete"), async (req, res) => {
    try {
        const name = pruefeSegment(req.params.filename, "Dateiname");
        const dateiPfad = sichererPfad(req.params.folder, name);

        if (!fs.existsSync(dateiPfad) || !fs.statSync(dateiPfad).isFile()) {
            return res.status(404).json({ error: "File not found" });
        }

        fs.unlinkSync(dateiPfad);
        console.log(`Datei geloescht: ${req.params.folder}/${name} von ${req.user?.email || "unbekannt"}`);
        res.json({ success: true, deleted: name });
    } catch (err) {
        antworte(res, err, "DELETE storage/:folder/:filename");
    }
});

module.exports = router;
module.exports.sichererPfad = sichererPfad;
module.exports.pruefeSegment = pruefeSegment;
