import { useCallback, useLayoutEffect, useRef } from 'react';
import { scrollLeftToShow } from '../lib/scrollRow.ts';

// Keep a scrolling row's selected button (".active") in view when the row first
// renders and whenever `selected` changes. Only the row scrolls, never the page,
// and a row the user has scrolled by hand is left alone until the selection
// changes. Returns a callback ref for the row, so a row that appears later
// (once the chart's data has loaded) is still scrolled when it mounts.
function show(row: HTMLElement | null) {
  const child = row?.querySelector<HTMLElement>('.active');
  if (!row || !child || row.scrollWidth <= row.clientWidth) return;
  // Where the button sits in the row's own scrolled content (offsetLeft is
  // measured from the nearest positioned ancestor, not from the row).
  const offsetLeft = child.getBoundingClientRect().left - row.getBoundingClientRect().left + row.scrollLeft;
  row.scrollLeft = scrollLeftToShow(row, { offsetLeft, offsetWidth: child.offsetWidth });
}

export function useActiveInView<T extends HTMLElement>(selected: unknown): (el: T | null) => void {
  const el = useRef<T | null>(null);
  useLayoutEffect(() => { show(el.current); }, [selected]);
  return useCallback((node: T | null) => { el.current = node; show(node); }, []);
}
