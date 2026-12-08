import { Fragment } from 'preact';

interface TextSegment {
  readonly kind: 'text';
  readonly content: string;
}

interface CodeSegment {
  readonly kind: 'code';
  readonly content: string;
  readonly language: string | null;
}

type Segment = TextSegment | CodeSegment;

const LANGUAGE_PATTERN = /^[A-Za-z0-9_+#.-]{1,24}$/;

/**
 * Splits plain text on ``` fences. Odd fragments are code. A leading bare word
 * on the first line is treated as the language label, not as code content, so
 * streaming fences degrade gracefully while they are still open.
 */
export function splitCodeFences(source: string): readonly Segment[] {
  const segments: Segment[] = [];
  const parts = source.split('```');

  parts.forEach((part, index) => {
    if (part.length === 0) {
      return;
    }
    if (index % 2 === 0) {
      segments.push({ kind: 'text', content: part });
      return;
    }

    const newline = part.indexOf('\n');
    const firstLine = newline === -1 ? '' : part.slice(0, newline);
    if (newline !== -1 && LANGUAGE_PATTERN.test(firstLine)) {
      segments.push({ kind: 'code', content: part.slice(newline + 1), language: firstLine });
      return;
    }
    segments.push({ kind: 'code', content: part, language: null });
  });

  return segments;
}

interface RichTextProps {
  readonly text: string;
}

/** Plain text with preserved newlines; fenced blocks render as `<pre>`. */
export function RichText({ text }: RichTextProps) {
  const segments = splitCodeFences(text);

  return (
    <div class="rich-text">
      {segments.map((segment, index) => (
        <Fragment key={index}>
          {segment.kind === 'code' ? (
            <pre class="code-block" data-language={segment.language ?? undefined}>
              <code>{segment.content.replace(/\n$/, '')}</code>
            </pre>
          ) : (
            <span class="text-block">{segment.content}</span>
          )}
        </Fragment>
      ))}
    </div>
  );
}
