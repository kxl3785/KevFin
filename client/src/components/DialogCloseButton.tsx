// The ✕ in a dialog's top-right corner, as Setup, help and Import draw it.
export default function DialogCloseButton({ onClick, disabled, style }: {
  onClick: () => void;
  disabled?: boolean;
  style?: React.CSSProperties;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      disabled={disabled}
      aria-label="Close"
      style={{ background: 'transparent', color: 'var(--muted)', fontSize: 22, lineHeight: 1, padding: 0, cursor: disabled ? 'default' : 'pointer', width: 32, height: 32, display: 'grid', placeItems: 'center', borderRadius: 8, flex: 'none', marginTop: -4, marginRight: -6, ...style }}
    >×</button>
  );
}
