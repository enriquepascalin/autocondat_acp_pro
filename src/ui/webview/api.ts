import type { HostMessage, WebviewMessage } from '../protocol';

/**
 * The slice of the VS Code webview API the chat UI relies on.
 *
 * Kept as a narrow interface so the app can be rendered in tests with a fake
 * implementation instead of the real `acquireVsCodeApi` object.
 */
export interface WebviewApi {
  postMessage(msg: WebviewMessage): void;
  getState(): unknown;
  setState(state: unknown): void;
}

/**
 * Source of host -> webview messages. In production this is the window
 * `message` event; tests can hand the app any implementation.
 */
export interface HostMessageSource {
  subscribe(listener: (message: HostMessage) => void): () => void;
}

declare global {
  function acquireVsCodeApi(): WebviewApi;
}

const HOST_MESSAGE_TYPES: ReadonlySet<string> = new Set<HostMessage['type']>([
  'boot',
  'session',
  'sessions',
  'history',
  'messageAppend',
  'messageDelta',
  'messageEnd',
  'toolCall',
  'attachments',
  'permissions',
  'busy',
  'notice',
]);

/**
 * Structural check at the untrusted window boundary. Only the discriminant is
 * verified; the protocol guarantees the shape for a known `type`.
 */
export function isHostMessage(value: unknown): value is HostMessage {
  if (typeof value !== 'object' || value === null) {
    return false;
  }
  const type: unknown = (value as { readonly type?: unknown }).type;
  return typeof type === 'string' && HOST_MESSAGE_TYPES.has(type);
}

export function createHostMessageSource(target: Window): HostMessageSource {
  return {
    subscribe(listener: (message: HostMessage) => void): () => void {
      const onMessage = (event: MessageEvent<unknown>): void => {
        if (isHostMessage(event.data)) {
          listener(event.data);
        }
      };
      target.addEventListener('message', onMessage);
      return () => {
        target.removeEventListener('message', onMessage);
      };
    },
  };
}
