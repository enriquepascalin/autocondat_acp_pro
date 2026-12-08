import { useEffect, useRef, useState } from 'preact/hooks';
import type { HostMessageSource, WebviewApi } from './api';
import { Composer } from './composer';
import { EmptyState } from './empty-state';
import type { AppHandlers } from './handlers';
import { MessageList } from './message-list';
import { NoticeList } from './notices';
import { initialUiState, reduce, type UiState } from './state';
import { ToolCallList } from './tool-calls';

interface AppProps {
  readonly api: WebviewApi;
  readonly source: HostMessageSource;
}

const STICK_THRESHOLD = 48;

export function App({ api, source }: AppProps) {
  const [state, setState] = useState<UiState>(initialUiState);
  const scrollRef = useRef<HTMLDivElement | null>(null);
  const stickToBottom = useRef(true);

  useEffect(
    () => source.subscribe(message => setState(current => reduce(current, message))),
    [source],
  );

  useEffect(() => {
    const scroller = scrollRef.current;
    if (scroller !== null && stickToBottom.current) {
      scroller.scrollTop = scroller.scrollHeight;
    }
  }, [state.messages, state.toolCalls]);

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
  };

  const handleScroll = (): void => {
    const scroller = scrollRef.current;
    if (scroller === null) {
      return;
    }
    const distance = scroller.scrollHeight - scroller.scrollTop - scroller.clientHeight;
    stickToBottom.current = distance < STICK_THRESHOLD;
  };

  const session = state.session;
  const title =
    session === null ? 'ACP Client Pro' : session.title.length > 0 ? session.title : session.agentName;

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
            <MessageList messages={state.messages} />
            <ToolCallList calls={state.toolCalls} onOpenLocation={handlers.openLocation} />
          </div>
        )}
      </main>

      <NoticeList notices={state.notices} />

      {session === null ? null : (
        <Composer
          busy={state.busy}
          autoApprove={state.autoApprove}
          config={session.config}
          attachments={state.attachments}
          handlers={handlers}
        />
      )}
    </div>
  );
}
