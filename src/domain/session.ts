import type { SessionId } from './ids';

/** A model / effort / mode option advertised by the agent (`configOptions`). */
export interface ConfigOption {
  readonly id: string;
  readonly name: string;
  readonly category: string | null;
  readonly currentValue: string | null;
  readonly values: readonly { readonly value: string; readonly name: string }[];
}

export type SessionStatus = 'idle' | 'prompting' | 'replaying' | 'failed';

/**
 * Everything the client knows about one agent session.
 *
 * `customTitle` is user-owned and wins over the agent's generated title; the
 * agent is allowed to rename itself (`session_info_update`) without ever
 * overwriting a name the user chose.
 */
export interface SessionState {
  readonly id: SessionId;
  readonly agentName: string;
  readonly cwd: string;
  readonly title: string | null;
  readonly customTitle: string | null;
  readonly config: readonly ConfigOption[];
  readonly status: SessionStatus;
}

export const displayTitle = (session: SessionState): string =>
  session.customTitle?.trim() || session.title?.trim() || session.id.slice(0, 12);
