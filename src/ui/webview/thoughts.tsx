/*
 * Copyright 2026 Enrique Pascalin <enrique.pascalin@proton.me>
 * SPDX-License-Identifier: Apache-2.0
 */

import type { ThoughtView } from '../protocol';

interface ThoughtListProps {
  readonly thoughts: readonly ThoughtView[];
}

/** Agent reasoning, collapsible per turn. */
export function ThoughtList({ thoughts }: ThoughtListProps) {
  if (thoughts.length === 0) {
    return null;
  }
  return (
    <div class="thoughts">
      {thoughts.map(thought => (
        <details key={thought.id} class="thought" open={thought.streaming}>
          <summary>{thought.streaming ? 'Thinking…' : 'Thought'}</summary>
          <div class="thought-body">{thought.text}</div>
        </details>
      ))}
    </div>
  );
}
