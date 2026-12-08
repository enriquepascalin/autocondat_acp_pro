import { useEffect, useRef, useState } from 'preact/hooks';
import type { AttachmentView, ConfigOptionView } from '../protocol';
import type { AppHandlers } from './handlers';
import { AttachmentChips } from './attachments';
import { Toolbar } from './toolbar';

const MAX_TEXTAREA_HEIGHT = 180;

interface ComposerProps {
  readonly busy: boolean;
  readonly autoApprove: boolean;
  readonly config: readonly ConfigOptionView[];
  readonly attachments: readonly AttachmentView[];
  readonly handlers: AppHandlers;
}

export function Composer({ busy, autoApprove, config, attachments, handlers }: ComposerProps) {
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
      <textarea
        ref={textareaRef}
        class="composer-input"
        value={draft}
        rows={2}
        placeholder="Message the agent"
        aria-label="Message"
        aria-multiline="true"
        onInput={event => {
          setDraft(event.currentTarget.value);
        }}
      />
      <div class="composer-actions">
        <span class="composer-hint">Enter adds a newline. Send submits.</span>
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
