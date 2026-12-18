/*
 * Copyright 2026 Enrique Pascalin <enrique.pascalin@proton.me>
 * SPDX-License-Identifier: Apache-2.0
 */

import type { ToolCallStatus, ToolCallView } from '../protocol';

const STATUS_GLYPH: Record<ToolCallStatus, string> = {
  pending: '○',
  running: '◐',
  completed: '✓',
  failed: '✕',
};

const STATUS_LABEL: Record<ToolCallStatus, string> = {
  pending: 'Pending',
  running: 'Running',
  completed: 'Completed',
  failed: 'Failed',
};

type Category = 'commands' | 'edits' | 'reads' | 'other';

const CATEGORY_LABEL: Record<Category, string> = {
  commands: 'commands',
  edits: 'edits',
  reads: 'reads',
  other: 'tools',
};

const CATEGORY_SINGULAR: Record<Category, string> = {
  commands: 'command',
  edits: 'edit',
  reads: 'read',
  other: 'tool',
};

const categoryOf = (call: ToolCallView): Category => {
  const kind = (call.kind ?? call.title ?? '').toLowerCase();
  if (/(shell|bash|exec|command|run)/.test(kind)) {
    return 'commands';
  }
  if (/(edit|write|patch|update)/.test(kind)) {
    return 'edits';
  }
  if (/(read|grep|glob|list|find|cat)/.test(kind)) {
    return 'reads';
  }
  return 'other';
};

interface ToolCallListProps {
  readonly calls: readonly ToolCallView[];
  readonly onOpenLocation: (path: string, line?: number) => void;
}

/**
 * Tool calls collapse to a single live summary line — the shell's
 * "+10 commands, 1 edit, 8 thoughts" — and expand to the full list.
 */
export function ToolCallList({ calls, onOpenLocation }: ToolCallListProps) {
  if (calls.length === 0) {
    return null;
  }

  const counts = new Map<Category, number>();
  for (const call of calls) {
    const category = categoryOf(call);
    counts.set(category, (counts.get(category) ?? 0) + 1);
  }

  const parts = (['commands', 'edits', 'reads', 'other'] as const)
    .filter(category => counts.has(category))
    .map(category => {
      const count = counts.get(category)!;
      return `${count} ${count === 1 ? CATEGORY_SINGULAR[category] : CATEGORY_LABEL[category]}`;
    });
  const summary = parts.join(', ');

  return (
    <details class="tool-summary">
      <summary>
        <span class="tool-summary-count">
          ▸ +{summary || `${calls.length} tool call${calls.length === 1 ? '' : 's'}`}
        </span>
      </summary>
      <ul class="tool-calls" aria-label="Tool calls">
        {calls.map(call => (
          <li key={call.id} class="tool-call" data-status={call.status}>
            <span
              class="tool-status"
              data-status={call.status}
              role="img"
              aria-label={STATUS_LABEL[call.status]}
            >
              {STATUS_GLYPH[call.status]}
            </span>
            <span class="tool-title" title={call.title}>
              {call.title}
            </span>
            {(call.locations ?? []).map((location, index) => {
              const label =
                location.line === undefined ? location.path : `${location.path}:${location.line}`;
              return (
                <button
                  key={`${location.path}:${location.line ?? ''}:${index}`}
                  type="button"
                  class="location-chip"
                  title={label}
                  onClick={() => {
                    onOpenLocation(location.path, location.line);
                  }}
                >
                  {label}
                </button>
              );
            })}
          </li>
        ))}
      </ul>
    </details>
  );
}
