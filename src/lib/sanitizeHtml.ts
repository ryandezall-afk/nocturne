/**
 * Strict allowlist HTML sanitizer for untrusted EPUB XHTML and web-novel chapters
 * rendered inside EpubReader.tsx.
 *
 * Uses DOMParser in browser/WebView runtimes and falls back to conservative
 * tag/attribute stripping in non-DOM runtimes (e.g. Node.js unit tests).
 */

const FORBIDDEN_TAGS = new Set([
  'script',
  'style',
  'iframe',
  'frame',
  'frameset',
  'object',
  'embed',
  'applet',
  'base',
  'meta',
  'link',
  'head',
  'title',
  'form',
  'input',
  'button',
  'textarea',
  'select',
  'option',
  'noscript',
  'template',
  'foreignobject',
  'math',
  'audio',
  'video',
  'source',
  'track',
  'canvas',
  'portal',
  'slot',
  'animate',
  'animatemotion',
  'animatetransform',
  'set',
]);

const ALLOWED_TAGS = new Set([
  'p',
  'br',
  'hr',
  'h1',
  'h2',
  'h3',
  'h4',
  'h5',
  'h6',
  'div',
  'span',
  'section',
  'article',
  'header',
  'footer',
  'main',
  'blockquote',
  'pre',
  'code',
  'em',
  'strong',
  'b',
  'i',
  'u',
  's',
  'del',
  'ins',
  'sub',
  'sup',
  'small',
  'mark',
  'abbr',
  'cite',
  'q',
  'ruby',
  'rt',
  'rp',
  'ul',
  'ol',
  'li',
  'dl',
  'dt',
  'dd',
  'table',
  'thead',
  'tbody',
  'tfoot',
  'tr',
  'th',
  'td',
  'caption',
  'figure',
  'figcaption',
  'img',
  'svg',
  'image',
  'a',
]);

const GLOBAL_ALLOWED_ATTRS = new Set(['class', 'id', 'dir', 'lang', 'title']);

const TAG_ALLOWED_ATTRS: Record<string, Set<string>> = {
  a: new Set(['href', 'rel', 'target']),
  img: new Set(['src', 'alt', 'width', 'height', 'loading', 'decoding']),
  svg: new Set(['viewbox', 'preserveaspectratio', 'width', 'height']),
  image: new Set(['href', 'xlink:href', 'width', 'height', 'x', 'y', 'preserveaspectratio']),
  td: new Set(['colspan', 'rowspan']),
  th: new Set(['colspan', 'rowspan', 'scope']),
  ol: new Set(['start', 'type']),
};

const SAFE_RASTER_DATA_IMAGE_RE = /^data:image\/(png|jpe?g|gif|webp|avif|bmp);base64,[a-z0-9+/=\s]+$/i;

function normalizeUrlForCheck(raw: string): string {
  // Remove ASCII control characters and whitespace that browsers ignore before scheme parsing
  return raw.replace(/[\u0000-\u0020]+/g, '').trim();
}

export function isSafeLinkUrl(raw: string): boolean {
  const cleaned = normalizeUrlForCheck(raw);
  if (!cleaned) return false;
  if (cleaned.startsWith('#')) return true;
  const lower = cleaned.toLowerCase();
  return (
    lower.startsWith('https://') ||
    lower.startsWith('http://') ||
    lower.startsWith('mailto:')
  );
}

export function isSafeImageUrl(raw: string): boolean {
  const cleaned = normalizeUrlForCheck(raw);
  if (!cleaned) return false;
  const lower = cleaned.toLowerCase();
  if (
    lower.startsWith('blob:') ||
    lower.startsWith('https://') ||
    lower.startsWith('http://')
  ) {
    return true;
  }
  return SAFE_RASTER_DATA_IMAGE_RE.test(cleaned);
}

export function isSafeExternalHttpsUrl(raw: string): boolean {
  const cleaned = normalizeUrlForCheck(raw);
  return /^https:\/\/[^\s]+$/i.test(cleaned);
}

function sanitizeNodeTree(root: Element): void {
  const children = Array.from(root.childNodes);
  for (const node of children) {
    if (node.nodeType === 8) {
      // Remove HTML comments
      node.parentNode?.removeChild(node);
      continue;
    }
    if (node.nodeType !== 1) continue;

    const el = node as Element;
    const tag = el.localName.toLowerCase();

    if (FORBIDDEN_TAGS.has(tag)) {
      el.remove();
      continue;
    }

    // Recurse first so children are sanitized before any unwrap
    sanitizeNodeTree(el);

    if (!ALLOWED_TAGS.has(tag)) {
      // Unwrap disallowed non-dangerous container tags (e.g. <font>, <epub:*>) while preserving text
      const parent = el.parentNode;
      if (parent) {
        while (el.firstChild) {
          parent.insertBefore(el.firstChild, el);
        }
        parent.removeChild(el);
      }
      continue;
    }

    const tagAttrs = TAG_ALLOWED_ATTRS[tag];
    for (const attr of Array.from(el.attributes)) {
      const attrName = attr.name.toLowerCase();
      if (attrName.startsWith('on')) {
        el.removeAttribute(attr.name);
        continue;
      }

      const isAllowed =
        GLOBAL_ALLOWED_ATTRS.has(attrName) || Boolean(tagAttrs?.has(attrName));
      if (!isAllowed) {
        el.removeAttribute(attr.name);
        continue;
      }

      if (tag === 'a' && attrName === 'href') {
        if (!isSafeLinkUrl(attr.value)) {
          el.removeAttribute(attr.name);
        }
      } else if (
        (tag === 'img' && attrName === 'src') ||
        (tag === 'image' && (attrName === 'href' || attrName === 'xlink:href'))
      ) {
        if (!isSafeImageUrl(attr.value)) {
          el.removeAttribute(attr.name);
        }
      }
    }

    if (tag === 'a') {
      const href = el.getAttribute('href');
      if (href && /^https?:\/\//i.test(normalizeUrlForCheck(href))) {
        el.setAttribute('target', '_blank');
        el.setAttribute('rel', 'noopener noreferrer');
      } else {
        el.removeAttribute('target');
        el.removeAttribute('rel');
      }
    }
  }
}

/**
 * Fallback sanitizer for non-DOM environments (Node.js tests without DOMParser).
 */
function sanitizeHtmlFallback(rawHtml: string): string {
  const forbiddenList = Array.from(FORBIDDEN_TAGS).join('|');
  const pairedForbiddenRe = new RegExp(
    `<(${forbiddenList})(?:\\s[^>]*)?>[\\s\\S]*?<\\/\\1>`,
    'gi'
  );
  const singleForbiddenRe = new RegExp(`<\\/?(${forbiddenList})(?:\\s[^>]*)?\\/?>`, 'gi');

  return rawHtml
    .replace(/<!--[\s\S]*?-->/g, '')
    .replace(pairedForbiddenRe, '')
    .replace(singleForbiddenRe, '')
    // Strip inline event handlers even with `/` or whitespace separators
    .replace(/[\s/]+on[a-z0-9_-]+\s*=\s*(?:"[^"]*"|'[^']*'|[^\s>]+)/gi, '')
    // Strip style and srcdoc attributes
    .replace(/[\s/]+(?:style|srcdoc|formaction)\s*=\s*(?:"[^"]*"|'[^']*'|[^\s>]+)/gi, '')
    // Strip dangerous URI schemes in href/src/xlink:href
    .replace(
      /(\b(?:href|src|xlink:href)\s*=\s*)(?:"\s*(?:javascript|vbscript|data:(?!image\/(?:png|jpe?g|gif|webp|avif|bmp);base64,))[^"]*"|'\s*(?:javascript|vbscript|data:(?!image\/(?:png|jpe?g|gif|webp|avif|bmp);base64,))[^']*')/gi,
      ''
    )
    .trim();
}

export function sanitizeReaderHtml(rawHtml?: string | null): string {
  if (!rawHtml) return '';

  if (typeof DOMParser === 'undefined') {
    return sanitizeHtmlFallback(rawHtml);
  }

  try {
    const parser = new DOMParser();
    const doc = parser.parseFromString(rawHtml, 'text/html');
    const body = doc.body;
    if (!body) return '';
    sanitizeNodeTree(body);
    return body.innerHTML;
  } catch {
    return sanitizeHtmlFallback(rawHtml);
  }
}
