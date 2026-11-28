import { useState, useRef, useEffect } from 'react';
import { createPortal } from 'react-dom';
import { usePersistentState } from '../hooks/usePersistentState.ts';
import { useModalDialog } from '../hooks/useModalDialog.ts';
import { backdropProps } from '../lib/modalStack.ts';
import DialogCloseButton from './DialogCloseButton.tsx';
import {
  QUESTIONS, scoreToProfile, ASSET_CLASS_META, MIN_SCORE, MAX_SCORE,
  type ProfileId, type RiskProfile,
} from '../lib/riskProfiles.ts';

// A stepped risk-tolerance questionnaire. One question per step with a progress
// bar; the final step shows the recommended profile and its model allocation,
// which the user can apply (persisted by the caller).
export default function RiskQuestionnaire({ initialProfile, onClose, onApply, onClear }: {
  initialProfile?: ProfileId | null;
  onClose: () => void;
  onApply: (id: ProfileId) => void;
  // When provided and a profile is saved, the result step offers to clear it.
  onClear?: () => void;
}) {
  // answers[i] = points chosen for QUESTIONS[i], or undefined if unanswered.
  // Persisted so retaking (or simply reopening) remembers your prior answers and
  // the result they produced — the questionnaire is your saved risk tolerance,
  // not a one-shot wizard. Normalised to the current question count in case the
  // question set changed since the answers were saved.
  const [answers, setAnswers] = usePersistentState<(number | undefined)[]>(
    'mon.riskAnswers', QUESTIONS.map(() => undefined),
  );
  const total = QUESTIONS.length;
  const answered = answers.some(a => a !== undefined);
  // Reopen straight to the result when a profile was already set (and there are
  // saved answers to derive it from), so the saved risk tolerance is shown rather
  // than restarting from question 1.
  const [step, setStep] = useState(() => (initialProfile && answered ? total : 0));
  const onResult = step >= total;

  const score = answers.reduce<number>((s, p) => s + (p ?? 0), 0);
  const profile: RiskProfile = scoreToProfile(score);
  // Position on the 0–100 risk scale, for the result meter.
  const meter = ((score - MIN_SCORE) / (MAX_SCORE - MIN_SCORE)) * 100;

  // The auto-advance timer. While it's pending, further answer clicks are ignored
  // (a fast double-click must not skip a question), and any other navigation cancels
  // it (Back/Cancel/Skip/Retake within the delay must not still advance), as does
  // unmounting.
  const advanceTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const cancelAdvance = () => { if (advanceTimer.current) { clearTimeout(advanceTimer.current); advanceTimer.current = null; } };
  useEffect(() => cancelAdvance, []);
  // Esc closes; focus moves into the dialog so keyboard users start inside it, Tab
  // stays inside, the page behind holds still, and focus goes back on close.
  const close = () => { cancelAdvance(); onClose(); };
  const dialogRef = useModalDialog(true, close);
  const goTo = (next: number) => { cancelAdvance(); setStep(next); };

  function choose(points: number) {
    if (advanceTimer.current) return;
    const at = step;
    setAnswers(prev => { const next = [...prev]; next[at] = points; return next; });
    // Auto-advance to the next question (or the result) — to an absolute step, so a
    // late timer can't compound with other navigation.
    advanceTimer.current = setTimeout(() => { advanceTimer.current = null; setStep(at + 1); }, 160);
  }

  const q = QUESTIONS[step];
  const progress = onResult ? 100 : (step / total) * 100;

  return createPortal(
    <div {...backdropProps(close)}
      style={{ position: 'fixed', inset: 0, background: 'var(--scrim)', zIndex: 4300, display: 'flex', alignItems: 'center', justifyContent: 'center', padding: 20 }}>
      <div ref={dialogRef} role="dialog" aria-modal="true" aria-labelledby="risk-q-title" tabIndex={-1} onClick={e => e.stopPropagation()}
        style={{ outline: 'none', background: 'var(--surface)', border: '1px solid var(--border)', borderRadius: 14, width: 'min(520px, 95vw)', maxHeight: '90vh', overflowY: 'auto', boxShadow: 'var(--shadow-modal)', padding: 24 }}>

        {/* Header + progress */}
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'baseline', marginBottom: 12 }}>
          <h3 id="risk-q-title" style={{ fontSize: 16, fontWeight: 700 }}>Risk tolerance</h3>
          <span style={{ display: 'flex', alignItems: 'center', gap: 12 }}>
            <span style={{ fontSize: 12, color: 'var(--muted)' }}>
              {onResult ? 'Your result' : `Question ${step + 1} of ${total}`}
            </span>
            <DialogCloseButton onClick={close} style={{ alignSelf: 'center', marginTop: -8 }} />
          </span>
        </div>
        <div style={{ height: 6, background: 'var(--bg)', borderRadius: 3, overflow: 'hidden', marginBottom: 22 }}>
          <div style={{ width: `${progress}%`, height: '100%', background: 'var(--accent)', transition: 'width .2s ease' }} />
        </div>

        {!onResult ? (
          <>
            <p style={{ fontSize: 16, fontWeight: 600, lineHeight: 1.4, marginBottom: q.help ? 6 : 16 }}>{q.prompt}</p>
            {q.help && <p style={{ fontSize: 12.5, color: 'var(--muted)', marginBottom: 16, lineHeight: 1.5 }}>{q.help}</p>}
            <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
              {q.options.map(opt => {
                const on = answers[step] === opt.points;
                return (
                  <button key={opt.label} aria-pressed={on} onClick={() => choose(opt.points)}
                    style={{
                      textAlign: 'left', padding: '12px 14px', borderRadius: 10, fontSize: 13.5, lineHeight: 1.4,
                      border: `1px solid ${on ? 'var(--accent)' : 'var(--border)'}`,
                      background: on ? 'var(--accent-dim)' : 'var(--bg)',
                      color: 'var(--text)', cursor: 'pointer',
                    }}>
                    {opt.label}
                  </button>
                );
              })}
            </div>
            <div style={{ display: 'flex', justifyContent: 'space-between', marginTop: 20 }}>
              <button className="btn-ghost" onClick={() => (step === 0 ? (cancelAdvance(), onClose()) : goTo(step - 1))} style={{ fontSize: 13, padding: '8px 14px' }}>
                {step === 0 ? 'Cancel' : '← Back'}
              </button>
              <button className="btn-ghost" disabled={answers[step] === undefined} onClick={() => goTo(step + 1)} style={{ fontSize: 13, padding: '8px 14px' }}>
                Next →
              </button>
            </div>
          </>
        ) : (
          <>
            <p style={{ fontSize: 13, color: 'var(--muted)', marginBottom: 6 }}>Based on your answers, your risk profile is</p>
            <h2 style={{ fontSize: 24, fontWeight: 700, letterSpacing: '-0.4px', marginBottom: 8 }}>{profile.name}</h2>
            <p style={{ fontSize: 13.5, color: 'var(--muted)', lineHeight: 1.55, marginBottom: 18 }}>{profile.blurb}</p>

            {/* Conservative → Aggressive position meter */}
            <div style={{ marginBottom: 22 }}>
              <div style={{ height: 8, borderRadius: 4, background: 'linear-gradient(90deg, var(--green), var(--amber), var(--red))', position: 'relative' }}>
                <div style={{ position: 'absolute', top: -3, left: `calc(${Math.max(0, Math.min(100, meter))}% - 7px)`, width: 14, height: 14, borderRadius: '50%', background: '#fff', border: '2px solid var(--bg)', boxShadow: '0 1px 4px rgba(0,0,0,0.5)' }} />
              </div>
              <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: 11, color: 'var(--muted)', marginTop: 6 }}>
                <span>Conservative</span><span>Aggressive</span>
              </div>
            </div>

            <p style={{ fontSize: 12, color: 'var(--muted)', textTransform: 'uppercase', letterSpacing: 0.5, marginBottom: 4 }}>Recommended allocation</p>
            <p style={{ fontSize: 11, color: 'var(--muted)', marginBottom: 10 }}>Illustrative, not financial advice.</p>
            <div style={{ display: 'flex', flexDirection: 'column', gap: 7, marginBottom: 22 }}>
              {ASSET_CLASS_META.filter(m => profile.model[m.key] > 0).map(m => {
                const pct = profile.model[m.key];
                return (
                  <div key={m.key} style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
                    <span style={{ width: 120, fontSize: 12.5, flexShrink: 0 }}>{m.label}</span>
                    <div style={{ flex: 1, height: 10, background: 'var(--bg)', borderRadius: 5, overflow: 'hidden' }}>
                      <div style={{ width: `${pct}%`, height: '100%', background: m.color }} />
                    </div>
                    <span style={{ width: 38, textAlign: 'right', fontSize: 12.5, color: 'var(--muted)', flexShrink: 0 }}>{pct}%</span>
                  </div>
                );
              })}
            </div>

            <div style={{ display: 'flex', gap: 8, justifyContent: 'space-between' }}>
              <div style={{ display: 'flex', gap: 8 }}>
                <button className="btn-ghost" onClick={() => goTo(0)} style={{ fontSize: 13, padding: '8px 14px' }}>↺ Retake</button>
                {onClear && initialProfile && (
                  <button className="btn-ghost" onClick={() => { cancelAdvance(); setAnswers(QUESTIONS.map(() => undefined)); onClear(); onClose(); }}
                    title="Remove your saved risk profile and answers" style={{ fontSize: 13, padding: '8px 14px' }}>Clear profile</button>
                )}
              </div>
              <button className="btn-primary" onClick={() => { onApply(profile.id); onClose(); }} style={{ fontSize: 13, padding: '8px 16px' }}>
                {initialProfile === profile.id ? 'Keep this profile' : 'Use this profile'}
              </button>
            </div>
          </>
        )}
      </div>
    </div>,
    document.body,
  );
}
