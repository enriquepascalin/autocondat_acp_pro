import type { ToolCallStatus, ToolCallView } from '../protocol';

const STATUS_LABEL: Record<ToolCallStatus, string> = {
  pending: 'Pending',
  running: 'Running',
  completed: 'Completed',
  failed: 'Failed',
};

const STATUS_GLYPH: Record<ToolCallStatus, string> = {
  pending: '○',
  running: '◐',
  completed: '✓',
  failed: '✕',
};

interface ToolCallListProps {
  readonly calls: readonly ToolCallView[];
  readonly onOpenLocation: (path: string, line?: number) => void;
}

export function ToolCallList({ calls, onOpenLocation }: ToolCallListProps) {
  if (calls.length === 0) {
    return null;
  }

  return (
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
          {call.locations.map((location, index) => {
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
  );
}
