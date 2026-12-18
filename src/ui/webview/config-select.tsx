/*
 * Copyright 2026 Enrique Pascalin <enrique.pascalin@proton.me>
 * SPDX-License-Identifier: Apache-2.0
 */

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

  // Only ever offer values the agent advertised. A `currentValue` that is not
  // in the list is stale/foreign (e.g. `opencode/x` vs `opencode-go/x`); showing
  // it invites the user to send a value the agent will reject.
  return (
    <label class="config-option">
      <span class="config-label" title={option.category ?? option.name}>
        {label}
      </span>
      <select
        class="config-select"
        value={hasCurrent ? option.currentValue ?? '' : ''}
        aria-label={label}
        onChange={event => {
          const value = event.currentTarget.value;
          if (value.length > 0) {
            onChange(option.id, value);
          }
        }}
      >
        {!hasCurrent ? (
          <option value="" disabled>
            {option.currentValue === null ? 'Default' : `Unknown: ${option.currentValue}`}
          </option>
        ) : null}
        {option.values.map(candidate => (
          <option key={candidate.value} value={candidate.value} title={candidate.value}>
            {candidate.name}
          </option>
        ))}
      </select>
    </label>
  );
}
