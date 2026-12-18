/*
 * Copyright 2026 Enrique Pascalin <enrique.pascalin@proton.me>
 * SPDX-License-Identifier: Apache-2.0
 */

import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { AgentTransport, PermissionRequest, PromptPart } from '../../src/ports/agent-transport';

/**
 * Activation smoke test: proves the wiring (commands, status bar, startup tab,
 * host <-> webview handshake) without VS Code and without an agent process.
 */

class FakeTransport implements AgentTransport {
  updateHandler: ((sessionId: string, update: unknown) => void) | null = null;
  permissionHandler: ((request: PermissionRequest) => void) | null = null;
  created = 0;

  async initialize() {
    return {
      agentName: 'FakeAgent',
      agentVersion: '9.9.9',
      supports: { loadSession: true, listSessions: true, embeddedContext: true, images: true },
    };
  }
  async newSession() {
    this.created += 1;
    return {
      sessionId: `ses_${this.created}`,
      configOptions: [
        { id: 'model', name: 'Model', category: 'model', currentValue: 'a', options: [{ value: 'a', name: 'A' }] },
        { id: 'mode', name: 'Mode', category: 'mode', currentValue: 'build', options: [{ value: 'build', name: 'Build' }] },
      ],
    };
  }
  async loadSession(sessionId: string) {
    return { sessionId, configOptions: [] };
  }
  async listSessions() {
    return [{ sessionId: 'ses_1', title: 'One' }];
  }
  async prompt(_sessionId: string, _parts: readonly PromptPart[]) {
    this.updateHandler?.(_sessionId, {
      sessionUpdate: 'agent_message_chunk',
      content: { type: 'text', text: 'hello from the agent' },
    });
    return { stopReason: 'end_turn' };
  }
  async cancel() {}
  async setConfigOption() {
    return [];
  }
  respondPermission() {}
  onPermissionRequest(handler: (request: PermissionRequest) => void) {
    this.permissionHandler = handler;
  }
  onSessionUpdate(handler: (sessionId: string, update: unknown) => void) {
    this.updateHandler = handler;
  }
  async dispose() {}
}

const transport = new FakeTransport();

vi.mock('../../src/adapters/acp/acp-transport', () => ({
  spawnAcpTransport: () => transport,
}));

const fakeContext = () => ({
  subscriptions: [] as { dispose(): void }[],
  extensionUri: { toString: () => 'file:///ext', fsPath: '/ext' },
  extension: { packageJSON: { version: '0.1.0' } },
  workspaceState: {
    get: <T>(key: string): T | undefined => state.get(key) as T | undefined,
    update: async (key: string, value: unknown) => {
      state.set(key, value);
    },
  },
});

const state = new Map<string, unknown>();

const flush = async (): Promise<void> => {
  for (let i = 0; i < 20; i += 1) {
    await Promise.resolve();
    await new Promise((resolve) => setTimeout(resolve, 5));
  }
};

describe('extension activation', () => {
  beforeEach(() => {
    state.clear();
    vi.resetModules();
  });

  it('activates, starts the agent, opens a tab and completes the webview handshake', async () => {
    const vscodeMock = await import('vscode');
    const extension = await import('../../src/extension');

    const context = fakeContext();
    await extension.activate(context as never);
    await flush();

    const vscodeAs = vscodeMock as unknown as {
      createdPanels: { webview: { html: string; sent: unknown[]; receive(m: unknown): Promise<void> } }[];
      registeredCommands: Map<string, (...args: unknown[]) => unknown>;
    };
    await vscodeAs.registeredCommands.get('aacp.newTab')?.();
    await flush();

    const panels = vscodeAs.createdPanels;
    expect(panels.length).toBeGreaterThan(0);

    const panel = panels[0]!;
    expect(panel.webview.html).toContain('webview.js');

    await panel.webview.receive({ type: 'ready' });
    await flush();

    const sent = panel.webview.sent as { type: string }[];
    expect(sent.some((message) => message.type === 'session')).toBe(true);
    expect(sent.some((message) => message.type === 'permissions')).toBe(true);
  });

  it('registers every contributed command', async () => {
    const vscodeMock = await import('vscode');
    const extension = await import('../../src/extension');
    await extension.activate(fakeContext() as never);
    await flush();

    const commands = (vscodeMock as unknown as { registeredCommands: Map<string, unknown> }).registeredCommands;
    for (const id of [
      'aacp.openTab',
      'aacp.newTab',
      'aacp.openSession',
      'aacp.renameSession',
      'aacp.attachFiles',
      'aacp.togglePermissions',
      'aacp.showTraffic',
    ]) {
      expect(commands.has(id), `missing command ${id}`).toBe(true);
    }
  });

  it('streams an assistant message end to end through the tab', async () => {
    const vscodeMock = await import('vscode');
    const extension = await import('../../src/extension');
    await extension.activate(fakeContext() as never);
    await flush();

    const vscodeAs = vscodeMock as unknown as {
      createdPanels: { webview: { sent: unknown[]; receive(m: unknown): Promise<void> } }[];
      registeredCommands: Map<string, (...args: unknown[]) => unknown>;
    };
    await vscodeAs.registeredCommands.get('aacp.newTab')?.();
    await flush();

    const panel = vscodeAs.createdPanels[0]!;
    await panel.webview.receive({ type: 'ready' });
    await panel.webview.receive({ type: 'send', text: 'ping' });
    await flush();

    const sent = panel.webview.sent as { type: string; message?: { role: string; text: string } }[];
    const assistant = sent.find(
      (message) => message.type === 'messageAppend' && message.message?.role === 'assistant',
    );
    expect(assistant?.message?.text).toBe('hello from the agent');
  });
});
