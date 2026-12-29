/**
 * What the email Visual tab may hand back as template source.
 *
 * Quill keeps its own document model and drops whatever does not fit it: tables with content,
 * wrappers, classes on paragraphs, line breaks between blocks. So a template is only editable
 * when the untouched editor rebuilds its source byte for byte.
 */
import { escapeText, parseEmailBody, serializeEmailBody } from './emailTokenModel';

const EMPTY_DOCUMENT = '<p><br></p>';
const QUILL_LINK_ATTRIBUTES = 'rel="noopener noreferrer" target="_blank"';

/** The tags Quill treats as one line of text. */
const LINES = new Set(['P', 'LI', 'H1', 'H2', 'H3', 'H4', 'H5', 'H6', 'BLOCKQUOTE', 'DIV', 'TD']);

/** A template body without the whitespace around it, which Quill never keeps. */
export interface FramedSource {
    lead: string;
    body: string;
    trail: string;
}

/**
 * Split off the surrounding whitespace. `lead + body + trail` is always the input.
 *
 * @param source The template body.
 * @returns The three parts.
 */
export function frameSource(source: string): FramedSource {
    const body = source.trim();
    const start = body === '' ? source.length : source.indexOf(body);

    return { lead: source.slice(0, start), body, trail: source.slice(start + body.length) };
}

/** Quill marks the caret with an element of its own after a format is switched on or off. */
function removeCaretMarks(root: HTMLElement): void {
    root.querySelectorAll('.ql-cursor').forEach((mark) => {
        let parent = mark.parentElement;
        mark.replaceWith((mark.textContent ?? '').replace(/\uFEFF/g, ''));
        while (parent && parent !== root && !LINES.has(parent.tagName) && parent.children.length === 0 && parent.textContent === '') {
            const empty: HTMLElement = parent;
            parent = empty.parentElement;
            empty.remove();
        }
        if (parent && parent !== root && parent.children.length === 0 && parent.textContent === '') {
            parent.append(document.createElement('br'));
        }
    });
}

/** Quill stores every list as `<ol>` with the kind on each item. Mail clients need the real tag. */
function restoreLists(root: HTMLElement): void {
    root.querySelectorAll('ol').forEach((list) => {
        const items = Array.from(list.children);
        const isKnown = (item: Element): boolean =>
            ['ordered', 'bullet'].includes(item.getAttribute('data-list') ?? '');
        if (items.length === 0 || !items.every(isKnown)) {
            return;
        }

        let run: HTMLElement | null = null;
        items.forEach((item) => {
            const tag = item.getAttribute('data-list') === 'bullet' ? 'ul' : 'ol';
            if (run?.localName !== tag) {
                run = document.createElement(tag);
                list.before(run);
            }
            item.removeAttribute('data-list');
            run.append(item);
        });
        list.remove();
    });
}


/**
 * Write a text node so that Quill reads the same text back. It drops spaces at the edges of a
 * line and every space after the first in a row, unless they are `&nbsp;`.
 *
 * @param node A text node outside the tokens.
 * @returns The text as template source.
 */
function writeText(node: Node): string {
    const text = (node.textContent ?? '').replace(/\uFEFF/g, '').replace(/\s/g, ' ');
    const isInLine = LINES.has(node.parentElement?.tagName ?? '');
    const opensLine = isInLine && node.previousSibling === null;
    const closesLine = isInLine && node.nextSibling === null;
    const segments = parseEmailBody(text);

    return segments.map((segment, index) => {
        if (segment.kind !== 'text') {
            return escapeText(segment.raw);
        }
        const { value } = segment;

        return escapeText(value).replace(/ +/g, (run, offset: number, whole: string) => {
            const isAtStart = opensLine && index === 0 && offset === 0;
            const isAtEnd = closesLine && index === segments.length - 1 && offset + run.length === whole.length;

            return isAtStart || isAtEnd
                ? '&nbsp;'.repeat(run.length)
                : ` ${'&nbsp;'.repeat(run.length - 1)}`;
        });
    }).join('');
}

/**
 * Write Quill's document as template source.
 *
 * @param root The editor root. It is not changed.
 * @param framed The source the editor was loaded with.
 * @returns The template body, with its original surrounding whitespace.
 */
export function rebuildSource(root: HTMLElement, framed: FramedSource): string {
    const copy = root.cloneNode(true) as HTMLElement;
    copy.querySelectorAll('.ql-ui').forEach((element) => element.remove());
    removeCaretMarks(copy);
    copy.normalize();
    restoreLists(copy);
    if (!framed.body.includes(QUILL_LINK_ATTRIBUTES)) {
        copy.querySelectorAll('a[href]').forEach((link) => {
            link.removeAttribute('rel');
            link.removeAttribute('target');
        });
    }

    const body = serializeEmailBody(copy, { verbatimTrans: true, writeText });
    const isEmpty = body === EMPTY_DOCUMENT && framed.body !== EMPTY_DOCUMENT;

    return framed.lead + (isEmpty ? '' : body) + framed.trail;
}
