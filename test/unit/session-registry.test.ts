/*
 * Copyright 2026 Enrique Pascalin <enrique.pascalin@proton.me>
 * SPDX-License-Identifier: Apache-2.0
 */

import { describe, expect, it } from 'vitest';
import { SessionRegistry } from '../../src/application/session-registry';
import { asSessionId, asTabId } from '../../src/domain/ids';
import type { SessionNotification } from '../../src/domain/notification';
import type { SessionState } from '../../src/domain/session';

const session = (id: string, agent = 'OpenCode'): SessionState => ({
  id: asSessionId(id),
  agentName: agent,
  cwd: '/home/erparom/autocondat',
  title: null,
  customTitle: null,
  config: [],
  status: 'idle',
});

const notification = (id: string): SessionNotification => ({
  sessionId: asSessionId(id),
  kind: 'agent_message_chunk',
  payload: { text: 'hi' },
});

const recorder = () => {
  const received: SessionNotification[] = [];
  return { received, deliver: (n: SessionNotification) => received.push(n) };
};

describe('SessionRegistry routing', () => {
  it('delivers to every tab bound to the same session', () => {
    const registry = new SessionRegistry();
    registry.openSession(session('ses_a'));

    const first = recorder();
    const second = recorder();
    registry.bindTab(asTabId('tab_1'), asSessionId('ses_a'), first);
    registry.bindTab(asTabId('tab_2'), asSessionId('ses_a'), second);

    const result = registry.route(notification('ses_a'));

    expect(result.delivered).toHaveLength(2);
    expect(first.received).toHaveLength(1);
    expect(second.received).toHaveLength(1);
  });

  it('never leaks a notification into another session', () => {
    const registry = new SessionRegistry();
    registry.openSession(session('ses_a'));
    registry.openSession(session('ses_b'));

    const forA = recorder();
    const forB = recorder();
    registry.bindTab(asTabId('tab_a'), asSessionId('ses_a'), forA);
    registry.bindTab(asTabId('tab_b'), asSessionId('ses_b'), forB);

    registry.route(notification('ses_a'));

    expect(forA.received).toHaveLength(1);
    expect(forB.received).toHaveLength(0);
  });

  it('reports orphaned notifications instead of throwing', () => {
    const registry = new SessionRegistry();
    const result = registry.route(notification('ses_unknown'));

    expect(result.orphaned).toBe(true);
    expect(result.delivered).toHaveLength(0);
  });

  it('stops delivering after a tab is closed', () => {
    const registry = new SessionRegistry();
    const sink = recorder();
    registry.bindTab(asTabId('tab_1'), asSessionId('ses_a'), sink);

    registry.unbindTab(asTabId('tab_1'));
    registry.route(notification('ses_a'));

    expect(sink.received).toHaveLength(0);
    expect(registry.tabCount).toBe(0);
  });

  it('moves routing when a tab is rebound to another session', () => {
    const registry = new SessionRegistry();
    const sink = recorder();
    registry.bindTab(asTabId('tab_1'), asSessionId('ses_a'), sink);

    registry.rebindTab(asTabId('tab_1'), asSessionId('ses_b'));
    registry.route(notification('ses_a'));
    registry.route(notification('ses_b'));

    expect(sink.received).toHaveLength(1);
    expect(sink.received[0]?.sessionId).toBe('ses_b');
  });

  it('closes bound tabs when their session disappears', () => {
    const registry = new SessionRegistry();
    const sink = recorder();
    registry.openSession(session('ses_a'));
    registry.bindTab(asTabId('tab_1'), asSessionId('ses_a'), sink);

    registry.closeSession(asSessionId('ses_a'));

    expect(registry.tabCount).toBe(0);
    expect(registry.getSession(asSessionId('ses_a'))).toBeUndefined();
  });
});

describe('SessionRegistry focus', () => {
  it('tracks the focused tab and clears it when that tab closes', () => {
    const registry = new SessionRegistry();
    registry.bindTab(asTabId('tab_1'), asSessionId('ses_a'), recorder());
    registry.bindTab(asTabId('tab_2'), asSessionId('ses_b'), recorder());

    registry.focus(asTabId('tab_2'));
    expect(registry.focusedTab).toBe('tab_2');

    registry.unbindTab(asTabId('tab_2'));
    expect(registry.focusedTab).toBeNull();
  });

  it('ignores focus for unknown tabs', () => {
    const registry = new SessionRegistry();
    registry.focus(asTabId('nope'));
    expect(registry.focusedTab).toBeNull();
  });
});

describe('SessionRegistry titles', () => {
  it('keeps the user title when the agent renames itself', () => {
    const registry = new SessionRegistry();
    registry.openSession(session('ses_a'));

    registry.updateSession(asSessionId('ses_a'), { customTitle: 'US-1235-Logger-Base' });
    registry.updateSession(asSessionId('ses_a'), { title: 'New session - 2026-12-07T03:57:58Z' });

    const state = registry.getSession(asSessionId('ses_a'));
    expect(state?.title).toBe('New session - 2026-12-07T03:57:58Z');
    expect(state?.customTitle).toBe('US-1235-Logger-Base');
  });
});
