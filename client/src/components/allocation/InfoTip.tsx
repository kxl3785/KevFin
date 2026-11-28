import { FitTip } from '../forecast/FitTip.tsx';

// The small "i" button used on the Investments page, the Budget rules and the
// Performance chart. It is the app's one tip (components/forecast/FitTip.tsx):
// same circle, same pop-up, opens on hover, focus, click and tap, closes on
// Escape or a press elsewhere. This wrapper only keeps the callers' naming.
//
// Either pass `text` (a plain string) or children. `label` names what the tip
// explains ("More about …"); without it the button is simply "More info".
export default function InfoTip({ label, text, children, width = 260 }: {
  label?: string;
  text?: string;
  children?: React.ReactNode;
  width?: number;
}) {
  return (
    <FitTip label={label ? `More about ${label}` : 'More info'} text={text} width={width}>
      {children}
    </FitTip>
  );
}
