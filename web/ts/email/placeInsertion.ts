/**
 * Where an inserted variable or image goes in the source, so that the Visual tab can still
 * edit a template it could edit before.
 */
import { tokenizeEmailBody } from '../fields/emailTokenModel';
import { frameSource } from '../fields/emailVisualDocument';
import { joinTemplateContent, splitTemplateContent } from './templateContent';
import type { SourceChange } from './types';

const CARET = 'data-nebula-caret';

/** The tags a line of its own needs where the caret stands between blocks or list items. */
function wrapForCaret(body: string, at: number, text: string): string {
    const marked = `${body.slice(0, at)}<i ${CARET}></i>${body.slice(at)}`;
    const root = new DOMParser().parseFromString(`<div>${tokenizeEmailBody(marked)}</div>`, 'text/html').body.firstElementChild;
    const parent = root?.querySelector(`[${CARET}]`)?.parentElement;

    if (parent && parent === root) {
        return `<p>${text}</p>`;
    }

    return parent?.matches('ul, ol') ? `<li>${text}</li>` : text;
}

/** What the Visual tab may write differently beside an insertion: spaces and the break of an empty line. */
const BLANK_START = /^(?:\s|&nbsp;|<br>)+/;
const BLANK_END = /(?:\s|&nbsp;|<br>)+$/;

/** True when `content` is `head`, the insertion and `tail`, apart from the blanks beside the insertion. */
function holdsOnlyInsertion(content: string, head: string, inserted: string, tail: string): boolean {
    const kept = head.replace(BLANK_END, '');
    const rest = content.slice(kept.length).replace(BLANK_START, '');

    return content.startsWith(kept)
        && rest.startsWith(inserted)
        && rest.slice(inserted.length).replace(BLANK_START, '') === tail.replace(BLANK_START, '');
}

/**
 * The smallest replacement that turns one source into the other and holds the whole insertion,
 * so that the caret lands after it.
 */
function difference(before: string, after: string, caret: number, inserted: string): SourceChange {
    const shortest = Math.min(before.length, after.length);
    let from = 0;
    while (from < Math.min(shortest, caret) && before[from] === after[from]) {
        from++;
    }
    const longestTail = Math.min(shortest - from, after.length - after.indexOf(inserted, from) - inserted.length);
    let tail = 0;
    while (tail < longestTail && before[before.length - 1 - tail] === after[after.length - 1 - tail]) {
        tail++;
    }

    return { from, to: before.length - tail, text: after.slice(from, after.length - tail) };
}

/**
 * Keep an insertion in the form the Visual tab writes itself. A template it cannot edit, and
 * text outside the content between the header and footer, get the insertion as it is. So does
 * a caret inside a tag, where rebuilding would change the markup around it.
 *
 * @param source The whole template.
 * @param change The insertion at the caret.
 * @param rebuild Rebuilds a body the way the Visual tab writes it.
 * @returns The change to make.
 */
export function placeInsertion(
    source: string,
    change: SourceChange,
    rebuild: (body: string) => string,
): SourceChange {
    const parts = splitTemplateContent(source);
    const start = parts.before.length;
    const end = start + parts.content.length;
    if (change.from !== change.to || change.from < start || change.from > end || rebuild(parts.content) !== parts.content) {
        return change;
    }

    const { lead, body, trail } = frameSource(parts.content);
    const at = Math.min(Math.max(change.from - start - lead.length, 0), body.length);
    const text = wrapForCaret(body, at, change.text);
    const head = lead + body.slice(0, at);
    const tail = body.slice(at) + trail;
    const content = rebuild(head + text + tail);

    return holdsOnlyInsertion(content, head, text, tail) && rebuild(content) === content
        ? difference(source, joinTemplateContent(parts, content), start + head.length, change.text)
        : change;
}
