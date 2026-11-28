// The one rule for what a period's spending is, shared by the server (Budget
// overview tiles and category rows, the pace chart, prior-period comparisons,
// the spending projection, the cash-flow tiles) and the client (the
// Transactions tab's tiles), so every screen that shows "Spent" agrees.
//
// Spending is SIGNED: a charge in a spending category adds, a refund in one
// subtracts, whichever category it lands in. The period's total is charges
// minus refunds across all spending categories, floored at zero only for the
// period as a whole. A refund is never income.
//
// Earlier builds floored each category at zero first. That made the headline
// disagree with the pace chart (which never did) and with the Transactions tab
// whenever a refund outgrew its category's charges for the month: a $400 refund
// against $165 of Shopping counted as -$165, not -$400, so $235 of money that
// came back simply vanished from Spent. The floor never protected anything
// real either: a refund for last month's purchase still nets down this month
// either way, it just stopped at the edge of its category. A category's own row
// can therefore read negative ("refunded, net"); only the period's total stops
// at zero.

// Under half a cent is float dust from a charge refunded exactly.
export const SPEND_DUST = 0.005;

// A period's spending from its signed per-category totals (charges positive,
// refunds negative). Never negative.
export function netSpending(signedByCategory: Iterable<number>): number {
  let sum = 0;
  for (const v of signedByCategory) sum += v;
  return sum < SPEND_DUST ? 0 : sum;
}

// Signed spend of one transaction (amounts are negative for money out).
export const signedSpend = (amount: number) => -amount;

// Income / Spent / Mortgage for a list of transactions, by the same rule the
// Budget overview uses: income is the income categories' amounts (a refund in a
// spending category is not income), Spent is the rest netted and floored as a
// whole, and mortgage payments are counted on their own whatever their sign.
// The caller passes rows with internal moves (transfers, tracked card payments)
// already taken out, as the Transactions list is.
export function spendingTotals(
  rows: { category: string; amount: number }[],
  isIncome: (category: string) => boolean,
  mortgageCategory = 'Mortgage',
): { income: number; spent: number; mortgage: number } {
  let income = 0, mortgage = 0, signed = 0;
  for (const t of rows) {
    if (isIncome(t.category)) income += t.amount;
    else if (t.category === mortgageCategory) mortgage += Math.abs(t.amount);
    else signed += signedSpend(t.amount);
  }
  return { income, spent: netSpending([signed]), mortgage };
}
