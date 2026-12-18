/*
 * Copyright 2026 Enrique Pascalin <enrique.pascalin@proton.me>
 * SPDX-License-Identifier: Apache-2.0
 */

import { useEffect, useRef, useState } from 'preact/hooks';
import type { AgentCommandView, AttachmentView, ConfigOptionView } from '../protocol';
import type { AppHandlers } from './handlers';
import { AttachmentChips } from './attachments';
import { Toolbar } from './toolbar';

const MAX_TEXTAREA_HEIGHT = 180;

interface ComposerProps {
  readonly busy: boolean;
  readonly autoApprove: boolean;
  readonly config: readonly ConfigOptionView[];
  readonly attachments: readonly AttachmentView[];
  readonly commands: readonly AgentCommandView[];
  readonly handlers: AppHandlers;
}

export function Composer({ busy, autoApprove, config, attachments, commands, handlers }: ComposerProps) {
  const [draft, setDraft] = useState('');
  const textareaRef = useRef<HTMLTextAreaElement | null>(null);

  useEffect(() => {
    const textarea = textareaRef.current;
    if (textarea === null) {
      return;
    }
    textarea.style.height = 'auto';
    textarea.style.height = `${Math.min(textarea.scrollHeight, MAX_TEXTAREA_HEIGHT)}px`;
  }, [draft]);

  const canSend = !busy && draft.trim().length > 0;

  const slashActive = draft.startsWith('/') && !draft.includes(' ');
  const slashQuery = slashActive ? draft.slice(1).toLowerCase() : '';
  const slashMatches = slashActive
    ? commands.filter(command => command.name.toLowerCase().startsWith(slashQuery)).slice(0, 8)
    : [];

  const applyCommand = (command: AgentCommandView): void => {
    setDraft(`/${command.name} `);
    textareaRef.current?.focus();
  };

  const send = (): void => {
    const text = draft.trim();
    if (busy || text.length === 0) {
      return;
    }
    handlers.send(text);
    setDraft('');
  };

  return (
    <div class={`composer${busy ? ' is-busy' : ''}`} aria-busy={busy}>
      <Toolbar config={config} autoApprove={autoApprove} handlers={handlers} />
      <AttachmentChips attachments={attachments} onRemove={handlers.removeAttachment} />

      {slashMatches.length > 0 ? (
        <ul class="slash-popup" role="listbox" aria-label="Commands">
          {slashMatches.map(command => (
            <li key={command.name}>
              <button
                type="button"
                role="option"
                onClick={() => applyCommand(command)}
              >
                <span class="slash-name">/{command.name}</span>
                {command.description ? <span class="slash-desc">{command.description}</span> : null}
              </button>
            </li>
          ))}
        </ul>
      ) : null}

      <textarea
        ref={textareaRef}
        class="composer-input"
        value={draft}
        rows={2}
        placeholder="Message the agent, or / for commands"
        aria-label="Message"
        aria-multiline="true"
        onInput={event => {
          setDraft(event.currentTarget.value);
        }}
        onKeyDown={event => {
          if (event.key === 'Tab' && slashMatches.length > 0) {
            event.preventDefault();
            applyCommand(slashMatches[0]!);
          }
        }}
      />
      <div class="composer-actions">
        <span class="composer-hint">Enter adds a newline. Send submits.</span>
        <button type="button" class="secondary" onClick={handlers.export} title="Export the conversation">
          Export
        </button>
        {busy ? (
          <button type="button" class="primary" onClick={handlers.cancel}>
            Stop
          </button>
        ) : (
          <button type="button" class="primary" disabled={!canSend} onClick={send}>
            Send
          </button>
        )}
      </div>
    </div>
  );
}
