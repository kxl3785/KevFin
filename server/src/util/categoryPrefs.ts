// Saved UI lists that name budget categories by their DISPLAY label: the
// Overview's hidden categories and the ones added to it. The labels are what
// the page shows and compares, so a rename used to strand the old label: hide
// "Cafes", rename it "Coffee", and it came back un-hidden; un-hide "Coffee",
// rename it back, and a phantom "Coffee (0) $0 spent" row stayed for good.
//
// Every change to the category list (rename, remove, undo, reset) now carries
// these lists with it, on the server where the change is saved, so two devices
// can never disagree. Add a key here if another saved list starts naming
// categories.
export const CATEGORY_LIST_PREFS = ['mon.budgetHiddenCats', 'mon.budgetExtraCats'] as const;

// One saved list, carried across a change of the category list. `before` and
// `after` map each category's canonical id to its display label. An entry that
// named a category takes that category's new label; one whose category is gone
// (removed, or a custom one dropped by a reset) is dropped. An entry that names
// no category before or after is a leftover from an older build and is dropped
// too, since it can only ever draw a phantom row. Order is kept, repeats go.
export function carryCategoryLabels(list: string[], before: Map<string, string>, after: Map<string, string>): string[] {
  const canonOf = new Map<string, string>();
  for (const [canon, label] of before) canonOf.set(label, canon);
  const afterLabels = new Set(after.values());
  const out: string[] = [];
  for (const entry of list) {
    if (typeof entry !== 'string') continue;
    const canon = canonOf.get(entry);
    const next = canon != null ? after.get(canon) : afterLabels.has(entry) ? entry : undefined;
    if (next != null && !out.includes(next)) out.push(next);
  }
  return out;
}

// The same for a stored pref's raw JSON string. Returns the new raw string, or
// null when nothing changed (or the stored value isn't a list, left alone).
export function carryCategoryPref(raw: string | null, before: Map<string, string>, after: Map<string, string>): string | null {
  if (raw == null) return null;
  let list: unknown;
  try { list = JSON.parse(raw); } catch { return null; }
  if (!Array.isArray(list)) return null;
  const next = JSON.stringify(carryCategoryLabels(list as string[], before, after));
  return next === JSON.stringify(list) ? null : next;
}
