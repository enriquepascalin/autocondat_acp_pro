import type {
  AttachmentView,
  ChatMessageView,
  HostMessage,
  SessionView,
  ToolCallView,
} from '../protocol';

export type NoticeLevel = 'info' | 'warn' | 'error';

export interface NoticeView {
  readonly id: string;
  readonly level: NoticeLevel;
  readonly text: string;
}

export interface UiState {
  readonly session: SessionView | null;
  readonly messages: readonly ChatMessageView[];
  readonly toolCalls: readonly ToolCallView[];
  readonly attachments: readonly AttachmentView[];
  readonly autoApprove: boolean;
  readonly busy: boolean;
  readonly notices: readonly NoticeView[];
}

export const initialUiState: UiState = {
  session: null,
  messages: [],
  toolCalls: [],
  attachments: [],
  autoApprove: false,
  busy: false,
  notices: [],
};

const MAX_NOTICES = 5;

let noticeCounter = 0;

function upsertMessage(
  messages: readonly ChatMessageView[],
  next: ChatMessageView,
): readonly ChatMessageView[] {
  if (messages.every(message => message.id !== next.id)) {
    return [...messages, next];
  }
  return messages.map(message => (message.id === next.id ? next : message));
}

function upsertToolCall(
  calls: readonly ToolCallView[],
  next: ToolCallView,
): readonly ToolCallView[] {
  if (calls.every(call => call.id !== next.id)) {
    return [...calls, next];
  }
  return calls.map(call => (call.id === next.id ? next : call));
}

function appendNotice(state: UiState, level: NoticeLevel, text: string): UiState {
  noticeCounter += 1;
  const notice: NoticeView = { id: `notice-${noticeCounter}`, level, text };
  return { ...state, notices: [...state.notices, notice].slice(-MAX_NOTICES) };
}

/** Reducer for host messages. Only mutation: the notice id counter. */
export function reduce(state: UiState, message: HostMessage): UiState {
  switch (message.type) {
    case 'boot':
      return { ...state, autoApprove: message.autoApprove };

    case 'session':
      return {
        ...state,
        session: message.session,
        toolCalls: message.session === null ? [] : state.toolCalls,
      };

    case 'history':
      return { ...state, messages: message.messages };

    case 'messageAppend':
      return { ...state, messages: upsertMessage(state.messages, message.message) };

    case 'messageDelta': {
      const existing = state.messages.find(item => item.id === message.id);
      if (existing === undefined) {
        return {
          ...state,
          messages: [
            ...state.messages,
            { id: message.id, role: 'assistant', text: message.text, streaming: true },
          ],
        };
      }
      return {
        ...state,
        messages: state.messages.map(item =>
          item.id === message.id
            ? { ...item, text: item.text + message.text, streaming: true }
            : item,
        ),
      };
    }

    case 'messageEnd': {
      const existing = state.messages.find(item => item.id === message.id);
      if (existing === undefined) {
        return {
          ...state,
          messages: [
            ...state.messages,
            { id: message.id, role: 'assistant', text: message.text, streaming: false },
          ],
        };
      }
      const text = message.text.length > 0 ? message.text : existing.text;
      return {
        ...state,
        messages: state.messages.map(item =>
          item.id === message.id ? { ...item, text, streaming: false } : item,
        ),
      };
    }

    case 'toolCall':
      return { ...state, toolCalls: upsertToolCall(state.toolCalls, message.call) };

    case 'attachments':
      return { ...state, attachments: message.attachments };

    case 'permissions':
      return { ...state, autoApprove: message.autoApprove };

    case 'busy':
      return { ...state, busy: message.busy };

    case 'notice':
      return appendNotice(state, message.level, message.text);

    case 'sessions':
      return state;

    default:
      return state;
  }
}
