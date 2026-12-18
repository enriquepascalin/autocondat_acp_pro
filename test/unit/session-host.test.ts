/*
 * Copyright 2026 Enrique Pascalin <enrique.pascalin@proton.me>
 * SPDX-License-Identifier: Apache-2.0
 */

import { describe, expect, it, vi } from 'vitest';
import { SessionHost } from '../../src/application/session-host';
import { SessionRegistry } from '../../src/application/session-registry';
import { asSessionId, asTabId } from '../../src/domain/ids';
import type {
  AgentTransport,
  InitializeResult,
  PermissionRequest,
  PromptPart,
  RawSessionConfigOption,
} from '../../src/ports/agent-transport';

class FakeTransport implements AgentTransport {
  readonly responded: { requestId: string; optionId: string }[] = [];
  readonly prompts: { sessionId: string; parts: readonly PromptPart[] }[] = [];
  private updateHandler: ((sessionId: string, update: unknown) => void) | null = null;
  private permissionHandler: ((request: PermissionRequest) => void) | null = null;
  private counter = 0;

  async initialize(): Promise<InitializeResult> {
    return {
      agentName: 'FakeAgent',
      agentVersion: '1.0.0',
      supports: { loadSession: true, listSessions: true, embeddedContext: true, images: true },
    };
  }

  async newSession(): Promise<{ sessionId: string; configOptions: readonly RawSessionConfigOption[] }> {
    this.counter += 1;
    return {
      sessionId: `ses_${this.counter}`,
      configOptions: [
        { id: 'model', name: 'Model', category: 'model', currentValue: 'a', options: [{ value: 'a', name: 'A' }] },
      ],
    };
  }

  async loadSession(sessionId: string): Promise<{ sessionId: string; configOptions: readonly RawSessionConfigOption[] }> {
    return { sessionId, configOptions: [] };
  }

  async listSessions(): Promise<{ sessionId: string; title: string }[]> {
    return [{ sessionId: 'ses_1', title: 'One' }];
  }

  async prompt(sessionId: string, parts: readonly PromptPart[]): Promise<{ stopReason: string }> {
    this.prompts.push({ sessionId, parts });
    return { stopReason: 'end_turn' };
  }

  async cancel(): Promise<void> {}

  readonly setConfigCalls: string[] = [];

  async setConfigOption(_sessionId: string, _configId: string, value: string) {
    this.setConfigCalls.push(value);
    if (value === 'opencode/deepseek-v4.1-flash') {
      throw new Error('Invalid params: model not found: opencode/deepseek-v4.1-flash');
    }
    return [{ id: 'model', name: 'Model', category: 'model', currentValue: value, options: [] }];
  }

  respondPermission(requestId: string, optionId: string): void {
    this.responded.push({ requestId, optionId });
  }

  onPermissionRequest(handler: (request: PermissionRequest) => void): void {
    this.permissionHandler = handler;
  }

  onSessionUpdate(handler: (sessionId: string, update: unknown) => void): void {
    this.updateHandler = handler;
  }

  emitUpdate(sessionId: string, update: unknown): void {
    this.updateHandler?.(sessionId, update);
  }

  emitPermission(request: PermissionRequest): void {
    this.permissionHandler?.(request);
  }

  async dispose(): Promise<void> {}
}

const logger = { info: vi.fn(), warn: vi.fn(), error: vi.fn() };

const setup = (autoApprove = true) => {
  const registry = new SessionRegistry();
  const transport = new FakeTransport();
  const host = new SessionHost({
    registry,
    transport,
    logger,
    autoApprove: () => autoApprove,
  });
  return { registry, transport, host };
};

describe('SessionHost', () => {
  it('refuses to create sessions before the agent is initialized', async () => {
    const { host } = setup();
    await expect(host.createSession('/tmp')).rejects.toThrow(/not connected/i);
  });

  it('creates independent sessions and registers them', async () => {
    const { host, registry } = setup();
    await host.start();

    const first = await host.createSession('/tmp');
    const second = await host.createSession('/tmp');

    expect(first.id).not.toBe(second.id);
    expect(registry.sessionCount).toBe(2);
    expect(registry.getSession(first.id)?.config[0]?.id).toBe('model');
  });

  it('routes session updates to the bound tab only', async () => {
    const { host, registry, transport } = setup();
    await host.start();
    const session = await host.createSession('/tmp');

    const received: string[] = [];
    registry.bindTab(asTabId('tab_1'), session.id, { deliver: (n) => received.push(n.kind) });
    registry.bindTab(asTabId('tab_2'), asSessionId('ses_other'), { deliver: (n) => received.push('WRONG') });

    transport.emitUpdate(String(session.id), { sessionUpdate: 'agent_message_chunk' });

    expect(received).toEqual(['agent_message_chunk']);
  });

  it('tracks the agent title without discarding a user title', async () => {
    const { host, registry, transport } = setup();
    await host.start();
    const session = await host.createSession('/tmp');

    registry.updateSession(session.id, { customTitle: 'US-1235-Logger-Base' });
    transport.emitUpdate(String(session.id), { sessionUpdate: 'session_info_update', title: 'Generated title' });

    const state = registry.getSession(session.id);
    expect(state?.title).toBe('Generated title');
    expect(state?.customTitle).toBe('US-1235-Logger-Base');
  });

  it('auto-approves permission requests when configured', async () => {
    const { host, transport } = setup(true);
    await host.start();

    transport.emitPermission({
      requestId: 'req_1',
      sessionId: 'ses_1',
      title: 'Write file',
      options: [
        { optionId: 'allow_once', name: 'Allow', kind: 'allow_once' },
        { optionId: 'reject', name: 'Reject', kind: 'reject_once' },
      ],
    });

    expect(transport.responded).toEqual([{ requestId: 'req_1', optionId: 'allow_once' }]);
  });

  it('surfaces permission requests when auto-approve is off', async () => {
    const { host, transport } = setup(false);
    await host.start();
    const seen: string[] = [];
    host.onPermissionRequest((request) => seen.push(request.requestId));

    transport.emitPermission({
      requestId: 'req_2',
      sessionId: 'ses_1',
      title: 'Run command',
      options: [{ optionId: 'allow_once', name: 'Allow', kind: 'allow_once' }],
    });

    expect(seen).toEqual(['req_2']);
    expect(transport.responded).toHaveLength(0);
  });

  it('recovers a rejected model value by matching the model id across providers', async () => {
    const { host, transport, registry } = setup();
    await host.start();
    const session = await host.createSession('/tmp');
    registry.updateSession(session.id, {
      config: [
        {
          id: 'model',
          name: 'Model',
          category: 'model',
          currentValue: 'opencode/deepseek-v4.1-flash-free',
          values: [
            { value: 'opencode/deepseek-v4.1-flash-free', name: 'DeepSeek Flash (free)' },
            { value: 'opencode-go/deepseek-v4.1-flash', name: 'DeepSeek Flash (Go)' },
          ],
        },
      ],
    });

    const config = await host.setConfigOption(session.id, 'model', 'opencode/deepseek-v4.1-flash');

    expect(transport.setConfigCalls).toEqual([
      'opencode/deepseek-v4.1-flash',
      'opencode-go/deepseek-v4.1-flash',
    ]);
    expect(config[0]?.currentValue).toBe('opencode-go/deepseek-v4.1-flash');
  });

  it('passes prompt parts through untouched', async () => {
    const { host, transport } = setup();
    await host.start();
    const session = await host.createSession('/tmp');
    const parts: PromptPart[] = [
      { type: 'text', text: 'hello' },
      { type: 'resource_link', uri: 'file:///a.ts', name: 'a.ts' },
    ];

    await host.prompt(session.id, parts);

    expect(transport.prompts[0]?.parts).toEqual(parts);
    expect(transport.prompts[0]?.sessionId).toBe(String(session.id));
  });
});
