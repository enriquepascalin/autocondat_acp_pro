/*
 * Copyright 2026 Enrique Pascalin <enrique.pascalin@proton.me>
 * SPDX-License-Identifier: Apache-2.0
 */

import type {
  AgentCommandView,
  AttachmentView,
  ChatMessageView,
  EditorStatusView,
  HostMessage,
  SessionView,
  ThoughtView,
  ToolCallView,
  UsageView,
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
  readonly usage: UsageView | null;
  readonly commands: readonly AgentCommandView[];
  readonly editor: EditorStatusView | null;
  readonly thoughts: readonly ThoughtView[];
  readonly notices: readonly NoticeView[];
}

export const initialUiState: UiState = {
  session: null,
  messages: [],
  toolCalls: [],
  attachments: [],
  autoApprove: false,
  busy: false,
  usage: null,
  commands: [],
  editor: null,
  thoughts: [],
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
      return { ...state, messages: message.messages, thoughts: [], toolCalls: [] };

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

    case 'thought': {
      const existing = state.thoughts.find(item => item.id === message.thought.id);
      if (existing === undefined) {
        return { ...state, thoughts: [...state.thoughts, message.thought] };
      }
      return {
        ...state,
        thoughts: state.thoughts.map(item =>
          item.id === message.thought.id ? message.thought : item,
        ),
      };
    }

    case 'attachments':
      return { ...state, attachments: message.attachments };

    case 'permissions':
      return { ...state, autoApprove: message.autoApprove };

    case 'busy':
      return message.busy
        ? { ...state, busy: true, thoughts: [], toolCalls: [] }
        : { ...state, busy: false };

    case 'notice':
      return appendNotice(state, message.level, message.text);

    case 'usage':
      return { ...state, usage: message.usage };

    case 'commands':
      return { ...state, commands: message.commands };

    case 'editorStatus':
      return { ...state, editor: message.status };

    case 'sessions':
      return state;

    default:
      return state;
  }
}
