// Which stock sightings are the same company. The stock look-through
// (services/allocation.ts) sees one company through many sources, each naming
// it its own way: Vanguard lists TSMC as "2330", a feeder's master N-PORT as
// "TSM" (a ticker the SEC name map supplied), a direct holding as whatever the
// brokerage feed says. Keyed by the symbol string alone, one company became
// several rows — and two companies that share a local exchange code ("BN" is
// Brookfield in Toronto and Danone in Paris) became one.
//
// So sightings are joined by identifiers, never by a guess from the name across
// different symbols. Links (union-find, so they chain):
//  R1  same ISIN, or same 9-character CUSIP. A US or CA ISIN holds the CUSIP
//      (characters 3–11), so a 13F row with only a CUSIP meets a fund row with
//      only the ISIN.
//  R2  same CUSIP issuer (its first 6 characters) — share classes of one
//      company: GOOGL/GOOG, BRK-A/BRK-B, FOXA/FOX. Only for sightings that are
//      not funds (every ETF of one trust shares an issuer number) and only for
//      equity issue numbers (two digits).
//  R3  same symbol, unless either side may be a local exchange code — then only
//      when their names agree. A sighting "may be local" when it carries an
//      ISIN from outside the US: its symbol may be an exchange code ("BN",
//      "1211") or a US ticker of a foreign-domiciled company (ACN, IE ISIN),
//      which the name check lets through. When both sides carry identifiers
//      (and not the same one) the normalized names are too lossy to trust
//      (Merck & Co / Merck KGaA, Titan SA / Titan Co Ltd), so those join only
//      on the very same name and a matching (or US) country. Name keys
//      (sightings with no ticker) always face that test (see linkPairs).
//  R4  share classes listed abroad, where no source carries a shared code:
//      INVE-A / INVE-B, MAERSK-A / MAERSK-B, BBDC3 / BBDC4. Only when both
//      sightings carry an ISIN from the same country, their tickers are one
//      root with a different share-class suffix (ROOT-A / ROOT-B / ROOT-C, or
//      Brazil's ROOT3 / ROOT4 / ROOT11), AND their names are the very same once
//      the share-class words at the end are dropped ("INVESTOR AB-A" and
//      "INVESTOR AB-B"). Nothing else is guessed: PetroChina's H share (857)
//      and A share (601857) stay apart, and so does a pair whose names differ
//      in any other way, even by a cut-short word (Vanguard's "ITAU
//      UNIBAN-PREF" against "ITAU UNIBANCO").
// Pure and dependency-free so every rule can be unit-tested.

export interface Sighting {
  symbol: string;
  name: string;
  isin?: string;
  cusip?: string;
  named?: boolean;   // `symbol` is a normalized company name, not a ticker
  fund?: boolean;    // the row is itself a registered fund (opaque)
  weight: number;    // dollars behind this sighting
}

export interface Company {
  symbol: string;
  name: string;
  aliases: string[]; // the group's other real tickers, heaviest first
}

export interface Resolved {
  groupOf: number[];    // per sighting: index into `companies`
  companies: Company[]; // in order of each group's first sighting
}

// Canonical form of an issuer name so "Apple Inc." (SEC ticker file) matches
// "APPLE INC" (N-PORT): uppercase, punctuation stripped, legal-form suffixes
// and share-class markers dropped. Applied to BOTH sides of a comparison, so
// over-stripping is harmless as long as it's consistent.
export function normalizeIssuerName(name: string): string {
  return name
    .toUpperCase()
    .replace(/['’.]/g, '')
    .replace(/[^A-Z0-9]+/g, ' ')
    .replace(/\b(THE|INC|INCORPORATED|CORP|CORPORATION|CO|COMPANY|LTD|LIMITED|PLC|LP|LLC|NV|SA|SE|AG|AB|ASA|SPA|OYJ|CLASS|CL|SHS|SHARES|ADR|ADS|COM|NEW|[ABC])\b/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

// Two names for the same company: equal once normalized, or the shorter (4+
// characters) starts the longer — Vanguard cuts names at 16 characters
// ("FIDELITY NATIONA", "SAMSUNG ELECTRON"), and one source may add a domicile
// ("ACCENTURE PLC IRELAND" against "ACCENTURE PLC-A").
export function namesAgree(a: string, b: string): boolean {
  const x = normalizeIssuerName(a), y = normalizeIssuerName(b);
  if (!x || !y) return false;
  if (x === y) return true;
  const [short, long] = x.length <= y.length ? [x, y] : [y, x];
  return short.length >= 4 && long.startsWith(short);
}

// A name with only case, punctuation and spacing evened out — nothing dropped
// ("ASML HOLDING N.V." and "ASML Holding NV" are one name; "Titan SA" and
// "Titan Co Ltd" are not).
export const lightName = (name: string) => name.toUpperCase().replace(/[^A-Z0-9]+/g, '');

// The ticker's root and share-class suffix, when it has the shape R4 reads:
// ROOT-A / ROOT-B / ROOT-C (a hyphen, dot or space before one letter), or a
// Brazilian four-letter root with 3 (common), 4 (preferred), 5–8 (preferred
// classes) or 11 (units). Anything else gives null.
export function shareClassTicker(symbol: string): { root: string; cls: string } | null {
  const t = symbol.trim().toUpperCase();
  const lettered = /^([A-Z][A-Z0-9]*)[-. ]([A-C])$/.exec(t);
  if (lettered) return { root: lettered[1], cls: lettered[2] };
  const brazil = /^([A-Z]{4})(3|4|5|6|7|8|11)$/.exec(t);
  if (brazil) return { root: brazil[1], cls: brazil[2] };
  return null;
}

// Words at the end of a name that only say which share class it is: a lone
// class letter, "Class A", "Cl B", "Ser. B", "Series A", preferred ("Pref",
// "PRF", "PFD"), Brazil's ON / PN / PNA / PNB and units ("Unit", "UNT").
const CLASS_WORDS = new Set(['A', 'B', 'C', 'CLASS', 'CL', 'SER', 'SERIES', 'PREF', 'PRF', 'PFD', 'PREFERRED', 'ON', 'PN', 'PNA', 'PNB', 'UNIT', 'UNITS', 'UNT']);

// A name with the share-class words at its end dropped, then evened out like
// lightName: "INVESTOR AB-A" and "Investor AB Class B" both read INVESTORAB.
// Nothing else is dropped (not "AB", "SA" or "Co", which is how different
// companies come to look alike). Empty when nothing is left.
export function shareClassBaseName(name: string): string {
  const words = name.toUpperCase().replace(/['’.]/g, '').split(/[^A-Z0-9]+/).filter(Boolean);
  while (words.length > 1 && CLASS_WORDS.has(words[words.length - 1])) words.pop();
  return words.length === 1 && CLASS_WORDS.has(words[0]) ? '' : words.join('');
}

const cleanIsin = (s?: string) => {
  const v = (s ?? '').trim().toUpperCase();
  return /^[A-Z]{2}[A-Z0-9]{9}\d$/.test(v) ? v : null;
};
const cleanCusip = (s?: string) => {
  const v = (s ?? '').trim().toUpperCase();
  return /^[A-Z0-9]{9}$/.test(v) ? v : null;
};

// The 9-character CUSIP a sighting carries, read from a US/CA ISIN when it
// has no CUSIP of its own.
export function cusipOf(s: { isin?: string; cusip?: string }): string | null {
  const c = cleanCusip(s.cusip);
  if (c) return c;
  const isin = cleanIsin(s.isin);
  return isin && /^(US|CA)/.test(isin) ? isin.slice(2, 11) : null;
}

// The symbol may be a foreign exchange code (see R3 above). A sighting with no
// ISIN (a direct holding, a 13F row, a Yahoo top holding) or a US one is taken
// at its word.
export function possiblyLocal(s: { isin?: string }): boolean {
  const isin = cleanIsin(s.isin);
  return !!isin && !isin.startsWith('US');
}

export function resolveCompanies(sightings: Sighting[]): Resolved {
  const n = sightings.length;
  const parent = Array.from({ length: n }, (_, i) => i);
  const find = (i: number): number => {
    while (parent[i] !== i) { parent[i] = parent[parent[i]]; i = parent[i]; }
    return i;
  };
  const union = (a: number, b: number) => {
    const ra = find(a), rb = find(b);
    if (ra !== rb) parent[Math.max(ra, rb)] = Math.min(ra, rb);
  };
  // Join every sighting that carries `key` with the first one that did.
  const firstWith = new Map<string, number>();
  const link = (key: string, i: number) => {
    const j = firstWith.get(key);
    if (j === undefined) firstWith.set(key, i); else union(i, j);
  };

  const bySymbol = new Map<string, number[]>();
  sightings.forEach((s, i) => {
    // R1
    const isin = cleanIsin(s.isin);
    const cusip = cusipOf(s);
    if (isin) link(`isin:${isin}`, i);
    if (cusip) link(`cusip:${cusip}`, i);
    // R2: an equity issue number is two digits (letters mark debt and other
    // issues). FIS 31620M and FNF 31620R stay apart: the issuer is all six.
    if (cusip && !s.fund && /^\d\d$/.test(cusip.slice(6, 8))) link(`issuer:${cusip.slice(0, 6)}`, i);
    // R3 candidates. Tickers and name keys are kept apart, so a normalized
    // name can't meet a ticker that happens to be spelled the same.
    const sym = s.symbol.trim().toUpperCase();
    const key = `${s.named ? 'name' : 'tk'}:${sym}`;
    const list = bySymbol.get(key);
    if (list) list.push(i); else bySymbol.set(key, [i]);
  });

  // R3 for name keys. The key is normalizeIssuerName's, which drops words
  // ("New China Life Insurance" keys as CHINA LIFE INSURANCE, "Titan SA" and
  // "Titan Co Ltd" both as TITAN), so two sightings that each carry an
  // identifier — and not the same one, or R1 would have joined them — need
  // more than the key: the very same name once only case, punctuation and
  // spacing are evened out, and ISINs from the same country — or one from the
  // US, where a foreign company's depositary receipt is registered (DFEMX
  // holds Petrobras, FEMSA and GAIL both locally and as US ADRs, all under the
  // issuer's own name). That keeps one issuer's common and preferred shares
  // and its ADR together. A sighting with no identifier is compared as any
  // other R3 pair.
  const sameIssuerName = (a: Sighting, b: Sighting) => {
    const country = (s: Sighting) => cleanIsin(s.isin)?.slice(0, 2) ?? (cleanCusip(s.cusip) ? 'US' : null);
    const ca = country(a), cb = country(b);
    return (ca === cb || ca === 'US' || cb === 'US') && lightName(a.name) !== '' && lightName(a.name) === lightName(b.name);
  };
  const hasId = (s: Sighting) => !!(cleanIsin(s.isin) || cleanCusip(s.cusip));
  //
  // R3 for tickers: the same test whenever one side may be a local code and
  // both carry identifiers, since namesAgree is just as lossy: VXUS's MRK is
  // Merck KGaA (DE ISIN) and VTI's is Merck & Co, VXUS's EQT is EQT AB and
  // VTI's EQT Corp, and NXT is Next plc, NEXTDC and Nextpower. Two sightings
  // taken at their word (no ISIN, or a US one) are one company outright.
  const linkPairs = (list: number[], named: boolean) => {
    for (let x = 0; x < list.length; x++) {
      for (let y = x + 1; y < list.length; y++) {
        const a = sightings[list[x]], b = sightings[list[y]];
        const plain = !possiblyLocal(a) && !possiblyLocal(b);
        const join = (plain && !named) ? true
          : hasId(a) && hasId(b) ? sameIssuerName(a, b)
          : plain || namesAgree(a.name, b.name);
        if (join) union(list[x], list[y]);
      }
    }
  };

  // R3: within one symbol, the sightings taken at their word are one company;
  // one that may be a local code joins another only when their names agree.
  for (const [key, list] of bySymbol) if (list.length > 1) linkPairs(list, key.startsWith('name:'));

  // R4: share classes of one company under one ticker root, in one country,
  // with the very same name once the class words are dropped. Grouped by
  // country and root first, so only those pairs are ever compared.
  const byRoot = new Map<string, { i: number; cls: string; base: string }[]>();
  sightings.forEach((s, i) => {
    if (s.named || s.fund) return;
    const isin = cleanIsin(s.isin);
    const tk = shareClassTicker(s.symbol);
    const base = shareClassBaseName(s.name);
    if (!isin || !tk || !base) return;
    const key = `${isin.slice(0, 2)}:${tk.root}`;
    const list = byRoot.get(key);
    const e = { i, cls: tk.cls, base };
    if (list) list.push(e); else byRoot.set(key, [e]);
  });
  for (const list of byRoot.values()) {
    for (let x = 0; x < list.length; x++) {
      for (let y = x + 1; y < list.length; y++) {
        const a = list[x], b = list[y];
        if (a.cls !== b.cls && a.base === b.base) union(a.i, b.i);
      }
    }
  }

  // Groups in order of first sighting.
  const groupOf = new Array<number>(n);
  const members: number[][] = [];
  const rootGroup = new Map<number, number>();
  for (let i = 0; i < n; i++) {
    const r = find(i);
    let g = rootGroup.get(r);
    if (g === undefined) { g = members.length; rootGroup.set(r, g); members.push([]); }
    groupOf[i] = g;
    members[g].push(i);
  }
  return { groupOf, companies: members.map(m => display(m.map(i => sightings[i]))) };
}

// The row a group is shown as. Symbol: a real ticker over a name key; among
// tickers, one seen on a sighting taken at its word (a direct holding, a 13F
// row, a US ISIN) over a possible local code; then one starting with a letter
// over a numeric exchange code (TSM over 2330); then the heaviest; then
// alphabetical, so the answer never depends on the order sources arrive in.
// Name: from the heaviest sighting with that symbol.
function display(group: Sighting[]): Company {
  const real = group.filter(s => !s.named);
  const pool = real.length ? real : group;
  const stats = new Map<string, { weight: number; plain: boolean }>();
  for (const s of pool) {
    const sym = s.symbol.trim();
    const e = stats.get(sym) ?? { weight: 0, plain: false };
    e.weight += s.weight;
    if (!possiblyLocal(s)) e.plain = true;
    stats.set(sym, e);
  }
  const letter = (sym: string) => /^[A-Za-z]/.test(sym);
  const ranked = [...stats.entries()].sort(([a, x], [b, y]) =>
    (real.length ? Number(y.plain) - Number(x.plain) || Number(letter(b)) - Number(letter(a)) : 0)
    || y.weight - x.weight || (a < b ? -1 : a > b ? 1 : 0));
  const symbol = ranked[0][0];
  const named = pool.filter(s => s.symbol.trim() === symbol).sort((a, b) => b.weight - a.weight)[0];
  const aliases = real.length
    ? [...stats.entries()].filter(([sym]) => sym !== symbol)
      .sort(([a, x], [b, y]) => y.weight - x.weight || (a < b ? -1 : a > b ? 1 : 0)).map(([sym]) => sym)
    : [];
  return { symbol, name: named.name, aliases };
}
