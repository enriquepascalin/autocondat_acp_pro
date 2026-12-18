/*
 * Copyright 2026 Enrique Pascalin <enrique.pascalin@proton.me>
 * SPDX-License-Identifier: Apache-2.0
 */

import { useEffect, useRef, useState } from 'preact/hooks';
import type { HostMessageSource, WebviewApi } from './api';
import { Composer } from './composer';
import { EmptyState } from './empty-state';
import type { AppHandlers } from './handlers';
import { MessageList } from './message-list';
import { NoticeList } from './notices';
import { initialUiState, reduce, type UiState } from './state';
import { ThoughtList } from './thoughts';
import { ToolCallList } from './tool-calls';

interface AppProps {
  readonly api: WebviewApi;
  readonly source: HostMessageSource;
}

const STICK_THRESHOLD = 48;

const formatTokens = (count: number): string => {
  if (count >= 1_000_000) {
    return `${(count / 1_000_000).toFixed(1)}M`;
  }
  if (count >= 1_000) {
    return `${(count / 1_000).toFixed(1)}K`;
  }
  return String(count);
};

export function App({ api, source }: AppProps) {
  const [state, setState] = useState<UiState>(initialUiState);
  const [composerHeight, setComposerHeight] = useState(240);
  const scrollRef = useRef<HTMLDivElement | null>(null);
  const stickToBottom = useRef(true);
  const prevSessionRef = useRef<string | null>(null);
  const resizeRef = useRef<{ startY: number; startHeight: number } | null>(null);

  useEffect(
    () => source.subscribe(message => setState(current => reduce(current, message))),
    [source],
  );

  // A new session must always open at the end of the conversation.
  useEffect(() => {
    const sessionId = state.session?.sessionId ?? null;
    if (sessionId !== prevSessionRef.current) {
      prevSessionRef.current = sessionId;
      stickToBottom.current = true;
    }
  }, [state.session?.sessionId]);

  // Scroll to the bottom on content change, catching async renders (mermaid,
  // lazy images) with an extra frame and a delayed pass.
  useEffect(() => {
    const scroller = scrollRef.current;
    if (scroller === null || !stickToBottom.current) {
      return;
    }
    const scrollNow = (): void => {
      scroller.scrollTop = scroller.scrollHeight;
    };
    scrollNow();
    const frame = requestAnimationFrame(scrollNow);
    const timer = window.setTimeout(scrollNow, 300);
    return () => {
      cancelAnimationFrame(frame);
      window.clearTimeout(timer);
    };
  }, [state.messages, state.toolCalls]);

  const handleScroll = (): void => {
    const scroller = scrollRef.current;
    if (scroller === null) {
      return;
    }
    const distance = scroller.scrollHeight - scroller.scrollTop - scroller.clientHeight;
    stickToBottom.current = distance < STICK_THRESHOLD;
  };

  const handlers: AppHandlers = {
    send: text => api.postMessage({ type: 'send', text }),
    cancel: () => api.postMessage({ type: 'cancel' }),
    setConfig: (configId, value) => api.postMessage({ type: 'setConfig', configId, value }),
    pickFiles: () => api.postMessage({ type: 'pickFiles' }),
    removeAttachment: id => api.postMessage({ type: 'removeAttachment', id }),
    openLocation: (path, line) => {
      if (line === undefined) {
        api.postMessage({ type: 'openLocation', path });
        return;
      }
      api.postMessage({ type: 'openLocation', path, line });
    },
    showSessions: () => api.postMessage({ type: 'showSessions' }),
    rename: () => api.postMessage({ type: 'rename' }),
    togglePermissions: () => api.postMessage({ type: 'togglePermissions' }),
    newTab: () => api.postMessage({ type: 'newTab' }),
    compact: () => api.postMessage({ type: 'send', text: '/compact' }),
    export: () => api.postMessage({ type: 'export' }),
  };

  const session = state.session;
  const title =
    session === null ? 'ACP Client Pro' : session.title.length > 0 ? session.title : session.agentName;

  const usage = state.usage;
  const editor = state.editor;
  const usageText =
    usage !== null && usage.size > 0
      ? `${formatTokens(usage.used)} / ${formatTokens(usage.size)} (${Math.round((usage.used / usage.size) * 100)}%)${
          typeof usage.cost === 'number' ? ` · $${usage.cost.toFixed(3)}` : ''
        }`
      : null;
  const modelName = session?.config.find(option => option.category === 'model')?.currentValue ?? null;

  const startResize = (event: PointerEvent): void => {
    resizeRef.current = { startY: event.clientY, startHeight: composerHeight };
    event.currentTarget instanceof Element && event.currentTarget.setPointerCapture(event.pointerId);
  };
  const moveResize = (event: PointerEvent): void => {
    if (resizeRef.current === null) {
      return;
    }
    const delta = resizeRef.current.startY - event.clientY;
    const next = Math.max(110, Math.min(Math.round(window.innerHeight * 0.7), resizeRef.current.startHeight + delta));
    setComposerHeight(next);
  };
  const endResize = (): void => {
    resizeRef.current = null;
  };

  return (
    <div class="app">
      <header class="app-header">
        <div class="app-heading">
          <span class="app-title" title={title}>
            {title}
          </span>
          {session === null ? null : (
            <span class="app-detail" title={`${session.agentName} · ${session.cwd}`}>
              {session.agentName}
            </span>
          )}
        </div>
        <span class="app-status" role="status">
          {state.busy ? 'Agent working' : null}
        </span>
      </header>

      <main class="app-main" ref={scrollRef} onScroll={handleScroll}>
        {session === null ? (
          <EmptyState />
        ) : (
          <div class="conversation">
            {session.config.some(option => option.category === 'mode' && option.currentValue === 'plan') ? (
              <div class="plan-banner" role="note">Plan mode — the agent plans and reads but does not edit files.</div>
            ) : null}
            <MessageList messages={state.messages} />
            <ThoughtList thoughts={state.thoughts} />
            <ToolCallList calls={state.toolCalls} onOpenLocation={handlers.openLocation} />
          </div>
        )}
      </main>

      <NoticeList notices={state.notices} />

      {session === null ? null : (
        <div
          class="composer-resize"
          role="separator"
          aria-orientation="horizontal"
          aria-label="Resize the composer"
          title="Drag to resize the input area"
          onPointerDown={startResize}
          onPointerMove={moveResize}
          onPointerUp={endResize}
          onPointerCancel={endResize}
        />
      )}

      {session === null ? null : (
        <div class="composer-wrap" style={{ height: `${composerHeight}px` }}>
          <Composer
            busy={state.busy}
            autoApprove={state.autoApprove}
            config={session.config}
            attachments={state.attachments}
            commands={state.commands}
            handlers={handlers}
          />
        </div>
      )}

      <footer class="app-footer" role="status">
        <span class="footer-item" title={editor?.path ?? ''}>
          {editor !== null ? `${editor.openFiles} files · ${editor.path}#${editor.line}` : 'Ready'}
        </span>
        <span class="footer-spacer" />
        <span class="footer-item">
          {usageText !== null ? usageText : modelName !== null ? modelName : '—'}
        </span>
      </footer>
    </div>
  );
}
