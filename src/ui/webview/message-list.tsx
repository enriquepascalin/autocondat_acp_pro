import type { ChatMessageView } from '../protocol';
import { RichText } from './rich-text';

const ROLE_LABEL: Record<ChatMessageView['role'], string> = {
  user: 'You',
  assistant: 'Assistant',
  error: 'Error',
};

interface MessageListProps {
  readonly messages: readonly ChatMessageView[];
}

export function MessageList({ messages }: MessageListProps) {
  if (messages.length === 0) {
    return <p class="message-hint">No messages yet.</p>;
  }

  return (
    <div
      class="message-list"
      role="log"
      aria-live="polite"
      aria-relevant="additions"
      aria-label="Conversation"
    >
      {messages.map(message => (
        <article
          key={message.id}
          class={`message message-${message.role}${message.streaming === true ? ' is-streaming' : ''}`}
          aria-label={ROLE_LABEL[message.role]}
        >
          <div class="bubble">
            <RichText text={message.text} />
          </div>
        </article>
      ))}
    </div>
  );
}
