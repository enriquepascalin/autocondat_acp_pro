/*
 * Copyright 2026 Enrique Pascalin <enrique.pascalin@proton.me>
 * SPDX-License-Identifier: Apache-2.0
 */

import type { SessionId } from './ids';

/**
 * Transport-agnostic view of an ACP `session/update` notification.
 *
 * The domain deliberately does not import the ACP SDK: routing decisions must
 * be testable without spawning a process or knowing the protocol shape.
 */
export interface SessionNotification {
  readonly sessionId: SessionId;
  readonly kind: string;
  readonly payload: unknown;
}
