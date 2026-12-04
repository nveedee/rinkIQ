// ---------------------------------------------------------------------------
// Zentrale Datums-/Zeitformatierung in der Zeitzone Europe/Zurich (BUG-08).
// Alle Spiel-Zeitstempel sind Schweizer Zeit; ohne explizite timeZone würde
// toLocale*String sie in der Zeitzone des Betrachters rendern (ein Nutzer in
// z.B. den USA sähe Anpfiff-Datum/-Uhrzeit um Stunden verschoben). Locale fest
// 'de-CH'. EINE Stelle statt ~26 verstreuter toLocale*-Aufrufe ohne timeZone.
// Reine Zahlen (`.toLocaleString('de-CH')` für Laufzahlen, Marktwerte etc.)
// sind NICHT betroffen - dort ist die Zeitzone irrelevant.
// ---------------------------------------------------------------------------
const LOCALE = 'de-CH'
const TIME_ZONE = 'Europe/Zurich'

function toDate(value) {
  if (value == null) return null
  const d = value instanceof Date ? value : new Date(value)
  return Number.isNaN(d.getTime()) ? null : d
}

// toLocaleDateString(…, { timeZone: 'Europe/Zurich', … })
export function fmtDate(value, options = {}, fallback = '–') {
  const d = toDate(value)
  return d ? d.toLocaleDateString(LOCALE, { timeZone: TIME_ZONE, ...options }) : fallback
}

// toLocaleTimeString(…, { timeZone: 'Europe/Zurich', … })
export function fmtTime(value, options = {}, fallback = '–') {
  const d = toDate(value)
  return d ? d.toLocaleTimeString(LOCALE, { timeZone: TIME_ZONE, ...options }) : fallback
}

// toLocaleString(…, { timeZone: 'Europe/Zurich', … }) - Datum UND Zeit.
export function fmtDateTime(value, options = {}, fallback = '–') {
  const d = toDate(value)
  return d ? d.toLocaleString(LOCALE, { timeZone: TIME_ZONE, ...options }) : fallback
}
