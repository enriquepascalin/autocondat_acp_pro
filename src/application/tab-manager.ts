/*
 * Copyright 2026 Enrique Pascalin <enrique.pascalin@proton.me>
 * SPDX-License-Identifier: Apache-2.0
 */

import * as path from 'path';
import * as vscode from 'vscode';
import type { SessionId } from '../domain/ids';
import { asSessionId } from '../domain/ids';
import { asTabId } from '../domain/ids';
import { displayTitle, type SessionState } from '../domain/session';
import type { SessionRegistry } from './session-registry';
import type { SessionHost } from './session-host';
import type { Logger, PromptPart } from '../ports/agent-transport';
import { ChatTab, type TabCallbacks } from './tab';
import type { PromptPart as PortPromptPart } from '../ports/agent-transport';

export interface TabManagerDeps {
  readonly context: vscode.ExtensionContext;
  readonly registry: SessionRegistry;
  readonly host: SessionHost;
  readonly logger: Logger;
  readonly extensionUri: vscode.Uri;
  readonly editorContext: () => readonly PortPromptPart[];
  readonly autoApprove: () => boolean;
  readonly maxFiles: number;
  readonly maxConcurrentTabs: number;
  readonly cwd: () => string;
  readonly currentEditorStatus: () => import('../ui/protocol').EditorStatusView | null;
  readonly callbacks: TabCallbacks;
  readonly onTabsChanged: () => void;
  readonly onTitlesChanged?: () => void;
}

const STORAGE_KEY = 'aacp.openTabs';
const TITLES_KEY = 'aacp.titles';

interface PersistedTab {
  readonly sessionId: string;
}

/** Owns the lifecycle of every chat tab. */
export class TabManager implements vscode.Disposable {
  private readonly tabs = new Map<string, ChatTab>();
  private readonly disposables: vscode.Disposable[] = [];

  constructor(private readonly deps: TabManagerDeps) {}

  get tabCount(): number {
    return this.tabs.size;
  }

  list(): readonly ChatTab[] {
    return [...this.tabs.values()];
  }

  findForSession(sessionId: SessionId): ChatTab | undefined {
    return this.list().find((tab) => tab.boundSession === sessionId);
  }

  focused(): ChatTab | undefined {
    const focused = this.deps.registry.focusedTab;
    return focused ? this.tabs.get(focused) : undefined;
  }

  async openWithNewSession(): Promise<ChatTab> {
    this.assertConcurrency();
    const tab = this.createTab();
    tab.mount();
    try {
      const state = await this.deps.host.createSession(this.deps.cwd());
      tab.attachSession(state);
      tab.setEditorStatus(this.deps.currentEditorStatus());
    } catch (error) {
      this.abandon(tab);
      throw error;
    }
    this.persist();
    this.deps.onTabsChanged();
    return tab;
  }

  async openSession(sessionId: string): Promise<ChatTab> {
    const existing = this.findForSession(asSessionId(sessionId));
    if (existing) {
      existing.reveal();
      return existing;
    }

    this.assertConcurrency();
    const tab = this.createTab();
    tab.mount();
    const state = this.deps.registry.getSession(asSessionId(sessionId));
    if (state) {
      tab.attachSession(state);
      tab.setEditorStatus(this.deps.currentEditorStatus());
      this.persist();
      this.deps.onTabsChanged();
      return tab;
    }

    tab.beginReplay();
    this.deps.registry.bindTab(tab.id, asSessionId(sessionId), tab);
    try {
      const knownTitle = this.titleFor(asSessionId(sessionId))
        ?? (await this.deps.host
          .listSessions(this.deps.cwd())
          .then((sessions) => sessions.find((entry) => entry.sessionId === sessionId)?.title ?? undefined)
          .catch(() => undefined));
      const loaded = await this.deps.host.loadSession(sessionId, this.deps.cwd());
      if (knownTitle && !loaded.customTitle) {
        this.deps.registry.updateSession(asSessionId(sessionId), {
          customTitle: knownTitle,
        });
      }
      const withTitle = this.deps.registry.getSession(asSessionId(sessionId)) ?? loaded;
      tab.attachSession(withTitle);
      tab.setEditorStatus(this.deps.currentEditorStatus());
      tab.endReplay(withTitle);
    } catch (error) {
      this.abandon(tab);
      throw error;
    }
    this.persist();
    this.deps.onTabsChanged();
    return tab;
  }

  async restore(): Promise<void> {
    const persisted = this.loadPersisted();
    for (const entry of persisted) {
      try {
        await this.openSession(entry.sessionId);
      } catch (error) {
        this.deps.logger.warn('could not restore tab', { sessionId: entry.sessionId, error: String(error) });
      }
    }
  }

  async rename(tab: ChatTab): Promise<void> {
    const sessionId = tab.boundSession;
    if (!sessionId) {
      return;
    }
    const state = this.deps.registry.getSession(sessionId);
    const current = this.titleFor(sessionId) ?? state?.title ?? '';
    const name = await vscode.window.showInputBox({
      title: 'Session name',
      prompt: 'Shown in the tab and in the session list',
      value: current,
      placeHolder: 'US-1235-Logger-Base',
    });
    if (name === undefined) {
      return;
    }
    this.setTitle(sessionId, name.trim());
    this.deps.registry.updateSession(sessionId, { customTitle: name.trim() || null });
    const updated = this.deps.registry.getSession(sessionId);
    if (updated) {
      tab.updateSessionView(updated);
    }
  }

  titleFor(sessionId: SessionId): string | undefined {
    const titles = this.loadTitles();
    return titles[sessionId];
  }

  setTitle(sessionId: SessionId, title: string): void {
    const titles = this.loadTitles();
    if (title) {
      titles[sessionId] = title;
    } else {
      delete titles[sessionId];
    }
    void this.deps.context.workspaceState.update(TITLES_KEY, titles);
    this.deps.onTitlesChanged?.();
  }

  async attachFiles(tab: ChatTab, files: readonly vscode.Uri[]): Promise<void> {
    const attachments = [];
    for (const uri of files) {
      const ext = path.extname(uri.fsPath).toLowerCase();
      if (['.png', '.jpg', '.jpeg', '.gif', '.webp'].includes(ext)) {
        try {
          const bytes = await vscode.workspace.fs.readFile(uri);
          const mime = ext === '.jpg' || ext === '.jpeg' ? 'image/jpeg' : `image/${ext.replace('.', '')}`;
          attachments.push({
            id: `att_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
            kind: 'image' as const,
            label: path.basename(uri.fsPath),
            part: { type: 'image' as const, data: Buffer.from(bytes).toString('base64'), mimeType: mime },
          });
        } catch (error) {
          this.deps.logger.warn('image attach failed', { path: uri.fsPath, error: String(error) });
        }
        continue;
      }
      attachments.push({
        id: `att_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
        kind: 'file' as const,
        label: path.basename(uri.fsPath),
        detail: vscode.workspace.asRelativePath(uri, false),
        part: {
          type: 'resource_link' as const,
          uri: uri.toString(),
          name: path.basename(uri.fsPath),
          mimeType: 'text/plain',
        },
      });
    }
    tab.addAttachments(attachments);
  }

  /** Concurrent means open tabs, not stored sessions: a closed tab frees its
   *  slot immediately because the count is the live tab set, not the registry. */
  private assertConcurrency(): void {
    if (this.tabs.size >= this.deps.maxConcurrentTabs) {
      throw new Error(
        `Concurrent tab limit reached (${this.deps.maxConcurrentTabs}). Close a tab or raise aacp.maxConcurrentTabs.`,
      );
    }
  }

  /** Remove a tab whose session failed to open: a tab without a session must
   *  never linger (the webview has no valid empty state). */
  private abandon(tab: ChatTab): void {
    this.deps.registry.unbindTab(tab.id);
    tab.close();
  }

  dispose(): void {
    for (const tab of this.tabs.values()) {
      tab.dispose();
    }
    this.tabs.clear();
    for (const disposable of this.disposables) {
      disposable.dispose();
    }
  }

  // --- internals ----------------------------------------------------------

  private createTab(): ChatTab {
    const panel = vscode.window.createWebviewPanel('aacp.chat', 'ACP Chat', vscode.ViewColumn.Active, {
      enableScripts: true,
      retainContextWhenHidden: true,
      localResourceRoots: [vscode.Uri.joinPath(this.deps.extensionUri, 'dist')],
    });
    // The autocondat logo in the tab itself.
    panel.iconPath = vscode.Uri.joinPath(this.deps.extensionUri, 'resources', 'icon.png');
    const tab = new ChatTab(panel, {
      context: this.deps.context,
      registry: this.deps.registry,
      host: this.deps.host,
      logger: this.deps.logger,
      extensionUri: this.deps.extensionUri,
      editorContext: this.deps.editorContext,
      autoApprove: this.deps.autoApprove,
      maxFiles: this.deps.maxFiles,
      onTabsChanged: this.deps.onTabsChanged,
      ...this.deps.callbacks,
    });
    this.tabs.set(tab.id, tab);
    panel.onDidDispose(() => {
      // Do NOT persist here. The open-tab snapshot is written on every open /
      // bind, and a window close fires onDidDispose for every panel in turn;
      // persisting the shrinking set here would leave only the last tab. The
      // snapshot therefore only ever grows while the window lives and survives
      // the shutdown cascade intact.
      this.tabs.delete(tab.id);
      this.deps.onTabsChanged();
    });
    return tab;
  }

  private loadPersisted(): readonly PersistedTab[] {
    return this.deps.context.workspaceState.get<PersistedTab[]>(STORAGE_KEY) ?? [];
  }

  private loadTitles(): Record<string, string> {
    return { ...(this.deps.context.workspaceState.get<Record<string, string>>(TITLES_KEY) ?? {}) };
  }

  private persist(): void {
    const entries: PersistedTab[] = this.list()
      .filter((tab) => tab.boundSession !== null)
      .map((tab) => ({ sessionId: String(tab.boundSession) }));
    // Never persist an empty set: on window close, every panel disposes and
    // each would rewrite the list smaller until it is empty. Skipping the
    // empty write keeps the last non-empty snapshot, so the tabs that were
    // open survive the shutdown.
    if (entries.length === 0) {
      return;
    }
    void this.deps.context.workspaceState.update(STORAGE_KEY, entries);
  }
}
