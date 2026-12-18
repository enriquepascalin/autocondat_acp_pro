/*
 * Copyright 2026 Enrique Pascalin <enrique.pascalin@proton.me>
 * SPDX-License-Identifier: Apache-2.0
 */

import type { AttachmentView } from '../protocol';

interface AttachmentChipsProps {
  readonly attachments: readonly AttachmentView[];
  readonly onRemove: (id: string) => void;
}

export function AttachmentChips({ attachments, onRemove }: AttachmentChipsProps) {
  if (attachments.length === 0) {
    return null;
  }

  return (
    <ul class="attachment-list" aria-label="Attachments">
      {attachments.map(attachment => (
        <li key={attachment.id} class="attachment-chip" data-kind={attachment.kind}>
          <span class="attachment-label" title={attachment.detail ?? attachment.label}>
            {attachment.label}
          </span>
          <button
            type="button"
            class="attachment-remove"
            aria-label={`Remove ${attachment.label}`}
            title={`Remove ${attachment.label}`}
            onClick={() => {
              onRemove(attachment.id);
            }}
          >
            <span aria-hidden="true">×</span>
          </button>
        </li>
      ))}
    </ul>
  );
}
