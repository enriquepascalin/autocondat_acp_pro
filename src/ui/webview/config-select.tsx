import type { ConfigOptionView } from '../protocol';

interface ConfigSelectProps {
  readonly option: ConfigOptionView;
  readonly onChange: (configId: string, value: string) => void;
}

export function ConfigSelect({ option, onChange }: ConfigSelectProps) {
  const label = option.name.trim().length > 0 ? option.name : (option.category ?? option.id);
  const hasCurrent =
    option.currentValue !== null &&
    option.values.some(candidate => candidate.value === option.currentValue);

  return (
    <label class="config-option">
      <span class="config-label" title={option.category ?? option.name}>
        {label}
      </span>
      <select
        class="config-select"
        value={option.currentValue ?? ''}
        aria-label={label}
        onChange={event => {
          const value = event.currentTarget.value;
          if (value.length > 0) {
            onChange(option.id, value);
          }
        }}
      >
        {option.currentValue === null ? <option value="">Default</option> : null}
        {option.currentValue !== null && !hasCurrent ? (
          <option value={option.currentValue}>{option.currentValue}</option>
        ) : null}
        {option.values.map(candidate => (
          <option key={candidate.value} value={candidate.value}>
            {candidate.name}
          </option>
        ))}
      </select>
    </label>
  );
}
