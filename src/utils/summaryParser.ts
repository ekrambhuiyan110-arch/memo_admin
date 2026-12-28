export const SUMMARY_MARKER = '###SUMMARY###';

const MARKER_LINE_REGEX = /^[ \t]*###SUMMARY###[ \t]*$/gm;
const MARKER_HTML_BLOCK_REGEX =
  /<(?:p|div|h[1-6])[^>]*>(?:\s|&nbsp;|<br\s*\/?>|<\/?(?:strong|b|em|i|span)[^>]*>)*###SUMMARY###(?:\s|&nbsp;|<br\s*\/?>|<\/?(?:strong|b|em|i|span)[^>]*>)*<\/(?:p|div|h[1-6])>/gi;

export interface ParsedSummarySection {
  title: string;
  html: string;
}

function stripTags(html: string): string {
  return html
    .replace(/<[^>]+>/g, ' ')
    .replace(/&nbsp;/gi, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function extractFirstHeadingTitle(html: string): string {
  const h1Match = html.match(/<h1\b[^>]*>([\s\S]*?)<\/h1>/i);
  if (h1Match) {
    return stripTags(h1Match[1]);
  }
  const firstLine = stripTags(html).split(/\r?\n/)[0] ?? '';
  return firstLine.slice(0, 120);
}

/**
 * Checks whether raw HTML or plain text contains a standalone ###SUMMARY### marker.
 */
export function hasSummaryMarker(content: string): boolean {
  if (!content) return false;
  MARKER_HTML_BLOCK_REGEX.lastIndex = 0;
  if (MARKER_HTML_BLOCK_REGEX.test(content)) return true;
  MARKER_LINE_REGEX.lastIndex = 0;
  return MARKER_LINE_REGEX.test(content);
}

/**
 * Splits a DOCX-derived HTML string into poster/summary sections using strict precedence:
 * 1. If any standalone ###SUMMARY### marker exists, split ONLY on ###SUMMARY### (marker is never displayed).
 * 2. Otherwise, split on each top-level <h1> excluding document Title style (`.word-doc-title`),
 *    keeping the <h1> visible as that summary's title.
 * Never splits on <h2>, <h3>, or bold subheadings.
 */
export function splitDocxSummarySections(rawHtml: string): ParsedSummarySection[] {
  const html = rawHtml.trim();
  if (!html) return [];

  // Rule 1: Explicit ###SUMMARY### marker takes strict precedence over Heading 1
  if (hasSummaryMarker(html)) {
    const normalized = html
      .replace(MARKER_HTML_BLOCK_REGEX, `\n${SUMMARY_MARKER}\n`)
      .replace(MARKER_LINE_REGEX, `\n${SUMMARY_MARKER}\n`);
    return normalized
      .split(SUMMARY_MARKER)
      .map((part) => part.trim())
      .filter((part) => stripTags(part).length > 0)
      .map((part, idx) => ({
        title: extractFirstHeadingTitle(part) || `Summary ${idx + 1}`,
        html: part,
      }));
  }

  // Rule 2: Split on top-level <h1> excluding `.word-doc-title`
  if (typeof DOMParser !== 'undefined') {
    const parser = new DOMParser();
    const doc = parser.parseFromString(`<div id="__summary_root__">${html}</div>`, 'text/html');
    const root = doc.getElementById('__summary_root__');
    if (root) {
      const sections: ParsedSummarySection[] = [];
      let currentTitle = '';
      let currentNodes: string[] = [];

      const flush = () => {
        const chunk = currentNodes.join('\n').trim();
        if (chunk && stripTags(chunk).length > 0) {
          sections.push({
            title: currentTitle || extractFirstHeadingTitle(chunk) || `Summary ${sections.length + 1}`,
            html: chunk,
          });
        }
        currentTitle = '';
        currentNodes = [];
      };

      const children = Array.from(root.childNodes);
      for (const node of children) {
        const isElement = node.nodeType === 1;
        const el = isElement ? (node as Element) : null;
        const isTopLevelH1 =
          Boolean(el) &&
          el!.tagName.toLowerCase() === 'h1' &&
          !el!.classList.contains('word-doc-title');

        if (isTopLevelH1) {
          flush();
          currentTitle = (el!.textContent ?? '').replace(/\s+/g, ' ').trim();
          currentNodes.push(el!.outerHTML);
        } else if (isElement) {
          currentNodes.push(el!.outerHTML);
        } else if ((node.textContent ?? '').trim()) {
          currentNodes.push(node.textContent!.trim());
        }
      }
      flush();
      if (sections.length > 0) return sections;
    }
  }

  // Fallback for non-DOM environments: split by top-level <h1> excluding .word-doc-title
  const h1Splitter = /(<h1\b(?![^>]*\bword-doc-title\b)[^>]*>[\s\S]*?<\/h1>)/gi;
  const parts = html.split(h1Splitter);
  if (parts.length <= 1) {
    return [
      {
        title: extractFirstHeadingTitle(html) || 'Summary 1',
        html,
      },
    ];
  }

  const sections: ParsedSummarySection[] = [];
  let buffer = '';
  for (let i = 0; i < parts.length; i += 1) {
    const part = parts[i];
    if (!part) continue;
    const isH1 = /^<h1\b(?![^>]*\bword-doc-title\b)/i.test(part);
    if (isH1) {
      if (buffer.trim() && stripTags(buffer).length > 0) {
        sections.push({
          title: extractFirstHeadingTitle(buffer) || `Summary ${sections.length + 1}`,
          html: buffer.trim(),
        });
      }
      buffer = part;
    } else {
      buffer += part;
    }
  }
  if (buffer.trim() && stripTags(buffer).length > 0) {
    sections.push({
      title: extractFirstHeadingTitle(buffer) || `Summary ${sections.length + 1}`,
      html: buffer.trim(),
    });
  }
  return sections;
}

/**
 * Splits PDF/plain-text summary content strictly on standalone ###SUMMARY### lines,
 * removing marker lines from the output.
 */
export function splitPdfSummaryText(rawText: string): string[] {
  const text = rawText.replace(/\r\n/g, '\n').trim();
  if (!text) return [];
  if (!hasSummaryMarker(text)) return [text];
  return text
    .replace(MARKER_LINE_REGEX, `\n${SUMMARY_MARKER}\n`)
    .split(SUMMARY_MARKER)
    .map((chunk) => chunk.trim())
    .filter(Boolean);
}
