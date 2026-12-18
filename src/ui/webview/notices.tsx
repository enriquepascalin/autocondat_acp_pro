/*
 * Copyright 2026 Enrique Pascalin <enrique.pascalin@proton.me>
 * SPDX-License-Identifier: Apache-2.0
 */

import type { NoticeView } from './state';

interface NoticeListProps {
  readonly notices: readonly NoticeView[];
}

export function NoticeList({ notices }: NoticeListProps) {
  if (notices.length === 0) {
    return null;
  }

  return (
    <ul class="notices" aria-label="Notifications">
      {notices.map(notice => (
        <li
          key={notice.id}
          class={`notice notice-${notice.level}`}
          role={notice.level === 'error' ? 'alert' : 'status'}
        >
          {notice.text}
        </li>
      ))}
    </ul>
  );
}
