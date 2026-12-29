// ts/fields/emailTokenModel.ts
export type TokenType =
  | 'var' | 'config' | 'customVar' | 'store' | 'media' | 'widget'
  | 'css' | 'inlinecss' | 'protocol' | 'template' | 'other';
export type RegionKind = 'depend' | 'if' | 'for';

export type Segment =
  | { kind: 'text'; value: string }
  | { kind: 'trans'; raw: string; text: string; bindings: string }
  | { kind: 'token'; raw: string; type: TokenType; code: string }
  | { kind: 'block'; raw: string; label: string }
  | { kind: 'open'; raw: string; region: RegionKind; cond: string }
  | { kind: 'else'; raw: string }
  | { kind: 'close'; raw: string; region: RegionKind };

// One directive: {{ ... }} with no nested braces. Global, matchAll-driven.
const DIRECTIVE = /\{\{\s*([\/a-zA-Z]+)([^{}]*)\}\}/g;
const TOKEN_TYPES: TokenType[] = ['var','config','customVar','store','media','widget','css','inlinecss','protocol','template'];

function firstQuoted(body: string): { text: string; rest: string } | null {
  const m = body.match(/^\s*"((?:[^"\\]|\\.)*)"\s*/) ?? body.match(/^\s*'((?:[^'\\]|\\.)*)'\s*/);
  if (!m) return null;
  const text = (m[1] ?? '').replace(/\\(["'\\])/g, '$1');
  return { text, rest: body.slice(m[0].length).trim() };
}

export function parseEmailBody(source: string): Segment[] {
  const out: Segment[] = [];
  let last = 0;
  for (const m of source.matchAll(DIRECTIVE)) {
    const raw = m[0];
    const name = (m[1] ?? '').trim();
    const body = (m[2] ?? '').trim();
    const start = m.index ?? 0;
    if (start > last) out.push({ kind: 'text', value: source.slice(last, start) });
    last = start + raw.length;

    if (name === 'trans') {
      const q = firstQuoted(body);
      if (q) out.push({ kind: 'trans', raw, text: q.text, bindings: q.rest });
      else out.push({ kind: 'text', value: raw }); // malformed → text
    } else if (name === 'layout' || name === 'block') {
      const label = name === 'layout'
        ? (body.match(/handle=["']?([^"'\s}]+)/)?.[1] ?? 'layout')
        : (body.match(/(?:id|class)=["']?([^"'\s}]+)/)?.[1] ?? 'block');
      out.push({ kind: 'block', raw, label });
    } else if (name === 'depend' || name === 'if' || name === 'for') {
      out.push({ kind: 'open', raw, region: name, cond: body });
    } else if (name === 'else') {
      out.push({ kind: 'else', raw });
    } else if (name === '/depend' || name === '/if' || name === '/for') {
      out.push({ kind: 'close', raw, region: name.slice(1) as RegionKind });
    } else if (name === 'var' || TOKEN_TYPES.includes(name as TokenType)) {
      const type = (TOKEN_TYPES.includes(name as TokenType) ? name : 'var') as TokenType;
      const code = body.split(/[\s|]/)[0] || body || name;
      out.push({ kind: 'token', raw, type, code });
    } else {
      out.push({ kind: 'text', value: raw }); // unknown → text
    }
  }
  if (last < source.length) out.push({ kind: 'text', value: source.slice(last) });
  return out;
}

export function escapeAttr(s: string): string {
  return s.replace(/&/g,'&amp;').replace(/"/g,'&quot;').replace(/</g,'&lt;').replace(/>/g,'&gt;');
}
/**
 * Class applied to each token element. This is NOT decoration — Quill's Parchment
 * registry matches a pasted element to its blot by CLASS (then tagName), never by
 * `data-*`. Every token type therefore needs its own registered class so paste
 * reconstructs the right blot; without them all `<span>` tokens collapse onto one
 * blot. The blot registration in `emailTokenBlots.ts` reads the SAME map, so the
 * class emitted here and the class registered there can never drift.
 * (Per-type visual styling still keys on the `data-token` attribute in CSS.)
 */
export const EMAIL_TOKEN_CLASS = {
  trans: 'nebula-etok-trans',
  token: 'nebula-etok-var',
  ph: 'nebula-etok-ph',
  block: 'nebula-etok-block',
  'region-open': 'nebula-etok-ropen',
  'region-else': 'nebula-etok-relse',
  'region-close': 'nebula-etok-rclose',
} as const;

/**
 * Inline tags allowed to render (and round-trip) inside a `{{trans}}` string.
 * Everything else is dropped to its text — so an authored `<span class="no-link">`
 * or `<a href="mailto:…">` shows as real formatting, while a stray `<script>` can
 * never reach the admin surface.
 */
const TRANS_INLINE_OK = new Set(['A', 'B', 'I', 'EM', 'STRONG', 'U', 'SPAN', 'BR', 'SMALL', 'SUB', 'SUP']);

/**
 * True when a trans string carries authored inline HTML (an allowlisted tag).
 * Magento's `{{trans}}` applies an `escape` modifier by DEFAULT, so a string
 * with `<i>`/`<a>`/… would render as literal tags in the sent email. When this
 * matches, the compiled directive gets `|raw` so the author's bold/italic/links
 * actually render (mirroring what the editor canvas already shows). The tags are
 * confined to the safe inline allowlist above by `transText`, so `|raw` here
 * never emits anything the author couldn't already type into the canvas.
 */
const TRANS_HTML_RE = new RegExp(
  '</?(?:' + [...TRANS_INLINE_OK].map((t) => t.toLowerCase()).join('|') + ')(?:\\s[^>]*)?>',
  'i',
);

/** Safe attributes for an allowlisted inline tag: `class` always; `href` on `<a>`
 * only for benign protocols (plus the `#`, `%…`, `{{…}}` template forms). */
function transInlineAttrs(el: HTMLElement): string {
  let out = '';
  const cls = el.getAttribute('class');
  if (cls) out += ` class="${escapeAttr(cls)}"`;
  if (el.tagName === 'A') {
    const href = (el.getAttribute('href') ?? '').trim();
    if (/^(https?:|mailto:|tel:|#|%|\{\{)/i.test(href)) out += ` href="${escapeAttr(href)}"`;
  }
  return out;
}

/** A text run → escaped text with each `%placeholder` wrapped in a locked chip. */
function phChips(text: string): string {
  return escapeAttr(text).replace(/%[a-zA-Z0-9_]+/g,
    (ph) => `<span class="${EMAIL_TOKEN_CLASS.ph}" data-token="ph" data-ph="${escapeAttr(ph)}">${ph}</span>`);
}

/**
 * Render a trans string's inner HTML for display/edit: an allowlist of inline tags
 * (span/a/b/i/…) renders as REAL formatting, `%placeholder` runs become locked
 * chips, and any other tag is dropped to its text. `transText()` is the exact
 * inverse — `transText(host(renderTransInner(x))) === x` for allowlisted markup.
 */
export function renderTransInner(text: string): string {
  const parsed = new DOMParser().parseFromString(`<div id="t">${text}</div>`, 'text/html');
  const root = parsed.getElementById('t');
  if (!root) return phChips(text);
  const render = (node: Node): string => {
    if (node.nodeType === Node.TEXT_NODE) return phChips(node.textContent ?? '');
    if (!(node instanceof HTMLElement)) return '';
    if (node.tagName === 'BR') return '<br>';
    const inner = Array.from(node.childNodes).map(render).join('');
    if (TRANS_INLINE_OK.has(node.tagName)) {
      const tag = node.tagName.toLowerCase();
      return `<${tag}${transInlineAttrs(node)}>${inner}</${tag}>`;
    }
    return inner; // disallowed wrapper: keep its rendered children, drop the tag
  };
  return Array.from(root.childNodes).map(render).join('');
}
type MarkupState = 'text' | 'tag' | 'double' | 'single' | 'comment';

/**
 * Follow markup through a run of source, so a directive after it can be told apart as
 * content, part of a tag, or part of a comment.
 *
 * @param text Source without directives.
 * @param from Where the previous run ended.
 * @returns Where this run ends.
 */
function advanceMarkup(text: string, from: MarkupState): MarkupState {
  let state = from;
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (state === 'text') {
      if (text.startsWith('<!--', i)) {
        state = 'comment';
        i += 3;
      } else if (c === '<' && /[a-z/!]/i.test(text[i + 1] ?? '')) {
        state = 'tag';
      }
    } else if (state === 'comment') {
      if (text.startsWith('-->', i)) {
        state = 'text';
        i += 2;
      }
    } else if (state === 'tag') {
      if (c === '>') state = 'text';
      else if (c === '"') state = 'double';
      else if (c === "'") state = 'single';
    } else if (c === (state === 'double' ? '"' : "'")) {
      state = 'tag';
    }
  }
  return state;
}

/** Matches source that ends inside a paragraph, heading or list item. */
const OPEN_LINE_RE = /<(p|li|h[1-6])\b[^>]*>(?:(?!<\/\1>)[\s\S])*$/i;

/** How {@link tokenizeEmailBody} shows directives. */
export interface TokenizeOptions {
  /**
   * Leave a `{{layout}}` or `{{block}}` inside a line as text. Its card is a block element, which
   * would split the line in two.
   */
  keepBlocksInLines?: boolean;
}

/**
 * Render source as editor HTML, each content directive as its typed token. A directive inside
 * a tag or a comment stays text: a token there would put markup inside an attribute value.
 */
export function tokenizeEmailBody(source: string, options: TokenizeOptions = {}): string {
  let state: MarkupState = 'text';
  let end = 0;
  return parseEmailBody(source).map((s) => {
    const start = end;
    end += s.kind === 'text' ? s.value.length : s.raw.length;
    if (s.kind !== 'text' && state !== 'text') {
      if (state === 'double') return s.raw.replace(/"/g, '&quot;');
      if (state === 'single') return s.raw.replace(/'/g, '&#39;');
      return s.raw;
    }
    switch (s.kind) {
      case 'text':
        state = advanceMarkup(s.value, state);
        return s.value;
      case 'trans':
        return `<span class="${EMAIL_TOKEN_CLASS.trans}" data-token="trans" data-src="${escapeAttr(s.raw)}"`
          + ` data-bindings="${escapeAttr(s.bindings)}" data-text="${escapeAttr(s.text)}">`
          + renderTransInner(s.text) + `</span>`;
      case 'token':
        return `<span class="${EMAIL_TOKEN_CLASS.token}" data-token="${s.type}" data-src="${escapeAttr(s.raw)}" data-code="${escapeAttr(s.code)}">`
          + escapeAttr(s.code) + `</span>`;
      case 'block':
        if (options.keepBlocksInLines && OPEN_LINE_RE.test(source.slice(0, start))) return escapeText(s.raw);
        return `<div class="${EMAIL_TOKEN_CLASS.block}" data-token="block" data-src="${escapeAttr(s.raw)}" data-label="${escapeAttr(s.label)}"></div>`;
      case 'open':
        return `<span class="${EMAIL_TOKEN_CLASS['region-open']}" data-token="region-open" data-src="${escapeAttr(s.raw)}" data-region="${s.region}" data-cond="${escapeAttr(s.cond)}"></span>`;
      case 'else':
        return `<span class="${EMAIL_TOKEN_CLASS['region-else']}" data-token="region-else" data-src="${escapeAttr(s.raw)}"></span>`;
      case 'close':
        return `<span class="${EMAIL_TOKEN_CLASS['region-close']}" data-token="region-close" data-src="${escapeAttr(s.raw)}" data-region="${s.region}"></span>`;
    }
  }).join('');
}

/**
 * A trans chip's current source, read from its live DOM — the exact inverse of
 * `renderTransInner`: a `%placeholder` marker (`data-token="ph"`) contributes its
 * `data-ph`; an allowlisted inline tag is preserved (with safe attrs) and walked;
 * any other element is dropped to its inner content; text nodes contribute their
 * text. Preserving inline markup here is what keeps a wording edit's `<span>`/`<a>`
 * formatting intact through serialize (a plain-text walk would silently strip it).
 */
export function transText(el: HTMLElement): string {
  const walk = (node: Node): string => {
    if (node.nodeType === Node.TEXT_NODE) return node.textContent ?? '';
    if (!(node instanceof HTMLElement)) return '';
    if (node.dataset.token === 'ph') return node.dataset.ph ?? node.textContent ?? '';
    const inner = Array.from(node.childNodes).map(walk).join('');
    if (node.tagName === 'BR') return '<br>';
    if (TRANS_INLINE_OK.has(node.tagName)) {
      const tag = node.tagName.toLowerCase();
      return `<${tag}${transInlineAttrs(node)}>${inner}</${tag}>`;
    }
    return inner;
  };
  return Array.from(el.childNodes).map(walk).join('');
}
/**
 * The `|raw` a trans needs when its text carries inline HTML, because Magento escapes a trans
 * by default. Empty when the bindings already have a modifier: only the first `|` is read.
 *
 * @param text The trans text.
 * @param bindings Everything after the text.
 * @returns ` |raw` or an empty string.
 */
export function transRawModifier(text: string, bindings: string): string {
  return TRANS_HTML_RE.test(text) && !bindings.includes('|') ? ' |raw' : '';
}
export function escapeText(s: string): string {
  return s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
}
/** How {@link serializeEmailBody} writes tokens back. */
export interface SerializeOptions {
  /**
   * Write a `{{trans}}` nobody edited exactly as it was authored. Without it every trans is
   * normalized (double quotes, `|raw` added for inline HTML), which the block builder relies on.
   */
  verbatimTrans?: boolean;
  /** Write a text node outside the tokens. The default only escapes it. */
  writeText?: (node: Node) => string;
}

/** The authored directive of a trans box, or null once its text or bindings were edited. */
function untouchedTrans(n: HTMLElement): string | null {
  const raw = n.dataset.src;
  if (!raw) return null;
  const [segment] = parseEmailBody(raw);
  return segment?.kind === 'trans'
    && segment.text === n.dataset.text
    && segment.bindings === (n.dataset.bindings ?? '') ? raw : null;
}

function serializeNode(n: Node, options: SerializeOptions): string {
  if (n.nodeType === Node.TEXT_NODE) return options.writeText?.(n) ?? escapeText(n.textContent ?? '');
  if (n.nodeType === Node.COMMENT_NODE) return `<!--${n.textContent ?? ''}-->`;
  if (!(n instanceof HTMLElement)) return '';
  const token = n.dataset.token;
  if (token === 'trans') {
    const untouched = options.verbatimTrans ? untouchedTrans(n) : null;
    if (untouched !== null) return untouched;
    const b = n.dataset.bindings ?? '';
    // `data-text` is the clean editable string (the popup writes it). Prefer it over
    // walking childNodes: Quill wraps an atomic embed's content in guard nodes (U+FEFF),
    // which walking would fold into the emitted directive. transText stays as a fallback
    // for a plain DOM element that has no data-text.
    const src = n.dataset.text ?? transText(n);
    const text = src.replace(/([\\"])/g, '\\$1');
    return `{{trans "${text}"${b ? ' ' + b : ''}${transRawModifier(src, b)}}}`;
  }
  if (token && token !== 'ph') return n.dataset.src ?? ''; // token/block/region-* → verbatim
  // ordinary element: reserialize with its children walked (so nested tokens survive)
  const inner = Array.from(n.childNodes).map((child) => serializeNode(child, options)).join('');
  const tag = n.tagName.toLowerCase();
  const attrs = Array.from(n.attributes)
    .filter((a) => a.name !== 'contenteditable' && !a.name.startsWith('data-token'))
    .map((a) => ` ${a.name}="${escapeAttr(a.value)}"`).join('');
  const VOID = new Set(['area','base','br','col','embed','hr','img','input','link','meta','param','source','track','wbr']);
  return VOID.has(tag) ? `<${tag}${attrs}>` : `<${tag}${attrs}>${inner}</${tag}>`;
}
export function serializeEmailBody(root: HTMLElement, options: SerializeOptions = {}): string {
  return Array.from(root.childNodes).map((child) => serializeNode(child, options)).join('');
}
