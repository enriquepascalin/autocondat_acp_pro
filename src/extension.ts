/*
 * Copyright 2026 Enrique Pascalin <enrique.pascalin@proton.me>
 * SPDX-License-Identifier: Apache-2.0
 */

import * as fs from 'fs';
import * as path from 'path';
import * as vscode from 'vscode';
import { SessionRegistry } from './application/session-registry';
import { SessionHost } from './application/session-host';
import { TabManager } from './application/tab-manager';
import { SessionsProvider } from './application/session-tree';
import type { ChatTab, TabCallbacks } from './application/tab';
import { spawnAcpTransport } from './adapters/acp/acp-transport';
import { buildEditorContext, EditorContextTracker, type ContextMode } from './adapters/vscode/editor-context';
import type { Logger } from './ports/agent-transport';

const config = () => vscode.workspace.getConfiguration('aacp');

const createLogger = (channel: vscode.OutputChannel): Logger => ({
  info: (message, data) => channel.appendLine(`[info] ${message}${data ? ` ${JSON.stringify(data)}` : ''}`),
  warn: (message, data) => channel.appendLine(`[warn] ${message}${data ? ` ${JSON.stringify(data)}` : ''}`),
  error: (message, error) =>
    channel.appendLine(`[error] ${message} ${error instanceof Error ? (error.stack ?? error.message) : String(error ?? '')}`),
});

const resolveAgentCommand = (configured: string): string => {
  if (configured && configured !== 'opencode') {
    return configured;
  }
  const home = process.env.HOME ?? '';
  for (const candidate of [`${home}/.opencode/bin/opencode`, `${home}/.local/bin/opencode`, '/usr/local/bin/opencode']) {
    try {
      if (fs.existsSync(candidate)) {
        return candidate;
      }
    } catch {
      // keep looking
    }
  }
  return configured || 'opencode';
};

const ARCHIVED_KEY = 'aacp.archived';

const loadArchived = (context: vscode.ExtensionContext): Set<string> =>
  new Set(context.workspaceState.get<string[]>(ARCHIVED_KEY) ?? []);

const saveArchived = async (context: vscode.ExtensionContext, archived: Set<string>): Promise<void> => {
  await context.workspaceState.update(ARCHIVED_KEY, [...archived]);
};

const workspaceCwd = (): string =>
  vscode.workspace.workspaceFolders?.[0]?.uri.fsPath ?? process.env.HOME ?? process.cwd();

async function pickFiles(): Promise<readonly vscode.Uri[]> {
  const root = vscode.workspace.workspaceFolders?.[0]?.uri;
  const computer = vscode.Uri.file(fs.existsSync('/mnt/c') ? '/mnt/c' : process.env.HOME ?? '/');

  const choice = await vscode.window.showQuickPick(
    [
      { label: '$(file-directory) From this project…', id: 'project', description: 'Files inside the workspace' },
      { label: '$(device-desktop) From your computer…', id: 'machine', description: 'Any file, including Windows drives' },
      { label: '$(edit) Type a path…', id: 'path', description: '/mnt/c/Users/… or ~/…' },
    ],
    { title: 'Attach files', placeHolder: 'Where is the file?' },
  );
  if (!choice) {
    return [];
  }

  if (choice.id === 'path') {
    const input = await vscode.window.showInputBox({
      title: 'Attach by path',
      prompt: 'Absolute, ~/…, or workspace-relative',
      placeHolder: '/mnt/c/Users/erpar/Downloads/spec.pdf',
    });
    if (!input) {
      return [];
    }
    const expanded = input.replace(/^~(?=$|\/)/, process.env.HOME ?? '~');
    const resolved = path.isAbsolute(expanded) ? expanded : path.join(workspaceCwd(), expanded);
    return [vscode.Uri.file(resolved)];
  }

  const defaultUri = choice.id === 'machine' ? computer : root;
  const picked = await vscode.window.showOpenDialog({
    canSelectMany: true,
    canSelectFiles: true,
    canSelectFolders: false,
    ...(defaultUri ? { defaultUri } : {}),
    openLabel: 'Attach',
    title: choice.id === 'machine' ? 'Attach files from your computer' : 'Attach project files',
  });
  return picked ?? [];
}

export async function activate(context: vscode.ExtensionContext): Promise<void> {
  const channel = vscode.window.createOutputChannel('ACP Client Pro');
  context.subscriptions.push(channel);
  const logger = createLogger(channel);
  logger.info('activating', { version: context.extension.packageJSON.version });

  const registry = new SessionRegistry();
  const transport = spawnAcpTransport(
    {
      command: resolveAgentCommand(config().get<string>('agentCommand', 'opencode')),
      args: config().get<string[]>('agentArgs', ['acp']),
      cwd: workspaceCwd(),
    },
    logger,
  );

  const host = new SessionHost({
    registry,
    transport,
    logger,
    autoApprove: () => config().get<boolean>('autoApprovePermissions', true),
  });

  const tracker = new EditorContextTracker();
  context.subscriptions.push(tracker);

  const editorStatusFor = (): { path: string; line: number; openFiles: number } | null => {
    const snapshot = tracker.current();
    if (snapshot === undefined) {
      return null;
    }
    const relative = vscode.workspace.asRelativePath(snapshot.uri.fsPath, false);
    const openFiles = vscode.window.visibleTextEditors.filter(editor => editor.document.uri.scheme === 'file').length;
    return { path: relative || snapshot.uri.fsPath, line: snapshot.line, openFiles };
  };

  const editorContext = () =>
    buildEditorContext(tracker.current(), {
      mode: config().get<ContextMode>('editorContext', 'auto'),
      maxFiles: 5,
    });

  let tabs: TabManager;
  const providers: SessionsProvider[] = [];

  const status = vscode.window.createStatusBarItem(vscode.StatusBarAlignment.Right, 100);
  status.text = '$(comment-discussion) ACP Pro';
  status.command = 'aacp.openTab';
  status.show();
  context.subscriptions.push(status);

  const refreshTrees = (): void => {
    for (const provider of providers) {
      provider.refresh();
    }
  };

  const pushEditorStatus = (): void => {
    const status = editorStatusFor();
    for (const tab of tabs.list()) {
      tab.setEditorStatus(status);
    }
  };
  context.subscriptions.push(tracker.onChange(pushEditorStatus));

  const newTab = async (): Promise<void> => {
    await tabs.openWithNewSession();
    refreshTrees();
  };

  const attachTo = async (tab: ChatTab): Promise<void> => {
    const uris = await pickFiles();
    if (uris.length > 0) {
      await tabs.attachFiles(tab, uris);
    }
  };

  const openSessionById = async (sessionId: string): Promise<void> => {
    await tabs.openSession(sessionId);
    refreshTrees();
  };

  const showSessions = async (tab: ChatTab): Promise<void> => {
    const sessions = await host.listSessions(workspaceCwd());
    if (sessions.length === 0) {
      void vscode.window.showInformationMessage('ACP Pro: the agent reported no sessions yet.');
      return;
    }
    const items = sessions.map((session) => ({
      label: tabs.titleFor(session.sessionId as never) ?? session.title?.trim() ?? session.sessionId.slice(0, 12),
      description: session.updatedAt ? new Date(session.updatedAt).toLocaleString() : '',
      detail: session.sessionId,
      sessionId: session.sessionId,
    }));
    const picked = await vscode.window.showQuickPick(items, {
      title: 'Open a session in this tab',
      placeHolder: 'Pick a session',
      matchOnDetail: true,
    });
    if (picked) {
      await tabs.openSession(picked.sessionId);
      refreshTrees();
    }
    void tab;
  };

  const renameById = async (sessionId: string): Promise<void> => {
    const meta = await host.listSessions(workspaceCwd());
    const current =
      tabs.titleFor(sessionId as never) ??
      meta.find((session) => session.sessionId === sessionId)?.title ??
      '';
    const name = await vscode.window.showInputBox({
      title: 'Session name',
      prompt: 'Shown in the tab and in the sessions list',
      value: current,
      placeHolder: 'US-1235-Logger-Base',
    });
    if (name === undefined) {
      return;
    }
    const trimmed = name.trim();
    tabs.setTitle(sessionId as never, trimmed);
    registry.updateSession(sessionId as never, { customTitle: trimmed || null });
    const session = registry.getSession(sessionId as never);
    const tab = tabs.findForSession(sessionId as never);
    if (tab && session) {
      tab.updateSessionView(session);
    }
    refreshTrees();
  };

  const statusTooltip = (): vscode.MarkdownString => {
    const md = new vscode.MarkdownString();
    md.supportThemeIcons = true;
    md.isTrusted = true;
    const focusedTab = tabs.focused() ?? tabs.list()[0];
    const sessionId = focusedTab?.boundSession;
    const session = sessionId ? registry.getSession(sessionId) : undefined;
    if (session === undefined) {
      md.appendMarkdown('**Autocondat ACP Client Pro**\n\nNo active session.');
      return md;
    }
    const title = session.customTitle?.trim() || session.title?.trim() || String(session.id).slice(0, 12);
    md.appendMarkdown(`**${title}**\n\n`);
    md.appendMarkdown(`- Agent: \`${session.agentName}\`\n`);
    md.appendMarkdown(`- Session: \`${session.id}\`\n`);
    md.appendMarkdown(`- Workspace: \`${session.cwd}\`\n`);
    if (session.usage !== undefined) {
      const used = session.usage.used >= 1000 ? `${(session.usage.used / 1000).toFixed(1)}K` : String(session.usage.used);
      const size = session.usage.size >= 1000 ? `${(session.usage.size / 1000).toFixed(1)}K` : String(session.usage.size);
      const pct = session.usage.size > 0 ? Math.round((session.usage.used / session.usage.size) * 100) : 0;
      md.appendMarkdown(`- Context: ${used} / ${size} (${pct}%)`);
      if (typeof session.usage.cost === 'number') {
        md.appendMarkdown(` · $${session.usage.cost.toFixed(3)}`);
      }
      md.appendMarkdown('\n');
    }
    const model = session.config.find((option) => option.category === 'model')?.currentValue;
    if (model) {
      md.appendMarkdown(`- Model: \`${model}\`\n`);
    }
    md.appendMarkdown(`- Tabs open: ${tabs.tabCount}`);
    return md;
  };

  const exportTab = async (tab: ChatTab): Promise<void> => {
    const title = tab.boundSession ? String(tab.boundSession).slice(0, 12) : 'session';
    const uri = await vscode.window.showSaveDialog({
      defaultUri: vscode.Uri.file(`${workspaceCwd()}/aacp-transcript-${title}.md`),
      filters: { 'Markdown': ['md'], 'JSON Lines': ['jsonl'] },
    });
    if (!uri) {
      return;
    }
    try {
      await vscode.workspace.fs.writeFile(uri, Buffer.from(tab.exportTranscript(), 'utf8'));
      void vscode.window.showInformationMessage(`AACP: transcript exported to ${uri.fsPath}`);
    } catch (error) {
      void vscode.window.showErrorMessage(`AACP: export failed: ${error instanceof Error ? error.message : String(error)}`);
    }
  };

  const callbacks: TabCallbacks = {
    onPickFiles: attachTo,
    onShowSessions: showSessions,
    onRename: async (tab) => {
      const sessionId = tab.boundSession;
      if (sessionId) {
        await renameById(String(sessionId));
      }
    },
    onTogglePermissions: async () => {
      const current = config().get<boolean>('autoApprovePermissions', true);
      await config().update('autoApprovePermissions', !current, vscode.ConfigurationTarget.Global);
      for (const each of tabs.list()) {
        each.refreshPermissions();
      }
    },
    onNewTab: newTab,
    onExport: exportTab,
  };

  tabs = new TabManager({
    context,
    registry,
    host,
    logger,
    extensionUri: context.extensionUri,
    editorContext,
    autoApprove: () => config().get<boolean>('autoApprovePermissions', true),
    maxFiles: 5,
    maxConcurrentTabs: config().get<number>('maxConcurrentTabs', 5),
    cwd: workspaceCwd,
    currentEditorStatus: editorStatusFor,
    callbacks,
    onTabsChanged: () => {
      status.text =
        tabs.tabCount > 0 ? `$(comment-discussion) AACP (${tabs.tabCount})` : '$(comment-discussion) AACP';
      status.tooltip = statusTooltip();
      refreshTrees();
    },
    onTitlesChanged: () => refreshTrees(),
  });

  const treeDeps = {
    source: host,
    registry,
    titleFor: (sessionId: import('./domain/ids').SessionId) => tabs.titleFor(sessionId),
    cwd: workspaceCwd,
    archived: () => loadArchived(context),
    activeWindowDays: config().get<number>('activeSessionWindowDays', 7),
  };

  const viewIds: ReadonlyArray<readonly [SessionsProvider['deps']['kind'], string]> = [
    ['active', 'aacp.sessions'],
    ['historic', 'aacp.historic'],
    ['orchestrator', 'aacp.orchestrator'],
    ['workflows', 'aacp.workflows'],
  ];

  context.subscriptions.push(
    ...viewIds.map(([kind, viewId]) => {
      const provider = new SessionsProvider({ ...treeDeps, kind });
      providers.push(provider);
      return vscode.window.createTreeView(viewId, { treeDataProvider: provider });
    }),
    { dispose: () => void host.dispose() },
    { dispose: () => tabs.dispose() },
    ...providers,
    vscode.commands.registerCommand('aacp.openTab', async () => {
      const existing = tabs.list()[0];
      if (existing) {
        existing.reveal();
      } else {
        await newTab();
      }
    }),
    vscode.commands.registerCommand('aacp.newTab', newTab),
    vscode.commands.registerCommand('aacp.openSession', async () => {
      const focused = tabs.focused() ?? tabs.list()[0];
      if (focused) {
        await showSessions(focused);
      } else {
        await newTab();
      }
    }),
    vscode.commands.registerCommand('aacp.openSessionById', openSessionById),
    vscode.commands.registerCommand('aacp.renameSession', async () => {
      const tab = tabs.focused() ?? tabs.list()[0];
      const sessionId = tab?.boundSession;
      if (sessionId) {
        await renameById(String(sessionId));
      }
    }),
    vscode.commands.registerCommand('aacp.renameTreeSession', async (arg?: unknown) => {
      const sessionId =
        typeof arg === 'string' ? arg : (arg as { sessionId?: string } | undefined)?.sessionId;
      if (sessionId) {
        await renameById(sessionId);
      }
    }),
    vscode.commands.registerCommand('aacp.refreshSessions', refreshTrees),
    vscode.commands.registerCommand('aacp.archiveSession', async (arg?: unknown) => {
      const sessionId =
        typeof arg === 'string' ? arg : (arg as { sessionId?: string } | undefined)?.sessionId;
      if (!sessionId) {
        return;
      }
      const archived = loadArchived(context);
      archived.add(sessionId);
      await saveArchived(context, archived);
      refreshTrees();
    }),
    vscode.commands.registerCommand('aacp.unarchiveSession', async (arg?: unknown) => {
      const sessionId =
        typeof arg === 'string' ? arg : (arg as { sessionId?: string } | undefined)?.sessionId;
      if (!sessionId) {
        return;
      }
      const archived = loadArchived(context);
      archived.delete(sessionId);
      await saveArchived(context, archived);
      refreshTrees();
    }),
    vscode.commands.registerCommand('aacp.attachFiles', async () => {
      const tab = tabs.focused() ?? tabs.list()[0];
      if (tab) {
        await attachTo(tab);
      }
    }),
    vscode.commands.registerCommand('aacp.togglePermissions', async () => {
      const current = config().get<boolean>('autoApprovePermissions', true);
      await config().update('autoApprovePermissions', !current, vscode.ConfigurationTarget.Global);
      for (const tab of tabs.list()) {
        tab.refreshPermissions();
      }
    }),
    vscode.commands.registerCommand('aacp.showTraffic', () => channel.show()),
    vscode.commands.registerCommand('aacp.exportTranscript', async () => {
      const tab = tabs.focused() ?? tabs.list()[0];
      if (!tab) {
        void vscode.window.showWarningMessage('AACP: no chat tab to export.');
        return;
      }
      await exportTab(tab);
    }),
  );

  try {
    const started = await host.start();
    logger.info('started', { agent: started.agentName, version: started.agentVersion });
  } catch (error) {
    logger.error('agent start failed', error);
    void vscode.window.showErrorMessage(
      `ACP Pro could not start the agent: ${error instanceof Error ? error.message : String(error)}`,
    );
    return;
  }

  if (config().get<boolean>('openOnStartup', true)) {
    try {
      await tabs.restore();
    } catch (error) {
      logger.error('restore failed', error);
      void vscode.window.showWarningMessage('ACP Pro: could not reopen previous tabs.');
    }
    refreshTrees();
    pushEditorStatus();
  }
}

export function deactivate(): void {
  // Disposable teardown is handled by the extension context.
}
