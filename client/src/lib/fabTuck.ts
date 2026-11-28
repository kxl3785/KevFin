// On a phone the floating chat button sits over the right-hand money column, so
// it tucks away below the screen while the page scrolls down (the user is
// reading) and comes back when they scroll up, near the top, or at the end of
// the page (which leaves room for it). Pure so the thresholds are tested.

export interface ScrollState {
  /** Whether the button is tucked away. */
  tucked: boolean;
  /** The scroll position the last decision was taken at. */
  anchorY: number;
}

/** Scroll this far (px) in one direction before the button moves. */
export const TUCK_THRESHOLD = 8;
/** Within this much of the top or the end of the page the button always shows. */
export const TUCK_EDGE = 40;

export function nextTuck(prev: ScrollState, y: number, viewportHeight: number, pageHeight: number): ScrollState {
  const nearTop = y < TUCK_EDGE;
  const nearEnd = y + viewportHeight >= pageHeight - TUCK_EDGE;
  if (nearTop || nearEnd) return { tucked: false, anchorY: y };
  if (y > prev.anchorY + TUCK_THRESHOLD) return { tucked: true, anchorY: y };
  if (y < prev.anchorY - TUCK_THRESHOLD) return { tucked: false, anchorY: y };
  // A small move either way: keep the anchor, so slow scrolling still adds up.
  return prev;
}
