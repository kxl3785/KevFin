// The words summing up the Forecast's "Your plan" inputs and the What-if
// sliders. Each input topic states its current values in one line ("40 ·
// $71,772 a year · retires at 65"; shown as the tooltip on the plan tabs'
// footer links), and the footer itself says a few words per tab. Pure, so the text can
// be tested; amounts go through the page's `money` formatter, which masks them
// in privacy mode.

type Money = (n: number) => string;

const plural = (n: number, one: string, many = one + 's') => `${n} ${n === 1 ? one : many}`;
// "a", "a and b", "a, b and c"
export function joinAnd(parts: string[]): string {
  if (parts.length <= 1) return parts[0] ?? '';
  return `${parts.slice(0, -1).join(', ')} and ${parts[parts.length - 1]}`;
}
const pctTxt = (v: number) => `${Math.round(v * 1000) / 10}%`;

// You / Partner: age · pay · retirement age.
export function earnerSummary(e: { currentAge: number; income: number; retireAge: number }, money: Money): string {
  return `${e.currentAge} · ${money(e.income)} a year · retires at ${e.retireAge}`;
}

// Social Security for the earners in the plan: "$36,000 + $30,000 from 67" when
// they claim at the same age, else each with its own age.
export function ssSummary(list: { enabled: boolean; annual: number; claimAge: number }[], money: Money): string {
  const on = list.filter(x => x.enabled);
  if (!on.length) return 'Not included';
  if (on.length === 1) return `${money(on[0].annual)} a year from ${on[0].claimAge}`;
  if (on.every(x => x.claimAge === on[0].claimAge)) return `${on.map(x => money(x.annual)).join(' + ')} from ${on[0].claimAge}`;
  return on.map(x => `${money(x.annual)} from ${x.claimAge}`).join(' + ');
}

// Spending, split the way the forecast spends it in its first year: everyday
// living plus housing (mortgage until payoff, property tax, insurance, HOA). With
// manual debts paid down, it names their payments (inside living, a fixed amount
// a year) and when they end: `ends` is the last payoff ("Jan 2030"), or null when
// a payment never pays its debt off.
export interface DebtPaymentsNote { yearly: number; ends: string | null }
export function spendingSummary(s: { living: number; housing: number; debts?: DebtPaymentsNote | null }, money: Money, rule?: string): string {
  const base = s.housing > 0.5 ? `${money(s.living)} living + ${money(s.housing)} housing` : `${money(s.living)} a year`;
  const debts = s.debts && s.debts.yearly > 0.5
    ? ` · incl. ${money(s.debts.yearly)} a year of debt payments ${s.debts.ends ? `until ${s.debts.ends}` : 'that never pay the debt off'}`
    : '';
  return rule ? `${base}${debts} · ${rule}` : base + debts;
}

// Savings: the invested total, which tax buckets hold it (names as written in a
// sentence: "taxable", "pre-tax", "Roth"), and what goes in yearly: your own
// contributions plus any employer match (`match`, today's $ a year, from the
// earners still working), which the summary names when it is part of the figure.
export function savingsSummary(s: { total: number; buckets: string[]; contribPerYear: number; connected: boolean; match?: number }, money: Money): string {
  if (!s.connected) return 'No accounts connected';
  const where = s.buckets.length ? ` in ${joinAnd(s.buckets)}` : '';
  const match = s.match && s.match > 0 ? s.match : 0;
  const inflow = s.contribPerYear + match;
  return `${money(s.total)}${where} · ${inflow > 0 ? `+${money(inflow)}` : '$0'} a year going in${match ? ' (incl. employer match)' : ''}`;
}

export function homeSummary(h: { count: number; equity: number; sellable: boolean }, money: Money): string {
  return `${plural(h.count, 'property', 'properties')} · ${money(h.equity)} equity${h.sellable ? ' · can fund retirement' : ''}`;
}

export function familySummary(f: { kids: number; planned: number; college: boolean }): string {
  if (!f.kids && !f.planned) return 'No kids added';
  const parts = [f.kids ? plural(f.kids, 'kid') : '', f.planned ? `${f.planned} planned` : ''].filter(Boolean);
  return `${parts.join(' · ')} · college ${f.college ? 'on' : 'off'}`;
}

export function assumptionsSummary(a: { investReturn: number; inflation: number; brackets: boolean; effTaxRate: number; retireTaxRate: number }): string {
  const tax = a.brackets ? 'IRS brackets' : `tax ${Math.round(a.effTaxRate * 100)}% → ${Math.round(a.retireTaxRate * 100)}%`;
  return `${pctTxt(a.investReturn)} return · ${pctTxt(a.inflation)} inflation · ${tax}`;
}

// --- Plan tabs footer --------------------------------------------------------------
// Under the "Your plan" tabs, a few words for each tab you are not on ("Spending
// $100,000 a year, Savings $640,000 · …"). The longer lines above stay as each
// footer link's tooltip.

// People: pay coming in and when each earner retires.
export function peopleShort(list: { income: number; retireAge: number }[], money: Money): string {
  if (!list.length) return '';
  const pay = money(list.reduce((t, e) => t + e.income, 0));
  if (list.length === 1) return `${pay} a year, retire at ${list[0].retireAge}`;
  const ages = list.map(e => e.retireAge);
  return ages.every(a => a === ages[0])
    ? `${pay} a year, ${list.length === 2 ? 'both' : 'all'} retire at ${ages[0]}`
    : `${pay} a year, retire at ${joinAnd(ages.map(String))}`;
}

// Spending: the first year's total as the forecast spends it. With a home that
// is living plus housing, and it says so, since the Spending lever, the safe
// spending answer and the Annual spending box are the living part alone.
export function spendingShort(s: { living: number; housing: number }, money: Money): string {
  return s.housing > 0.5 ? `${money(s.living + s.housing)} a year incl. housing` : `${money(s.living)} a year`;
}

export function savingsShort(s: { total: number; contribPerYear: number; connected: boolean }, money: Money): string {
  if (!s.connected) return 'no accounts';
  return s.contribPerYear > 0 ? `${money(s.total)} + ${money(s.contribPerYear)} a year` : money(s.total);
}

// Home & family: homes in the forecast and kids (current and planned).
export function homeFamilyShort(h: { homes: number; kids: number }): string {
  return `${h.homes ? plural(h.homes, 'home') : 'no home'}, ${h.kids ? plural(h.kids, 'kid') : 'no kids'}`;
}

export function ratesShort(r: { investReturn: number; inflation: number }): string {
  return `${pctTxt(r.investReturn)} return, ${pctTxt(r.inflation)} inflation`;
}

// "you retire" / "Alex retires": the verb agrees with a named person.
export function retiresLabel(who: string): string {
  return /^you$/i.test(who.trim()) ? `${who.trim()} retire` : `${who.trim()} retires`;
}

// --- What-if -----------------------------------------------------------------------
// One phrase per slider that has been moved, in the order the sliders sit.
export function leverPhrases(l: {
  retire: { plan: number; now: number } | null;
  spend: { pct: number; amount: number } | null;    // pct: −10 = 10% less; amount: the new yearly figure
  extraSave: number;
  ret: { plan: number; now: number } | null;        // fractions (0.07)
}, money: Money): string[] {
  const out: string[] = [];
  if (l.retire && l.retire.now !== l.retire.plan) out.push(`retiring at ${l.retire.now} instead of ${l.retire.plan}`);
  if (l.spend && l.spend.pct !== 0) out.push(`living spending ${Math.abs(l.spend.pct)}% ${l.spend.pct > 0 ? 'more' : 'less'} (${money(l.spend.amount)} a year)`);
  if (l.extraSave > 0) out.push(`saving ${money(l.extraSave)} more a year`);
  if (l.ret && Math.abs(l.ret.now - l.ret.plan) > 1e-9) out.push(`a ${pctTxt(l.ret.now)} return instead of ${pctTxt(l.ret.plan)}`);
  return out;
}

// The combined effect of the moved sliders on the headline numbers, e.g.
// "Retiring at 62 instead of 65: chance stays 100%, and you'd have $5,100,000 at
// 62 instead of $6,370,000 at 65." Null when nothing is moved.
export function whatIfSentence(p: {
  changes: string[];
  chance: { plan: number; now: number };
  retire: { planAge: number; planValue: number; nowAge: number; nowValue: number };
  money: Money;
}): string | null {
  if (!p.changes.length) return null;
  const what = joinAnd(p.changes);
  const lead = what.charAt(0).toUpperCase() + what.slice(1);
  const { plan, now } = p.chance;
  const chance = now === plan ? `chance stays ${now}%` : `chance ${now > plan ? 'rises' : 'falls'} from ${plan}% to ${now}%`;
  const r = p.retire;
  const same = Math.abs(r.nowValue - r.planValue) <= Math.max(500, Math.abs(r.planValue) * 0.005);
  const money = p.money;
  const retire = r.nowAge === r.planAge
    ? (same ? `about the same ${money(r.nowValue)} at retirement` : `${money(r.nowValue)} at retirement instead of ${money(r.planValue)}`)
    : `${money(r.nowValue)} at ${r.nowAge} instead of ${money(r.planValue)} at ${r.planAge}`;
  return `${lead}: ${chance}, and you’d have ${retire}.`;
}
