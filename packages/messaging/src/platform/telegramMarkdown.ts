const HTML_ESCAPES: Record<string, string> = {
  '&': '&amp;',
  '<': '&lt;',
  '>': '&gt;',
};

function escapeHtml(text: string) {
  return text.replace(/[&<>]/g, ch => HTML_ESCAPES[ch] ?? ch);
}

export function trimNewlines(text: string) {
  let start = 0;
  let end = text.length;
  while (start < end && text[start] === '\n') {
    start++;
  }
  while (end > start && text[end - 1] === '\n') {
    end--;
  }
  return text.slice(start, end);
}

function convertOutsideCode(text: string) {
  return escapeHtml(text).replace(/\*\*(.+?)\*\*/g, '<b>$1</b>');
}

/**
 * Convert the minimal markdown used by reports into Telegram HTML parse mode:
 *
 * - `**bold**` → `<b>bold</b>`
 * - fenced code blocks (```` ``` ````) → `<pre>...</pre>` (monospace, preserves whitespace)
 * - `&`, `<`, `>` escaped to entities
 *
 * Other markdown is passed through as plain text.
 */
export function markdownToTelegramHtml(markdown: string) {
  const parts: string[] = [];
  const codeBlockRegex = /```(?:\w*\n)?([\s\S]*?)```/g;
  let lastIndex = 0;
  let match: RegExpExecArray | null;

  while ((match = codeBlockRegex.exec(markdown)) !== null) {
    if (match.index > lastIndex) {
      parts.push(convertOutsideCode(markdown.slice(lastIndex, match.index)));
    }
    const code = trimNewlines(match[1] ?? '');
    parts.push(`<pre>${escapeHtml(code)}</pre>`);
    lastIndex = match.index + match[0].length;
  }

  if (lastIndex < markdown.length) {
    parts.push(convertOutsideCode(markdown.slice(lastIndex)));
  }

  return parts.join('');
}
