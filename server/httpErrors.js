// ---------------------------------------------------------------------------
// Einheitliche Fehlerantwort für die (öffentlichen) API-Endpunkte: interne
// Fehlerdetails (err.message/Stack) gehören ins Server-Log, NIE in die
// Client-Antwort (Information-Disclosure, BUG-10). Der Client erhält nur eine
// generische, nutzerfreundliche Meldung.
// ---------------------------------------------------------------------------
export function sendServerError(res, status, clientMessage, err, { tag = 'API', logger = console.error } = {}) {
  logger(`[${tag}]`, err && err.stack ? err.stack : err)
  return res.status(status).json({ error: clientMessage })
}
