// The ✕ in a dialog's top-right corner: the shared .modal-close (index.css),
// used by every dialog on the one .modal shell.
export default function DialogCloseButton({ onClick, disabled, style }: {
  onClick: () => void;
  disabled?: boolean;
  style?: React.CSSProperties;
}) {
  return (
    <button
      type="button"
      aria-label="Close"
      className="modal-close"
      onClick={onClick}
      disabled={disabled}
      style={{ cursor: disabled ? 'default' : 'pointer', ...style }}
    >×</button>
  );
}
