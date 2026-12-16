import type { ReactNode } from 'react';

/** **bold** spans inside one line of text. */
function inline(text: string): ReactNode[] {
  return text.split(/(\*\*[^*]+\*\*)/g).filter(Boolean).map((part, i) =>
    part.startsWith('**') && part.endsWith('**') && part.length > 4 ? <strong key={i}>{part.slice(2, -2)}</strong> : part);
}

const BULLET = /^\s*(?:[-*•]|\d+[.)])\s+/;

/**
 * The small part of Markdown the model writes: paragraphs, bullet and numbered lists, **bold**
 * and headings. Built as React elements, so nothing the model writes is ever parsed as HTML.
 */
export function Markdown({ text }: { text: string }) {
  const blocks: ReactNode[] = [];
  let list: { ordered: boolean; items: string[] } | null = null;
  const flush = () => {
    if (!list) return;
    const items = list.items.map((item, i) => <li key={i}>{inline(item)}</li>);
    blocks.push(list.ordered ? <ol key={blocks.length}>{items}</ol> : <ul key={blocks.length}>{items}</ul>);
    list = null;
  };
  for (const raw of text.split('\n')) {
    const line = raw.trimEnd();
    if (!line.trim()) { flush(); continue; }
    if (BULLET.test(line)) {
      const ordered = /^\s*\d/.test(line);
      if (!list || list.ordered !== ordered) { flush(); list = { ordered, items: [] }; }
      list.items.push(line.replace(BULLET, ''));
      continue;
    }
    flush();
    const heading = line.match(/^#{1,6}\s+(.*)$/);
    blocks.push(heading ? <p key={blocks.length} className="md-heading">{inline(heading[1])}</p> : <p key={blocks.length}>{inline(line)}</p>);
  }
  flush();
  return <div className="md">{blocks}</div>;
}
