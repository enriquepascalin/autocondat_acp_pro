/*
 * Copyright 2026 Enrique Pascalin <enrique.pascalin@proton.me>
 * SPDX-License-Identifier: Apache-2.0
 */

/**
 * Transient state shown only while a tab is being bound to its session.
 * A tab is never born without a session, so this has no actions: it exists
 * for the sub-second window before the first `session` message arrives.
 */
export function EmptyState() {
  return (
    <div class="empty-state">
      <p class="empty-title">Connecting…</p>
      <p class="empty-body">Binding this tab to a session.</p>
    </div>
  );
}
