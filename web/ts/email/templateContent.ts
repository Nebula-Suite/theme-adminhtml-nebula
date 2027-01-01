/**
 * Split a transactional email body into the editable MIDDLE content and the
 * header/footer includes that wrap it.
 *
 * A transactional template is `{{template config_path="design/email/header_template"}}`,
 * then the body, then `{{template config_path="design/email/footer_template"}}`.
 * The Visual tab may only touch the middle — the header/footer are
 * edited separately (their own editor modes), and their `{{template …}}` include
 * directives must survive verbatim. So we carve the body at those two markers and
 * only ever hand it `content`; `before`/`after` are spliced back untouched.
 *
 * PARTIAL chrome is tolerated: a header-only template still gets its include
 * carved into `before` (content = everything after it), a footer-only template
 * gets its include carved into `after` (content = everything before it) — so a
 * lone include can never end up inside the editable middle and be reformatted
 * away. The footer marker is only searched AFTER the header include; a footer
 * that precedes the header is not a wrap marker and stays verbatim inside
 * `before`. When no marker is present at all the whole body is content.
 *
 * INVARIANT (shared with decomposeTemplate and the code editor's Visual tab):
 * `before + content + after === source` — `join(split(x)) === x` holds
 * byte-for-byte for EVERY input shape (both/header-only/footer-only/neither).
 */
export interface TemplateParts {
    before: string;
    content: string;
    after: string;
}

// Quote-tolerant and whitespace-tolerant (Magento's directive Tokenizer accepts
// `config_path = "…"` and `{{ template`): the ONE definition of the chrome
// include directives — decompose.ts and chromeDoc.ts share these so "is the
// include present?" can never disagree between the split, the decompose
// collapse and the chrome toggle.
export const HEADER_INCLUDE =
    /\{\{\s*template\s+config_path\s*=\s*["']design\/email\/header_template["']\s*\}\}/;
export const FOOTER_INCLUDE =
    /\{\{\s*template\s+config_path\s*=\s*["']design\/email\/footer_template["']\s*\}\}/;

export function splitTemplateContent(source: string): TemplateParts {
    const header = HEADER_INCLUDE.exec(source);
    const contentStart = header ? header.index + header[0].length : 0;

    // Search the footer only AFTER the header include (when one is present), so
    // an out-of-order footer is treated as ordinary (protected) `before` text.
    const footer = FOOTER_INCLUDE.exec(source.slice(contentStart));
    const contentEnd = footer ? contentStart + footer.index : source.length;

    return {
        before: source.slice(0, contentStart),
        content: source.slice(contentStart, contentEnd),
        after: source.slice(contentEnd),
    };
}

/** Re-assemble a full body from its parts and a (possibly edited) middle content. */
export function joinTemplateContent(parts: TemplateParts, content: string): string {
    return parts.before + content + parts.after;
}
