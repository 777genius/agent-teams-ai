/** Shared presentation for option labels; callers own selection and submission. */
export const QuestionOptionContent = ({
  label,
  description,
  selected = false,
}: {
  label: string;
  description?: string;
  selected?: boolean;
}): React.JSX.Element => (
  <span className="min-w-0">
    <span
      className="text-xs font-medium"
      style={{ color: selected ? 'var(--color-positive-highlight-text)' : 'var(--color-text)' }}
    >
      {label}
    </span>
    {description && (
      <span className="mt-0.5 block text-[10px]" style={{ color: 'var(--color-text-muted)' }}>
        {description}
      </span>
    )}
  </span>
);
