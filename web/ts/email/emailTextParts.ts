/**
 * Splits an email template into the texts a merchant may edit and the layout around them.
 *
 * The parts are ranges in the source and together cover it completely, so an edit can replace
 * one text and leave every other character alone. Directives are read by Magento's own rules
 * (`Magento\Email\Model\Template\Filter`).
 */

export type EmailTemplateType = 'html' | 'text';

/**
 * How a text is stored:
 * - `html`: printed as it is, so entities count and special characters need them.
 * - `escaped`: Magento escapes it when it prints it, but leaves entities alone.
 * - `plain`: no entities at all, in a template of type text.
 */
export type EmailTextEncoding = 'html' | 'escaped' | 'plain';

/** A text the merchant may edit. */
export interface EmailTextPart {
    kind: 'text';
    start: number;
    end: number;
    encoding: EmailTextEncoding;
    /** The quote around the `{{trans}}` string that holds the text, or null for literal text. */
    quote: string | null;
    /** True for a text inside an HTML attribute, such as a title. */
    inAttribute: boolean;
    /** True when Magento HTML escapes this text in a text template, so the mail shows entities. */
    sentAsEntities?: boolean;
}

/**
 * A range that stays as it is. `code` is a style or script element, `placeholder` a `%name` in a
 * `{{trans}}` string, and `gap` the whitespace and punctuation outside the texts.
 */
export interface EmailLockedPart {
    kind: 'tag' | 'directive' | 'comment' | 'code' | 'placeholder' | 'gap';
    start: number;
    end: number;
    /** True for a `{{trans}}` that Magento cannot read and prints as nothing. */
    unreadable?: boolean;
}

export type EmailPart = EmailTextPart | EmailLockedPart;

type LockedKind = EmailLockedPart['kind'];
type TextFormat = Pick<EmailTextPart, 'encoding' | 'quote' | 'inAttribute' | 'sentAsEntities'>;

/** The spaces HTML collapses. `\s` would also match a non breaking space, which is text. */
const EDGE_SPACE = /^[ \t\r\n\f]*|[ \t\r\n\f]*$/g;
const ENTITY = /&#?\w+;/g;
const TRANS = /^\{\{trans(?![a-z])/i;

/** `Filter::TRANS_DIRECTIVE_REGEX`: the closing quote is followed by whitespace or the end. */
const TRANS_STRING = /^(\s*(['"]))([\s\S]*?)(?<!\\)\2(\s[\s\S]*)?$/;

/**
 * Find the end of the directive that opens at `start`. Magento stops at the first `}}`, quoted or not.
 *
 * @returns The index after the closing braces, or -1 when the directive is not closed.
 */
function directiveEnd(source: string, start: number): number {
    const close = source.indexOf('}}', start + 2);
    const nested = source.indexOf('{{', start + 2);

    return close === -1 || (nested !== -1 && nested < close) ? -1 : close + 2;
}

/** Collects the parts of one template in source order. */
class PartList {
    readonly parts: EmailPart[] = [];

    constructor(private readonly source: string, private readonly type: EmailTemplateType) {}

    /** Add a locked range. An empty range is left out. */
    lock(kind: LockedKind, start: number, end: number): void {
        if (end > start) {
            this.parts.push({ kind, start, end });
        }
    }

    /** Add a text without the whitespace at its edges, which stays locked. */
    text(start: number, end: number, format: TextFormat): void {
        const [lead = '', trail = ''] = this.source.slice(start, end).match(EDGE_SPACE) ?? [];
        this.lock('gap', start, start + lead.length);
        this.parts.push({ kind: 'text', start: start + lead.length, end: end - trail.length, ...format });
        this.lock('gap', end - trail.length, end);
    }

    /** Add what stands between tags and directives. It is a text when it holds a letter or digit. */
    literal(start: number, end: number): void {
        const raw = this.source.slice(start, end);
        const visible = this.type === 'html' ? raw.replace(ENTITY, '') : raw;
        if (/[\p{L}\p{N}]/u.test(visible)) {
            this.text(start, end, { encoding: this.type === 'html' ? 'html' : 'plain', quote: null, inAttribute: false });
        } else {
            this.lock('gap', start, end);
        }
    }

    /** Add a directive. Only the string of a `{{trans}}` holds texts. */
    directive(start: number, end: number, inAttribute: boolean): void {
        const opening = TRANS.exec(this.source.slice(start, end));
        if (!opening) {
            this.lock('directive', start, end);
            return;
        }

        const bodyStart = start + opening[0].length;
        const [body = '', ...modifiers] = this.source.slice(bodyStart, end - 2).split('|');
        const [, before = '', quote = '', text = '', bindings = ''] = TRANS_STRING.exec(body) ?? [];
        if (text === '') {
            this.parts.push({ kind: 'directive', start, end, unreadable: true });
            return;
        }

        const isEscaped = modifiers.length === 0 || modifiers.some((modifier) => modifier.split(':')[0] === 'escape');
        const encoding = this.type === 'text' ? 'plain' : isEscaped ? 'escaped' : 'html';
        const textStart = bodyStart + before.length;
        this.lock('directive', start, textStart);
        const sentAsEntities = this.type === 'text' && isEscaped;
        this.translation(textStart, text, bindings, { encoding, quote, inAttribute, sentAsEntities });
        this.lock('directive', textStart + text.length, end);
    }

    /** Add the string of a `{{trans}}`, split at its placeholders and, in HTML, its tags. */
    private translation(start: number, text: string, bindings: string, format: TextFormat): void {
        const names = [...bindings.matchAll(/(\w+)\s*=/g)].map(([, name = '']) => name);
        // Longest first, so that %name does not match the start of %name_full.
        names.sort((a, b) => b.length - a.length);
        const placeholder = `%(?:${[...names, '\\d+'].join('|')})`;
        const locked = new RegExp(format.encoding === 'html' ? `<[a-z/!][^>]*>|${placeholder}` : placeholder, 'gi');

        let last = 0;
        const addText = (end: number): void => {
            if (/[^ \t\r\n\f]/.test(text.slice(last, end))) {
                this.text(start + last, start + end, format);
            } else {
                this.lock('gap', start + last, start + end);
            }
        };
        for (const match of text.matchAll(locked)) {
            const end = match.index + match[0].length;
            addText(match.index);
            this.lock(match[0].startsWith('<') ? 'tag' : 'placeholder', start + match.index, start + end);
            last = end;
        }
        addText(text.length);
    }

    /**
     * Add the tag that opens at `start`. Directives in it are skipped whole, because their quotes
     * and brackets do not belong to the tag.
     *
     * @returns The index after the tag, or -1 when it is not closed.
     */
    tag(start: number): number {
        let quote = '';
        let locked = start;
        let at = start + 1;
        while (at < this.source.length) {
            const char = this.source.charAt(at);
            if (this.source.startsWith('{{', at)) {
                const end = directiveEnd(this.source, at);
                if (end === -1) {
                    return -1;
                }
                if (TRANS.test(this.source.slice(at, end))) {
                    this.lock('tag', locked, at);
                    this.directive(at, end, true);
                    locked = end;
                }
                at = end;
                continue;
            }
            at++;
            if (quote !== '') {
                quote = char === quote ? '' : quote;
            } else if (char === '"' || char === "'") {
                quote = char;
            } else if (char === '>') {
                this.lock('tag', locked, at);
                return at;
            }
        }

        return -1;
    }
}

/** The index after the first match of `pattern` from `start`, or -1. */
function endOf(pattern: RegExp, source: string, start: number): number {
    const search = new RegExp(pattern, 'gi');
    search.lastIndex = start;

    return search.exec(source) ? search.lastIndex : -1;
}

/**
 * Split a template into its texts and the locked parts around them.
 *
 * @param source The template source.
 * @param type The template type. A text template has no tags or entities.
 * @returns Parts that cover the source without holes, or null when a tag, comment or directive is
 *     not closed, because then nothing after it can be told apart.
 */
export function splitEmailParts(source: string, type: EmailTemplateType = 'html'): EmailPart[] | null {
    const list = new PartList(source, type);
    const boundary = type === 'html' ? /<!--|<(style|script)\b|<[a-z/!]|\{\{/gi : /\{\{/g;

    let at = 0;
    for (let match = boundary.exec(source); match; match = boundary.exec(source)) {
        const start = match.index;
        list.literal(at, start);

        if (match[0] === '{{') {
            at = directiveEnd(source, start);
            if (at !== -1) {
                list.directive(start, at, false);
            }
        } else if (match[0] === '<!--') {
            at = endOf(/-->/, source, start + 4);
            list.lock('comment', start, at);
        } else if (match[1]) {
            at = endOf(new RegExp(`</${match[1]}\\b[^>]*>`), source, start);
            list.lock('code', start, at);
        } else {
            at = list.tag(start);
        }

        if (at === -1) {
            return null;
        }
        boundary.lastIndex = at;
    }
    list.literal(at, source.length);

    return list.parts;
}
