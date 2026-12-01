export interface Chunk {
  heading: string;
  content: string;
}

/**
 * Splits Markdown by heading, then packs paragraphs up to `maxChars`.
 * A single paragraph longer than the limit is split on word boundaries.
 */
export function chunkMarkdown(markdown: string, maxChars = 800): { title: string; chunks: Chunk[] } {
  let title = "";
  let heading = "";
  let buffer = "";
  const chunks: Chunk[] = [];
  const flush = () => {
    if (buffer) chunks.push({ heading: heading || title, content: buffer });
    buffer = "";
  };

  for (const block of markdown.replace(/\r\n/g, "\n").split(/\n{2,}|\n(?=#{1,6} )/)) {
    let text = block.trim();
    const match = /^(#{1,6}) +(.+)/.exec(text);
    if (match) {
      flush();
      if (match[1] === "#" && !title) title = match[2]!.trim();
      else heading = match[2]!.trim();
      text = text.slice(match[0].length).trim();
    }
    if (!text) continue;
    for (const piece of splitLong(text, maxChars)) {
      if (buffer && buffer.length + piece.length + 2 > maxChars) flush();
      buffer = buffer ? `${buffer}\n\n${piece}` : piece;
    }
  }
  flush();
  return { title, chunks };
}

function splitLong(text: string, maxChars: number): string[] {
  const pieces: string[] = [];
  let rest = text;
  while (rest.length > maxChars) {
    const space = rest.lastIndexOf(" ", maxChars);
    const cut = space > 0 ? space : maxChars;
    pieces.push(rest.slice(0, cut).trim());
    rest = rest.slice(cut).trim();
  }
  if (rest) pieces.push(rest);
  return pieces;
}
