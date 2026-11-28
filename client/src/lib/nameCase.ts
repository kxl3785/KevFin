// Display case for holding names (Investments page). Fund filings and some
// data providers send company names in ALL CAPS ("ALPHABET INC-A", "AMAZON.COM
// INC") while others arrive mixed case ("Apple Inc"), so the same list read as
// shouting in places. displayName() turns an all-caps name into title case for
// display only; the stored name, and every ticker, is left as it is.
//
// What it leaves alone, as far as it sensibly can:
// - anything with a lower-case letter in it (already mixed case);
// - a lone short token that looks like a ticker ("VTI", "BRK.B", "2330");
// - inside a name: known acronyms ("ETF", "USA", "REIT"), words joined by "&"
//   ("AT&T", "S&P"), words with a digit ("3M", "500"), dotted initials ("U.S."),
//   single letters (a share class: "Class A"), and short words with no vowel
//   ("LLC", "PLC", "SPDR"), which are initials rather than words.
// Small joining words mid-name go lower case ("Bank of America").

const ACRONYMS = new Set([
  'ETF', 'ETN', 'USA', 'US', 'UK', 'REIT', 'ADR', 'ADS', 'ESG', 'MSCI', 'FTSE', 'CRSP', 'TIPS', 'NASDAQ', 'NYSE',
  'AG', 'SA', 'NV', 'SE', 'AB', 'ASA', 'OYJ', 'SPA', 'PLC', 'LLC', 'LP', 'II', 'III', 'IV', 'VI', 'VII',
  'EM', 'EAFE', 'AI', 'HK', 'NA',
]);
// Joining words, lower case unless they open the name.
const SMALL = new Set(['OF', 'THE', 'AND', 'FOR', 'IN', 'ON', 'AT', 'TO', 'BY', 'DE', 'DU', 'DES', 'LA', 'LE', 'DEL', 'DI']);

// Vowel-less abbreviations that are words, not initials ("Co Ltd", "Intl").
const ABBREV = new Set(['LTD', 'GRP', 'SVCS', 'HLDG', 'MGMT', 'INTL', 'CTR', 'PTY', 'TR', 'MFG', 'BK', 'BLDG', 'SYS', 'DVLP', 'CL']);

const TICKER = /^[A-Z0-9]{1,5}([.\-/][A-Z0-9]{1,3})?$/;

// One run of letters (between hyphens / slashes / spaces) in an all-caps name.
function part(word: string, first: boolean): string {
  if (!word) return word;
  if (ACRONYMS.has(word)) return word;
  if (word.includes('&') || /\d/.test(word)) return word;
  if (/^([A-Z]\.)+[A-Z]?$/.test(word)) return word; // U.S., S.A.
  if (word.length === 1) return word;
  if (!first && SMALL.has(word)) return word.toLowerCase();
  if (word.length <= 4 && !/[AEIOUY]/.test(word) && !ABBREV.has(word)) return word; // LLC, SPDR
  // Title case; after an apostrophe or a dot stays lower ("Amazon.com", "Moody's").
  return word[0] + word.slice(1).toLowerCase();
}

export function isAllCaps(name: string): boolean {
  return /[A-Z]/.test(name) && !/[a-z]/.test(name);
}

export function displayName(name: string): string {
  const s = name ?? '';
  if (!isAllCaps(s)) return s;
  const trimmed = s.trim();
  if (!/\s/.test(trimmed) && TICKER.test(trimmed)) return s;
  // Split into words and the separators between them, keeping the separators.
  let first = true;
  return s.split(/([\s\-/(),]+)/).map(tok => {
    if (!tok || /^[\s\-/(),]+$/.test(tok)) return tok;
    const out = part(tok, first);
    first = false;
    return out;
  }).join('');
}
