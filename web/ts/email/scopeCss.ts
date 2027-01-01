/**
 * Prefix every selector in a whole stylesheet with `scope`, so the generated email
 * CSS can be injected into the admin page (over an editor canvas) WITHOUT leaking into
 * the admin. Email CSS styles bare `html`/`body`/`p`/`a`/… — unscoped it would wreck
 * the admin (e.g. `html { font-size: 62.5% }`), so scoping is mandatory and must work
 * across browsers, hence manual prefixing rather than the not-yet-universal `@scope`.
 *
 * Rules:
 * - `html` / `body` / `:root` map to the scope root itself (the canvas IS the body).
 * - `@media` / `@supports` / `@container` bodies are recursed (their inner selectors scoped).
 * - `@font-face` / `@keyframes` / `@page` are emitted verbatim (no selector to scope).
 * - `@import` / `@charset` are dropped (no external loads, no document-level statements).
 * - comments are stripped.
 */
export function scopeCss(css: string, scope: string): string {
    return scopeBlock(css.replace(/\/\*[\s\S]*?\*\//g, ''), scope);
}

const NESTED_AT = /^@(media|supports|container|document)\b/i;
const VERBATIM_AT = /^@(font-face|keyframes|-webkit-keyframes|-moz-keyframes|page)\b/i;

function scopeBlock(css: string, scope: string): string {
    let out = '';
    let i = 0;
    const n = css.length;
    while (i < n) {
        // Skip whitespace between rules.
        while (i < n && /\s/.test(css[i] as string)) {
            i += 1;
        }
        if (i >= n) {
            break;
        }
        // Read the prelude up to the next top-level `{` or `;`.
        let j = i;
        while (j < n && css[j] !== '{' && css[j] !== ';' && css[j] !== '}') {
            j += 1;
        }
        if (j >= n) {
            break;
        }
        if (css[j] === ';' || css[j] === '}') {
            // A statement (e.g. `@import ...;`) — drop @-statements, skip stray `}`.
            i = j + 1;
            continue;
        }
        const prelude = css.slice(i, j).trim();
        // Find the matching close brace for this block.
        let depth = 1;
        let k = j + 1;
        while (k < n && depth > 0) {
            if (css[k] === '{') {
                depth += 1;
            } else if (css[k] === '}') {
                depth -= 1;
            }
            k += 1;
        }
        const inner = css.slice(j + 1, k - 1);

        if (prelude.startsWith('@')) {
            if (NESTED_AT.test(prelude)) {
                out += `${prelude} { ${scopeBlock(inner, scope)} }\n`;
            } else if (VERBATIM_AT.test(prelude)) {
                out += `${prelude} { ${inner.trim()} }\n`;
            }
            // else: unknown at-rule — drop it.
        } else {
            const selectors = splitSelectors(prelude)
                .map((s) => prefixSelector(s, scope))
                .filter((s) => s !== '')
                .join(', ');
            if (selectors !== '') {
                out += `${selectors} { ${inner.trim()} }\n`;
            }
        }
        i = k;
    }
    return out;
}

/** Split a selector list on top-level commas (not inside :not(), [attr], strings). */
function splitSelectors(list: string): string[] {
    const parts: string[] = [];
    let depth = 0;
    let current = '';
    for (const ch of list) {
        if (ch === '(' || ch === '[') {
            depth += 1;
        } else if (ch === ')' || ch === ']') {
            depth -= 1;
        }
        if (ch === ',' && depth === 0) {
            parts.push(current);
            current = '';
        } else {
            current += ch;
        }
    }
    parts.push(current);
    return parts;
}

function prefixSelector(selector: string, scope: string): string {
    const s = selector.trim();
    if (s === '') {
        return '';
    }
    // A leading html/body/:root maps to the scope root (the editor is the body).
    const rootless = s.replace(/^(?:html|body|:root)\b\s*/i, '');
    if (rootless === '') {
        return scope;
    }
    if (rootless !== s) {
        return `${scope} ${rootless}`;
    }
    return `${scope} ${s}`;
}
