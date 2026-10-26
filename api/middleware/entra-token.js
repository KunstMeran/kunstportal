// =====================================================================
// Verifikation der Microsoft-Entra-ID-Token (ID Tokens)
// =====================================================================
//
// Hintergrund (26.10.2026)
// ------------------------
// Vorher nahm POST /api/v1/auth/login die Identitaet aus dem Request-Body
// (email, name, microsoft_id) und legte dafuer eine Session an. Das
// ID-Token aus dem MSAL-Login im Browser wurde nie mitgesendet und nie
// geprueft. Damit war das SSO wirkungslos: ein einzelner POST mit einer
// bekannten Admin-E-Mail genuegte fuer eine Admin-Session.
//
// Dieses Modul prueft das vom Browser mitgesendete ID-Token
// kryptografisch gegen die oeffentlichen Schluessel von Microsoft:
//   - Signatur gegen das JWKS des Tenants (wird von jose gecacht und bei
//     Schluesselrotation automatisch neu geladen)
//   - iss  == https://login.microsoftonline.com/<tenant>/v2.0
//   - aud  == eigene Client-ID (Token war fuer diese App bestimmt)
//   - exp/nbf mit kleiner Toleranz fuer Uhrzeitabweichungen
//
// Die Identitaet wird ausschliesslich den verifizierten Claims entnommen,
// nie dem Request-Body.
//
// Benoetigte Umgebungsvariablen (siehe .env.example):
//   AZURE_TENANT_ID  - Directory (tenant) ID der App-Registrierung
//   AZURE_CLIENT_ID  - Application (client) ID der App-Registrierung
// Beides sind keine Geheimnisse (stehen auch in public/js/config.js),
// werden aber bewusst serverseitig konfiguriert, damit das Backend nicht
// von Dateien im Frontend abhaengt.
// =====================================================================

const { createRemoteJWKSet, jwtVerify } = require('jose');

const TENANT_ID = process.env.AZURE_TENANT_ID;
const CLIENT_ID = process.env.AZURE_CLIENT_ID;

if (!TENANT_ID || !CLIENT_ID) {
    // Bewusst harter Abbruch beim Start: ohne diese Werte kann das Backend
    // keine Tokens pruefen und wuerde sonst unbemerkt ungeprueft anmelden.
    throw new Error(
        'AZURE_TENANT_ID und AZURE_CLIENT_ID muessen in der .env gesetzt sein ' +
        '(siehe .env.example). Ohne diese Werte kann das SSO-Token nicht geprueft werden.'
    );
}

const ISSUER = `https://login.microsoftonline.com/${TENANT_ID}/v2.0`;
const JWKS_URL = new URL(
    `https://login.microsoftonline.com/${TENANT_ID}/discovery/v2.0/keys`
);

// createRemoteJWKSet cacht die Schluessel und holt bei unbekanntem "kid"
// automatisch nach - kein eigener Cache noetig.
const JWKS = createRemoteJWKSet(JWKS_URL);

/**
 * Prueft ein ID-Token und gibt die verifizierten Claims zurueck.
 * Wirft bei ungueltigem Token (Signatur, Aussteller, Empfaenger, Ablauf).
 *
 * @param {string} idToken Rohes JWT aus dem MSAL-Login
 * @returns {Promise<object>} Verifizierte Claims
 */
async function verifyIdToken(idToken) {
    if (typeof idToken !== 'string' || idToken.length === 0) {
        const err = new Error('ID-Token fehlt');
        err.status = 401;
        throw err;
    }

    const { payload } = await jwtVerify(idToken, JWKS, {
        issuer: ISSUER,
        audience: CLIENT_ID,
        clockTolerance: 60 // Sekunden Toleranz fuer Uhrzeitabweichungen
    });

    return payload;
}

/**
 * Zieht die Anmeldedaten aus verifizierten Claims.
 *
 * E-Mail: Entra liefert je nach Kontotyp "preferred_username" (meist der
 * UPN) oder "email". Wir nehmen den ersten vorhandenen Wert und
 * normalisieren auf Kleinschreibung - die Benutzertabelle wird ebenfalls
 * case-insensitiv abgefragt.
 * Benutzer-ID: "oid" ist die stabile Objekt-ID im Tenant und entspricht
 * dem bisher verwendeten account.localAccountId aus MSAL.
 *
 * @param {object} claims Ergebnis von verifyIdToken()
 */
function identityFromClaims(claims) {
    const email = String(claims.preferred_username || claims.email || '')
        .trim()
        .toLowerCase();

    if (!email) {
        const err = new Error('ID-Token enthaelt keine E-Mail-Adresse');
        err.status = 401;
        throw err;
    }

    return {
        email,
        microsoftId: claims.oid || null,
        name: claims.name || null
    };
}

module.exports = { verifyIdToken, identityFromClaims, ISSUER, JWKS_URL };
