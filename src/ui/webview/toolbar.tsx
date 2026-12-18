/*
 * Copyright 2026 Enrique Pascalin <enrique.pascalin@proton.me>
 * SPDX-License-Identifier: Apache-2.0
 */

import type { ConfigOptionView } from '../protocol';
import type { AppHandlers } from './handlers';
import { ConfigSelect } from './config-select';

interface ToolbarProps {
  readonly config: readonly ConfigOptionView[];
  readonly autoApprove: boolean;
  readonly handlers: AppHandlers;
}

export function Toolbar({ config, autoApprove, handlers }: ToolbarProps) {
  return (
    <div class="toolbar">
      {config.length > 0 ? (
        <div class="toolbar-configs">
          {config.map(option => (
            <ConfigSelect key={option.id} option={option} onChange={handlers.setConfig} />
          ))}
        </div>
      ) : null}
      <div class="toolbar-actions" role="toolbar" aria-label="Chat actions">
        <button type="button" onClick={handlers.pickFiles} title="Attach files">
          Attach
        </button>
        <button type="button" onClick={handlers.showSessions} title="Browse sessions">
          History
        </button>
        <button type="button" onClick={handlers.rename} title="Rename this session">
          Rename
        </button>
        <button
          type="button"
          onClick={handlers.togglePermissions}
          aria-pressed={autoApprove}
          title={autoApprove ? 'Approving tools automatically' : 'Asking before tools run'}
        >
          {autoApprove ? 'Auto perms' : 'Ask perms'}
        </button>
        <button type="button" onClick={handlers.compact} title="Compact the context window">
          Compact
        </button>
        <button type="button" onClick={handlers.export} title="Export the conversation">
          Export
        </button>
        <button type="button" onClick={handlers.newTab} title="Open a new chat tab">
          New tab
        </button>
      </div>
    </div>
  );
}
