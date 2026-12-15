/**
 * Cross-runtime HTML & XML parsing utilities (works identically in Browser,
 * Tauri WebView, and Node.js without requiring DOMParser or jsdom).
 */

const NAMED_ENTITIES: Record<string, string> = {
  amp: '&',
  lt: '<',
  gt: '>',
  quot: '"',
  apos: "'",
  nbsp: ' ',
  ndash: '–',
  mdash: '—',
  rsquo: '’',
  lsquo: '‘',
  rdquo: '”',
  ldquo: '“',
  hellip: '…',
  copy: '©',
  middot: '·',
};

export function decodeHtmlEntities(input: string): string {
  if (!input) return '';
  return input
    .replace(/&#x([0-9a-fA-F]+);/g, (_, hex) => {
      const code = parseInt(hex, 16);
      return Number.isFinite(code) ? String.fromCodePoint(code) : '';
    })
    .replace(/&#(\d+);/g, (_, dec) => {
      const code = parseInt(dec, 10);
      return Number.isFinite(code) ? String.fromCodePoint(code) : '';
    })
    .replace(/&([a-zA-Z]+);/g, (full, name) => NAMED_ENTITIES[name.toLowerCase()] ?? full);
}

export function stripHtml(raw?: string | null): string {
  if (!raw) return '';
  return decodeHtmlEntities(
    raw
      .replace(/<script[\s\S]*?<\/script>/gi, ' ')
      .replace(/<style[\s\S]*?<\/style>/gi, ' ')
      .replace(/<[^>]+>/g, ' ')
  )
    .replace(/\s+/g, ' ')
    .trim();
}

export function resolveUrl(href: string | undefined | null, baseUrl: string): string | undefined {
  if (!href) return undefined;
  const trimmed = decodeHtmlEntities(href.trim());
  if (!trimmed || trimmed.startsWith('data:') || trimmed.startsWith('javascript:') || trimmed.startsWith('#')) {
    return undefined;
  }
  try {
    const abs = new URL(trimmed, baseUrl).toString();
    return /^https?:\/\//i.test(abs) ? abs : undefined;
  } catch {
    return undefined;
  }
}

export function getAttr(tag: string, attrName: string): string | undefined {
  const re = new RegExp(
    `(?:^|\\s)${attrName}\\s*=\\s*(?:"([^"]*)"|'([^']*)'|([^\\s>]+))`,
    'i'
  );
  const m = tag.match(re);
  if (!m) return undefined;
  return decodeHtmlEntities((m[1] ?? m[2] ?? m[3] ?? '').trim());
}

export function extractTagContents(xmlOrHtml: string, tagName: string): string[] {
  const re = new RegExp(`<${tagName}(?:\\s[^>]*)?>([\\s\\S]*?)<\\/${tagName}>`, 'gi');
  const out: string[] = [];
  let m: RegExpExecArray | null;
  while ((m = re.exec(xmlOrHtml)) !== null) {
    out.push(m[1]);
  }
  return out;
}

export function extractFirstTagText(xmlOrHtml: string, tagName: string): string {
  const re = new RegExp(`<${tagName}(?:\\s[^>]*)?>([\\s\\S]*?)<\\/${tagName}>`, 'i');
  const m = xmlOrHtml.match(re);
  if (!m) return '';
  return stripHtml(m[1].replace(/^<!\[CDATA\[([\s\S]*?)\]\]>$/, '$1'));
}

export function extractSelfClosingOrOpenTags(xmlOrHtml: string, tagName: string): string[] {
  const re = new RegExp(`<${tagName}(?:\\s[^>]*?)?\\/?>`, 'gi');
  const out: string[] = [];
  let m: RegExpExecArray | null;
  while ((m = re.exec(xmlOrHtml)) !== null) {
    out.push(m[0]);
  }
  return out;
}

/**
 * Sanitizes chapter HTML for safe, clean reading inside EpubReader.tsx.
 * Removes scripts, styles, iframes, ads, forms, and navigation chrome while
 * preserving paragraphs, headings, emphasis, and line breaks.
 */
export function sanitizeChapterHtml(rawHtml: string): string {
  return rawHtml
    .replace(/<script[\s\S]*?<\/script>/gi, '')
    .replace(/<style[\s\S]*?<\/style>/gi, '')
    .replace(/<noscript[\s\S]*?<\/noscript>/gi, '')
    .replace(/<iframe[\s\S]*?<\/iframe>/gi, '')
    .replace(/<form[\s\S]*?<\/form>/gi, '')
    .replace(/<nav[\s\S]*?<\/nav>/gi, '')
    .replace(/<aside[\s\S]*?<\/aside>/gi, '')
    .replace(/<button[\s\S]*?<\/button>/gi, '')
    .replace(/<!--[\s\S]*?-->/g, '')
    .replace(/\son[a-z]+\s*=\s*(?:"[^"]*"|'[^']*'|[^\s>]+)/gi, '')
    .trim();
}

/**
 * Converts sanitized chapter HTML into clean paragraphs for EpubReader pagination.
 */
export function htmlToParagraphs(html: string): string[] {
  const cleaned = sanitizeChapterHtml(html);
  const pMatches = cleaned.match(/<(?:p|div|h[1-6]|li|blockquote)(?:\s[^>]*)?>[\s\S]*?<\/(?:p|div|h[1-6]|li|blockquote)>/gi);
  if (pMatches && pMatches.length > 0) {
    const paras = pMatches
      .map((block) => stripHtml(block.replace(/<br\s*\/?>/gi, '\n')))
      .filter((t) => t.length >= 2);
    if (paras.length > 0) return paras;
  }
  return stripHtml(cleaned.replace(/<br\s*\/?>/gi, '\n\n'))
    .split(/\n{2,}/)
    .map((s) => s.trim())
    .filter((s) => s.length >= 2);
}

export function formatAuthorName(raw?: string | null): string {
  if (!raw) return 'Unknown Author';
  const cleaned = stripHtml(raw).trim();
  if (!cleaned) return 'Unknown Author';
  if (cleaned.includes(',') && !cleaned.includes(' and ')) {
    const [last, first] = cleaned.split(',', 2).map((s) => s.trim());
    if (first && last && first.length < 40 && last.length < 40) {
      return `${first} ${last}`;
    }
  }
  return cleaned;
}

export function parseFileSizeToMb(label?: string): number | undefined {
  if (!label) return undefined;
  const m = label.match(/(\d+(?:\.\d+)?)\s*(gb|mb|kb|b)\b/i);
  if (!m) return undefined;
  const val = parseFloat(m[1]);
  const unit = m[2].toLowerCase();
  if (!Number.isFinite(val)) return undefined;
  if (unit === 'gb') return +(val * 1024).toFixed(1);
  if (unit === 'mb') return +val.toFixed(1);
  if (unit === 'kb') return +(val / 1024).toFixed(2);
  return +(val / (1024 * 1024)).toFixed(3);
}
