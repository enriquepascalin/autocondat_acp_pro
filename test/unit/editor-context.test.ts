/*
 * Copyright 2026 Enrique Pascalin <enrique.pascalin@proton.me>
 * SPDX-License-Identifier: Apache-2.0
 */

import { describe, expect, it } from 'vitest';
import { buildEditorContext, type EditorSnapshot } from '../../src/adapters/vscode/editor-context';
import * as vscode from 'vscode';

const snapshot = (): EditorSnapshot => ({
  uri: vscode.Uri.file('/workspace/src/app.ts'),
  line: 42,
  selection: 'const answer = 42;',
});

describe('buildEditorContext', () => {
  it('sends the tracked file, line and selection even when no editor is focused', () => {
    const parts = buildEditorContext(snapshot(), { mode: 'hint', maxFiles: 5 });

    const note = parts.find((part) => part.type === 'text');
    expect(note && note.type === 'text' ? note.text : '').toContain('src/app.ts');
    expect(note && note.type === 'text' ? note.text : '').toContain('line 42');

    const resource = parts.find((part) => part.type === 'resource');
    expect(resource && resource.type === 'resource' ? resource.text : '').toBe('const answer = 42;');
  });

  it('marks the note as assistant-only context', () => {
    const parts = buildEditorContext(snapshot(), { mode: 'hint', maxFiles: 5 });
    const note = parts.find((part) => part.type === 'text');
    expect(note && note.type === 'text' ? note.audience : undefined).toBe('assistant');
  });

  it('attaches visible editors in auto mode', () => {
    const parts = buildEditorContext(snapshot(), { mode: 'auto', maxFiles: 5 });
    const links = parts.filter((part) => part.type === 'resource_link');
    expect(links.length).toBeGreaterThan(0);
  });

  it('sends nothing when the mode is off', () => {
    expect(buildEditorContext(snapshot(), { mode: 'off', maxFiles: 5 })).toEqual([]);
  });

  it('sends nothing without a snapshot', () => {
    expect(buildEditorContext(undefined, { mode: 'auto', maxFiles: 5 })).toEqual([]);
  });
});
