/*
 * Copyright 2026 Enrique Pascalin <enrique.pascalin@proton.me>
 * SPDX-License-Identifier: Apache-2.0
 */

import * as vscode from 'vscode';
import type { SessionId } from '../domain/ids';
import type { SessionsSource } from './session-host';
import type { SessionRegistry } from './session-registry';

export type SectionKind = 'active' | 'historic' | 'orchestrator' | 'workflows';

export interface SessionsTreeDeps {
  readonly kind: SectionKind;
  readonly source: SessionsSource;
  readonly registry: SessionRegistry;
  readonly titleFor: (sessionId: SessionId) => string | undefined;
  readonly cwd: () => string;
  readonly archived: () => ReadonlySet<string>;
  readonly activeWindowDays: number;
}

const RELATIVE = new Intl.RelativeTimeFormat('en', { numeric: 'auto' });

const relativeTime = (iso: string | null | undefined): string => {
  if (!iso) {
    return '';
  }
  const then = Date.parse(iso);
  if (Number.isNaN(then)) {
    return '';
  }
  const minutes = Math.round((then - Date.now()) / 60000);
  if (Math.abs(minutes) < 60) {
    return RELATIVE.format(minutes, 'minute');
  }
  const hours = Math.round(minutes / 60);
  if (Math.abs(hours) < 24) {
    return RELATIVE.format(hours, 'hour');
  }
  return RELATIVE.format(Math.round(hours / 24), 'day');
};

class SessionItem extends vscode.TreeItem {
  constructor(
    readonly sessionId: string,
    label: string,
    description: string,
    readonly archived: boolean,
  ) {
    super(label, vscode.TreeItemCollapsibleState.None);
    this.description = description;
    this.tooltip = `${sessionId}\n${description}`;
    this.contextValue = archived ? 'aacp.archived' : 'aacp.session';
    this.iconPath = new vscode.ThemeIcon(
      archived ? 'archive' : 'circle-filled',
      archived ? undefined : new vscode.ThemeColor('testing.iconPassed'),
    );
    this.command = {
      command: 'aacp.openSessionById',
      title: 'Open session in a tab',
      arguments: [sessionId],
    };
  }
}

class PlaceholderItem extends vscode.TreeItem {
  constructor(label: string) {
    super(label, vscode.TreeItemCollapsibleState.None);
    this.contextValue = 'aacp.placeholder';
    this.iconPath = new vscode.ThemeIcon('info');
  }
}

interface ResolvedSession {
  readonly id: string;
  readonly title: string;
  readonly updatedAt: string | null;
  readonly archived: boolean;
}

/**
 * One pane in the ACP Client Pro container. Each of the four contributed
 * views (Active Sessions, Historic, Agent Orchestrator, Workflows) gets its
 * own provider instance scoped to a {@link SectionKind}, so they render as
 * separate collapsible sections instead of children of a single tree.
 */
export class SessionsProvider implements vscode.TreeDataProvider<vscode.TreeItem>, vscode.Disposable {
  private readonly emitter = new vscode.EventEmitter<void>();
  readonly onDidChangeTreeData = this.emitter.event;

  constructor(private readonly deps: SessionsTreeDeps) {}

  refresh(): void {
    this.emitter.fire();
  }

  getTreeItem(element: vscode.TreeItem): vscode.TreeItem {
    return element;
  }

  async getChildren(element?: vscode.TreeItem): Promise<vscode.TreeItem[]> {
    if (element) {
      return [];
    }
    if (this.deps.kind === 'orchestrator') {
      return [new PlaceholderItem('Reserved — multi-agent chat orchestration')];
    }
    if (this.deps.kind === 'workflows') {
      return [new PlaceholderItem('Reserved — workflow runner')];
    }

    const resolved = await this.resolve();
    const wanted =
      this.deps.kind === 'active'
        ? resolved.filter((session) => !session.archived)
        : resolved.filter((session) => session.archived);
    return wanted.map((session) => new SessionItem(session.id, session.title, relativeTime(session.updatedAt), session.archived));
  }

  private async resolve(): Promise<readonly ResolvedSession[]> {
    const archived = this.deps.archived();
    const cutoff = Date.now() - this.deps.activeWindowDays * 24 * 60 * 60 * 1000;
    const known = new Map<string, ResolvedSession>();

    const listed = await this.deps.source.listSessions(this.deps.cwd()).catch(() => []);
    for (const session of listed) {
      const id = session.sessionId;
      const updated = session.updatedAt ?? null;
      const isOld = updated ? Date.parse(updated) < cutoff : false;
      known.set(id, {
        id,
        title: this.deps.titleFor(id as SessionId) ?? session.title?.trim() ?? id.slice(0, 12),
        updatedAt: updated,
        archived: archived.has(id) || isOld,
      });
    }

    for (const session of this.deps.registry.listSessions()) {
      const id = String(session.id);
      if (known.has(id)) {
        continue;
      }
      known.set(id, {
        id,
        title: this.deps.titleFor(session.id) ?? session.title?.trim() ?? id.slice(0, 12),
        updatedAt: null,
        archived: archived.has(id),
      });
    }

    return [...known.values()].sort((a, b) => (b.updatedAt ?? '').localeCompare(a.updatedAt ?? ''));
  }

  dispose(): void {
    this.emitter.dispose();
  }
}
