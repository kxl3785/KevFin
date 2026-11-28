import { useEffect, useRef, useState } from 'react';
import { parseNumStrict } from '../../lib/parseNum.ts';
import type { Limited } from '../../lib/forecastLimits.ts';
import { inputDisplayText, inputEditText, type InputKind } from '../../lib/forecastDisplay.ts';

// The Forecast's number box. Keeps a blank field blank while editing (instead of
// snapping to 0) and commits only when the text parses to a number; the model
// keeps its last value while blank. Shows a "required" hint when blank and required.
//
// Away from the cursor the box shows the value written out — "$71,772" for money
// (a "$" prefix), "2%" for a percentage (a "%" suffix), a bare number otherwise
// (ages and years never get a $ or separators) — and while it is being edited it
// holds plain digits. Typing is read by parseNum, so "71,772", "$71,772" and
// "72k" all work. Other units ("/yr", "yrs") stay beside the box. Arrow up/down
// step the value by `step` (default 1), as the old number boxes did.
// The input carries .fc-num, which privacy mode masks (index.css).
//
// Text that is not a number ("1e12", "12mo") is refused, not read with its letters
// dropped: the box keeps its value and its border shows red for a moment. Focusing
// the box selects what is in it, so typing replaces it. A `limit` (lib/forecastLimits.ts)
// is applied to every committed value; when it changed what was typed, its note
// shows under the box once you leave it. Away from the cursor the box always shows
// the value the forecast uses (the `value` it is given), never a typed one the
// page set aside. `note` is a standing line under the box (a warning, say).
export default function NumberInput({ value, onCommit, mul = 1, step, width = 100, required = true, prefix, suffix, title, imported = false, signed = false, limit, note }: {
  value: number; onCommit: (n: number) => void; mul?: number; step?: number; width?: number;
  required?: boolean; prefix?: string; suffix?: string; title?: string;
  imported?: boolean; // value came from a document import — tint it so it stands out
  signed?: boolean;   // the value may be negative: ask phones for a keyboard with a minus key
  limit?: (n: number) => Limited; // in the model's units (after `mul`)
  note?: string | null;
}) {
  const kind: InputKind = prefix === '$' ? 'money' : suffix === '%' ? 'percent' : 'plain';
  const outsidePrefix = kind === 'money' ? undefined : prefix;
  const outsideSuffix = kind === 'percent' ? undefined : suffix;
  const [text, setText] = useState(() => inputEditText(value, mul));
  const [focused, setFocused] = useState(false);
  const last = useRef(value);
  // The note from the last commit that `limit` adjusted (shown once the box is left).
  const [limitNote, setLimitNote] = useState<string | null>(null);
  useEffect(() => {
    // Changed from elsewhere (an Apply button, a loaded scenario): the box follows,
    // and a note about an earlier typed value no longer applies.
    if (Math.abs(value - last.current) > 1e-9) { last.current = value; setText(inputEditText(value, mul)); setLimitNote(null); }
  }, [value, mul]);
  // "Saved" feedback lives on the box itself: the field flashes green with a ✓
  // once you click off it (on blur) after an edit — not on every keystroke, which
  // was distracting. `dirty` tracks whether the value changed during this focus.
  const [saved, setSaved] = useState(false);
  const savedTimer = useRef<number | undefined>(undefined);
  const dirty = useRef(false);
  const flashSaved = () => {
    setSaved(true);
    window.clearTimeout(savedTimer.current);
    savedTimer.current = window.setTimeout(() => setSaved(false), 1200);
  };
  useEffect(() => () => window.clearTimeout(savedTimer.current), []);
  const empty = text.trim() === '';
  const pendingNote = useRef<string | null>(null);
  // Refused text: the red border while it is in the box, and for a moment after.
  const [badFlash, setBadFlash] = useState(false);
  const badTimer = useRef<number | undefined>(undefined);
  useEffect(() => () => window.clearTimeout(badTimer.current), []);
  const typedBad = focused && !empty && parseNumStrict(text) == null;
  const commit = (n: number) => {
    const r = limit ? limit(n / mul) : { value: n / mul, note: null };
    pendingNote.current = r.note;
    last.current = r.value; onCommit(r.value); dirty.current = true;
  };
  // The page may hold a value other than the one typed; outside the box that is
  // the one shown.
  const shown = Number.isFinite(value) ? value : last.current;
  const justFocused = useRef(false);
  // A dollar amount can't be negative unless the field says so (a life event's
  // amount can). The box used to show "−$5,000" while the forecast used $0.
  const allowed = (n: number) => signed || kind !== 'money' || n >= 0;
  const atFocus = useRef(value); // what Escape goes back to
  return (
    <span className="fc-num-field">
    <span className="fc-num-wrap" style={{ display: 'inline-flex', alignItems: 'center', gap: 4 }}>
      {required && empty && <span style={{ fontSize: 10, color: 'var(--red)' }}>required</span>}
      {imported && !saved && <span title="Imported from a document" style={{ fontSize: 10, color: 'var(--imported)' }}>●</span>}
      {outsidePrefix && <span style={{ fontSize: 12, color: 'var(--muted)' }}>{outsidePrefix}</span>}
      <input className="fc-num" type="text" inputMode={signed ? 'text' : 'decimal'} autoComplete="off" spellCheck={false}
        title={imported ? (title ? title + ' · ' : '') + 'Imported from a document' : title}
        value={focused ? text : inputDisplayText(shown, mul, kind)}
        aria-invalid={typedBad || badFlash || undefined}
        onFocus={e => {
          setFocused(true);
          last.current = shown;
          setText(inputEditText(shown, mul));
          atFocus.current = shown;
          justFocused.current = true;
          const el = e.currentTarget;
          // Only if it still has focus by then: select() focuses the box, so doing
          // it after focus had moved on made boxes steal focus from each other.
          requestAnimationFrame(() => { try { if (document.activeElement === el) el.select(); } catch { /* ignore */ } });
        }}
        // A click focuses the box and then, on mouse-up, drops the caret where it
        // landed, undoing the selection ("0" typed into "15" gave 150). The first
        // mouse-up after focusing keeps the selection instead.
        onMouseUp={e => {
          if (!justFocused.current) return;
          justFocused.current = false;
          e.preventDefault();
          try { e.currentTarget.select(); } catch { /* ignore */ }
        }}
        onChange={e => {
          const raw = e.target.value;
          justFocused.current = false;
          setText(raw);
          setLimitNote(null);
          if (raw.trim() === '') return; // leave blank — don't insert 0
          const n = parseNumStrict(raw);
          if (n != null && allowed(n)) commit(n);
        }}
        onKeyDown={e => {
          if (e.key === 'Enter') { (e.target as HTMLInputElement).blur(); return; }
          if (e.key === 'Escape') {
            // Undo this edit: back to the value the box had when it took focus.
            if (Math.abs(last.current - atFocus.current) > 1e-9) { last.current = atFocus.current; onCommit(atFocus.current); }
            setText(inputEditText(atFocus.current, mul));
            dirty.current = false;
            (e.target as HTMLInputElement).blur();
            return;
          }
          if (e.key !== 'ArrowUp' && e.key !== 'ArrowDown') return;
          e.preventDefault();
          const cur = parseNumStrict(text) ?? Math.round(last.current * mul * 100) / 100;
          const d = (step ?? 1) * (e.key === 'ArrowUp' ? 1 : -1);
          const n = Math.round((cur + d) * 1e6) / 1e6;
          if (!allowed(n)) return;
          commit(n);
          setText(inputEditText(last.current, mul));
        }}
        onBlur={() => {
          setFocused(false);
          justFocused.current = false;
          // Don't leave the box blank on the way out. An emptied optional field
          // means zero — autofill and commit it. A required field instead snaps
          // back to its last value (0 would be nonsensical for an age or rate).
          const typed = parseNumStrict(text);
          if (text.trim() === '') {
            if (required) { setText(inputEditText(last.current, mul)); }
            else { commit(0); setText(inputEditText(last.current, mul)); }
          } else if (typed == null || !allowed(typed)) {
            // Unreadable (or negative) text: show the value it kept, and flash red.
            setText(inputEditText(last.current, mul));
            if (typed == null) {
              setBadFlash(true);
              window.clearTimeout(badTimer.current);
              badTimer.current = window.setTimeout(() => setBadFlash(false), 1500);
            }
          }
          if (dirty.current) {
            dirty.current = false;
            setLimitNote(pendingNote.current);
            flashSaved();
          }
        }}
        style={{
          width,
          borderColor: typedBad || badFlash ? 'var(--red)' : saved ? 'var(--green)' : imported ? 'var(--imported)' : required && empty ? 'var(--red)' : undefined,
          background: saved ? 'color-mix(in srgb, var(--green) 12%, transparent)' : imported ? 'var(--imported-dim)' : undefined,
          transition: 'border-color 0.3s ease, background-color 0.3s ease',
        }} />
      {outsideSuffix && <span style={{ fontSize: 12, color: 'var(--muted)' }}>{outsideSuffix}</span>}
      {/* Reserved slot so the ✓ never shifts layout when it appears. */}
      <span title="Saved" style={{ width: 12, fontSize: 12, fontWeight: 700, color: 'var(--green)', opacity: saved ? 1 : 0, transition: 'opacity 0.3s ease', pointerEvents: 'none' }}>✓</span>
    </span>
      {/* What `limit` changed, or the standing note: its own line under the box. */}
      {(limitNote || note) && <span className="fc-num-note" role="status">{limitNote ?? note}</span>}
    </span>
  );
}
