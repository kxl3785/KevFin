// A sideways-scrolling row of buttons (.scroll-row on a phone) that opens with
// its selected button in view. Dashboard's History range row (1M … ALL) opened
// scrolled to the start, so the selected "ALL" sat half cut off at the right
// edge. Pure: the hook in hooks/useActiveInView.ts measures and applies it.

/**
 * The row's new scrollLeft so the selected button is wholly in view, with
 * `margin` px to spare where there is room; unchanged when it already is.
 * `offsetLeft` is the button's position in the row's own scrolled content.
 */
export function scrollLeftToShow(
  row: { scrollLeft: number; clientWidth: number; scrollWidth: number },
  child: { offsetLeft: number; offsetWidth: number },
  margin = 8,
): number {
  const max = Math.max(0, row.scrollWidth - row.clientWidth);
  const start = child.offsetLeft, end = child.offsetLeft + child.offsetWidth;
  let left = row.scrollLeft;
  if (end > left + row.clientWidth) left = end - row.clientWidth + margin;
  if (start < left) left = start - margin;
  return Math.min(max, Math.max(0, left));
}
