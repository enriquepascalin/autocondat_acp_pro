/*
 * Copyright 2026 Enrique Pascalin <enrique.pascalin@proton.me>
 * SPDX-License-Identifier: Apache-2.0
 */

import type { SessionId, TabId } from './ids';
import type { SessionNotification } from './notification';

/** Receives session notifications for exactly one tab. */
export interface TabSink {
  deliver(notification: SessionNotification): void;
}

/**
 * A chat tab bound to one agent session.
 *
 * Draft text and attachments belong to the tab (a UI concern); the session
 * itself is shared and outlives any single tab.
 */
export interface TabBinding {
  readonly id: TabId;
  readonly sessionId: SessionId;
  readonly sink: TabSink;
}
