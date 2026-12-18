/*
 * Copyright 2026 Enrique Pascalin <enrique.pascalin@proton.me>
 * SPDX-License-Identifier: Apache-2.0
 */

import DOMPurify from 'dompurify';
import { marked } from 'marked';
import { useEffect, useRef } from 'preact/hooks';

interface TextProps {
  readonly text: string;
}

let mermaidReady = false;
let mermaidModule: typeof import('mermaid') | null = null;

/** Whether the VS Code theme is dark, so mermaid matches the editor. */
const isDarkTheme = (): boolean => {
  try {
    const value = getComputedStyle(document.documentElement).getPropertyValue('--vscode-editor-background').trim();
    const match = /^#([0-9a-fA-F]{6})$/.exec(value);
    if (match === null) {
      return true;
    }
    const hex = parseInt(match[1]!, 16);
    const red = (hex >> 16) & 0xff;
    const green = (hex >> 8) & 0xff;
    const blue = hex & 0xff;
    return 0.299 * red + 0.587 * green + 0.114 * blue < 128;
  } catch {
    return true;
  }
};

/**
 * Load and initialise mermaid lazily, only when a diagram is actually present.
 * Kept out of module scope so a mermaid quirk can never blank the whole chat.
 */
async function renderMermaidBlocks(root: HTMLElement): Promise<void> {
  const blocks = Array.from(root.querySelectorAll<HTMLElement>('pre code.language-mermaid'));
  if (blocks.length === 0) {
    return;
  }
  try {
    if (mermaidModule === null) {
      mermaidModule = await import('mermaid');
    }
    if (!mermaidReady) {
      mermaidModule.default.initialize({
        startOnLoad: false,
        securityLevel: 'strict',
        theme: isDarkTheme() ? 'dark' : 'default',
      });
      mermaidReady = true;
    }
    for (let index = 0; index < blocks.length; index += 1) {
      const code = blocks[index];
      const parent = code?.parentElement;
      if (code === undefined || parent === null || parent === undefined) {
        continue;
      }
      const source = code.textContent ?? '';
      try {
        const { svg } = await mermaidModule.default.render(`aacp-mermaid-${Date.now()}-${index}`, source);
        const container = document.createElement('div');
        container.className = 'mermaid';
        container.innerHTML = DOMPurify.sanitize(svg);
        parent.replaceWith(container);
      } catch {
        // Leave the raw fence when the diagram is invalid.
      }
    }
  } catch {
    // Mermaid failed to load; the fences remain as plain code blocks.
  }
}

/** Assistant output is Markdown; ```mermaid fences render to SVG. */
export function Markdown({ text }: TextProps) {
  const ref = useRef<HTMLDivElement | null>(null);
  const html = DOMPurify.sanitize(marked.parse(text, { async: false, breaks: true, gfm: true }) as string);

  useEffect(() => {
    const root = ref.current;
    if (root !== null) {
      void renderMermaidBlocks(root);
    }
  }, [text]);

  return <div class="rich-text markdown" ref={ref} dangerouslySetInnerHTML={{ __html: html }} />;
}

/** User messages are literal text; no markdown interpretation. */
export function PlainText({ text }: TextProps) {
  return <div class="rich-text plain">{text}</div>;
}
