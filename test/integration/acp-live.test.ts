/*
 * Copyright 2026 Enrique Pascalin <enrique.pascalin@proton.me>
 * SPDX-License-Identifier: Apache-2.0
 */

import { describe, expect, it } from 'vitest';
import { spawnAcpTransport } from '../../src/adapters/acp/acp-transport';
import type { Logger } from '../../src/ports/agent-transport';

const logger: Logger = { info: () => undefined, warn: () => undefined, error: () => undefined };
const CLI = process.env.ACP_TEST_CLI ?? '/home/erparom/.opencode/bin/opencode';
const CWD = process.env.ACP_TEST_CWD ?? '/home/erparom/autocondat';

/**
 * Live protocol smoke test against the real agent binary.
 * Run with: ACP_LIVE=1 npx vitest run test/integration
 */
describe.skipIf(process.env.ACP_LIVE !== '1')('live ACP transport', () => {
  it(
    'initializes, opens two sessions and keeps their streams separate',
    async () => {
      const transport = spawnAcpTransport({ command: CLI, args: ['acp'], cwd: CWD }, logger);
      const perSession = new Map<string, string[]>();
      transport.onSessionUpdate((sessionId, update) => {
        const kind = (update as { sessionUpdate?: string }).sessionUpdate ?? 'unknown';
        perSession.set(sessionId, [...(perSession.get(sessionId) ?? []), kind]);
      });
      transport.onPermissionRequest((request) => {
        transport.respondPermission(request.requestId, request.options[0]?.optionId ?? 'allow_once');
      });

      try {
        const info = await transport.initialize();
        expect(info.agentName).toBeTruthy();

        const first = await transport.newSession(CWD);
        const second = await transport.newSession(CWD);
        expect(first.sessionId).not.toBe(second.sessionId);

        const answer = await transport.prompt(first.sessionId, [
          { type: 'text', text: 'Reply with exactly: PONG. Do not use tools.' },
        ]);
        expect(['end_turn', 'max_tokens', 'max_turn_requests']).toContain(answer.stopReason);

        expect((perSession.get(first.sessionId) ?? []).length).toBeGreaterThan(0);
        // A new session may emit its own bookkeeping (available_commands_update);
        // what must never happen is one session's answer arriving in the other.
        expect((perSession.get(second.sessionId) ?? []).filter((kind) => kind === 'agent_message_chunk')).toHaveLength(0);

        const listed = await transport.listSessions(CWD);
        expect(listed.some((session) => session.sessionId === first.sessionId)).toBe(true);
      } finally {
        await transport.dispose();
      }
    },
    180000,
  );
});
