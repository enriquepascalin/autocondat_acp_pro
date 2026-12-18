/*
 * Copyright 2026 Enrique Pascalin <enrique.pascalin@proton.me>
 * SPDX-License-Identifier: Apache-2.0
 */

import type { SessionId, TabId } from '../domain/ids';
import type { SessionNotification } from '../domain/notification';
import type { SessionState } from '../domain/session';
import type { TabBinding, TabSink } from '../domain/tab';

export interface RouteResult {
  /** Tabs that received the notification. */
  readonly delivered: readonly TabId[];
  /** True when the notification belonged to a session nobody is watching. */
  readonly orphaned: boolean;
}

/**
 * Single source of truth for sessions and the tabs bound to them.
 *
 * The rule that makes multi-tab work: nothing here is "the active session".
 * Every notification is routed by its own session id to *all* tabs bound to
 * that session. `focusedTabId` exists only so commands can default a target.
 *
 * Pure in-memory, no VS Code, no I/O: routing is unit-testable.
 */
export class SessionRegistry {
  private readonly sessions = new Map<SessionId, SessionState>();
  private readonly tabs = new Map<TabId, TabBinding>();
  private readonly tabsBySession = new Map<SessionId, Set<TabId>>();
  private focusedTabId: TabId | null = null;

  // --- sessions -----------------------------------------------------------

  openSession(state: SessionState): void {
    this.sessions.set(state.id, state);
  }

  updateSession(id: SessionId, patch: Partial<Omit<SessionState, 'id'>>): void {
    const current = this.sessions.get(id);
    if (!current) {
      return;
    }
    this.sessions.set(id, { ...current, ...patch });
  }

  getSession(id: SessionId): SessionState | undefined {
    return this.sessions.get(id);
  }

  listSessions(): readonly SessionState[] {
    return [...this.sessions.values()];
  }

  closeSession(id: SessionId): void {
    this.sessions.delete(id);
    const bound = this.tabsBySession.get(id);
    this.tabsBySession.delete(id);
    for (const tabId of bound ?? []) {
      this.tabs.delete(tabId);
      if (this.focusedTabId === tabId) {
        this.focusedTabId = null;
      }
    }
  }

  // --- tabs ---------------------------------------------------------------

  bindTab(tabId: TabId, sessionId: SessionId, sink: TabSink): void {
    this.unbindTab(tabId);
    this.tabs.set(tabId, { id: tabId, sessionId, sink });
    const bound = this.tabsBySession.get(sessionId) ?? new Set<TabId>();
    bound.add(tabId);
    this.tabsBySession.set(sessionId, bound);
  }

  /** Point an existing tab at a different session (history picker). */
  rebindTab(tabId: TabId, sessionId: SessionId): void {
    const tab = this.tabs.get(tabId);
    if (!tab) {
      return;
    }
    this.unbindTab(tabId);
    this.bindTab(tabId, sessionId, tab.sink);
  }

  unbindTab(tabId: TabId): void {
    const tab = this.tabs.get(tabId);
    if (!tab) {
      return;
    }
    this.tabs.delete(tabId);
    const bound = this.tabsBySession.get(tab.sessionId);
    bound?.delete(tabId);
    if (bound && bound.size === 0) {
      this.tabsBySession.delete(tab.sessionId);
    }
    if (this.focusedTabId === tabId) {
      this.focusedTabId = null;
    }
  }

  getTab(tabId: TabId): TabBinding | undefined {
    return this.tabs.get(tabId);
  }

  tabsFor(sessionId: SessionId): readonly TabId[] {
    return [...(this.tabsBySession.get(sessionId) ?? [])];
  }

  focus(tabId: TabId): void {
    if (this.tabs.has(tabId)) {
      this.focusedTabId = tabId;
    }
  }

  get focusedTab(): TabId | null {
    return this.focusedTabId;
  }

  // --- routing ------------------------------------------------------------

  /**
   * Deliver a notification to every tab bound to its session.
   * Never throws: an unknown session is reported, not fatal.
   */
  route(notification: SessionNotification): RouteResult {
    const tabIds = this.tabsFor(notification.sessionId);
    for (const tabId of tabIds) {
      this.tabs.get(tabId)?.sink.deliver(notification);
    }
    return { delivered: tabIds, orphaned: tabIds.length === 0 };
  }

  get sessionCount(): number {
    return this.sessions.size;
  }

  get tabCount(): number {
    return this.tabs.size;
  }
}
