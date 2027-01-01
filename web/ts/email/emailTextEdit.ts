/**
 * Reads and replaces one text of an email template. Everything outside that text stays as it is.
 */
import { splitEmailParts } from './emailTextParts';
import type { EmailPart, EmailTemplateType, EmailTextPart } from './emailTextParts';

/**
 * Why an edit was refused:
 * - `empty`: nothing readable is left.
 * - `character`: this text cannot hold one of the typed characters.
 * - `structure`: the result would read as something other than what was typed.
 */
export type EmailTextRefusal = 'empty' | 'character' | 'structure';

export type EmailTextResult = { ok: true; source: string } | { ok: false; reason: EmailTextRefusal };

/** One shown character and the source range it came from. */
interface ShownChar {
    char: string;
    start: number;
    end: number;
}

const SPACES = /[ \t\r\n\f]+/g;
const TOKEN = /&(?:#\d+|#x[\da-f]+|\w+);|\\[\s\S]|\r\n|[ \t\r\n\f]+|[\s\S]/gi;
const ENTITIES: Record<string, string> = {
    '<': '&lt;',
    '>': '&gt;',
    '&': '&amp;',
    '\u00a0': '&nbsp;',
    '{': '&#123;',
    '}': '&#125;',
};

/** Decode one entity. A name HTML does not know comes back unchanged. */
function decodeEntity(entity: string): string {
    const field = document.createElement('textarea');
    field.innerHTML = entity;

    return field.value;
}

/** The characters a text shows, each with its range relative to the start of the text. */
function showChars(raw: string, part: EmailTextPart): ShownChar[] {
    const shown: ShownChar[] = [];
    const add = (text: string, start: number, end: number): void => {
        for (let i = 0; i < text.length; i++) {
            shown.push({ char: text.charAt(i), start, end });
        }
    };
    const addEach = (text: string, start: number): void => {
        for (let i = 0; i < text.length; i++) {
            add(text.charAt(i), start + i, start + i + 1);
        }
    };

    for (const { 0: token, index } of raw.matchAll(TOKEN)) {
        const end = index + token.length;
        if (token.length > 1 && token.startsWith('&')) {
            const decoded = part.encoding === 'plain' ? token : decodeEntity(token);
            if (decoded === token) {
                addEach(token, index);
            } else {
                add(decoded, index, end);
            }
        } else if (token.length > 1 && token.startsWith('\\')) {
            if (part.quote === null) {
                addEach(token, index);
            } else {
                add(token.charAt(1), index, end);
            }
        } else if (/^[ \t\r\n\f]/.test(token) && part.encoding !== 'plain') {
            add(' ', index, end);
        } else if (token === '\r\n') {
            add('\n', index, end);
        } else {
            addEach(token, index);
        }
    }

    return shown;
}

/**
 * The text as the merchant reads it, without entities, escapes and source line breaks.
 *
 * @param source The template source.
 * @param part One of its texts.
 */
export function readEmailText(source: string, part: EmailTextPart): string {
    return showChars(source.slice(part.start, part.end), part).map(({ char }) => char).join('');
}

/** Write `typed.slice(from, to)` the way the text stores it. */
function encode(typed: string, from: number, to: number, part: EmailTextPart): string {
    let encoded = '';
    for (let i = from; i < to; i++) {
        const char = typed.charAt(i);
        if (part.encoding === 'html') {
            encoded += ENTITIES[char] ?? char;
        } else if (part.encoding === 'escaped') {
            const isMarkup = char === '<' || char === '>';
            const isLoneAmpersand = char === '&' && !/^&#?\w+;/.test(typed.slice(i));
            encoded += isMarkup || isLoneAmpersand ? char : ENTITIES[char] ?? char;
        } else {
            encoded += char;
        }
    }
    if (part.quote === null) {
        return encoded;
    }

    if (part.encoding === 'plain') {
        encoded = encoded.replace(/\\/g, '\\\\');
    } else {
        // Magento does not close a string after a backslash, even an escaped one.
        encoded = encoded.replace(/\\/g, '&#92;').replace(/\|/g, '&#124;');
    }
    if (part.inAttribute && part.encoding === 'html') {
        encoded = encoded.replace(/"/g, '&quot;').replace(/'/g, '&#39;');
    }

    return encoded.replaceAll(part.quote, `\\${part.quote}`);
}

/** Replace only the characters that differ, so the source around them keeps its form. */
function replaceChanged(source: string, part: EmailTextPart, typed: string): string {
    const shown = showChars(source.slice(part.start, part.end), part);
    const shortest = Math.min(shown.length, typed.length);

    let head = 0;
    while (head < shortest && shown[head]?.char === typed.charAt(head)) {
        head++;
    }
    let tail = 0;
    while (tail < shortest - head && shown[shown.length - 1 - tail]?.char === typed.charAt(typed.length - 1 - tail)) {
        tail++;
    }
    // One entity can stand for two characters, such as an emoji. It is replaced whole.
    const splitsEntity = (at: number): boolean => at > 0 && at < shown.length && shown[at - 1]?.start === shown[at]?.start;
    while (splitsEntity(head)) {
        head--;
    }
    while (splitsEntity(shown.length - tail)) {
        tail--;
    }

    const length = part.end - part.start;
    const from = shown[head]?.start ?? length;
    const to = shown.length - tail > head ? shown[shown.length - tail - 1]?.end ?? length : from;

    return source.slice(0, part.start + from)
        + encode(typed, head, typed.length - tail, part)
        + source.slice(part.start + to);
}

/** Everything but the texts. A space at the edge of a text counts as layout, so it is left out. */
function layoutOf(source: string, parts: EmailPart[]): string {
    return JSON.stringify(parts.flatMap((part) => {
        const raw = source.slice(part.start, part.end);
        if (part.kind === 'text') {
            return [[part.kind]];
        }

        return part.kind === 'gap' && raw.replace(SPACES, '') === '' ? [] : [[part.kind, raw]];
    }));
}

const isText = (part: EmailPart): part is EmailTextPart => part.kind === 'text';

/**
 * Stop Magento from HTML escaping the `{{trans}}` that holds the text, which in a text template
 * would put entities in the mail. A directive that asks for a modifier keeps it.
 *
 * @returns The source with `|raw`, or null when the directive has a modifier.
 */
function withRawModifier(source: string, parts: EmailPart[], part: EmailTextPart): string | null {
    const closing = parts.find((other) => other.kind === 'directive' && other.start >= part.end
        && source.slice(other.start, other.end).endsWith('}}'));
    if (!closing || source.slice(closing.start, closing.end).includes('|')) {
        return null;
    }

    return `${source.slice(0, closing.end - 2)}|raw${source.slice(closing.end - 2)}`;
}

/**
 * Replace one text of a template and check the result by reading it again.
 *
 * @param source The template source.
 * @param index The position of the text among the texts of the template.
 * @param typed The new text as the merchant typed it.
 * @param type The template type.
 * @returns The new source, or the reason why the edit is refused.
 */
export function replaceEmailText(
    source: string,
    index: number,
    typed: string,
    type: EmailTemplateType = 'html',
): EmailTextResult {
    const parts = splitEmailParts(source, type);
    const texts = parts?.filter(isText);
    const part = texts?.[index];
    if (!parts || !texts || !part) {
        return { ok: false, reason: 'structure' };
    }

    if (!(part.quote === null ? /[\p{L}\p{N}]/u : /[^ \t\r\n\f]/).test(typed)) {
        return { ok: false, reason: 'empty' };
    }

    if (part.sentAsEntities && /[&<>"']/.test(typed) && typed !== readEmailText(source, part)) {
        const raw = withRawModifier(source, parts, part);

        return raw === null ? { ok: false, reason: 'character' } : replaceEmailText(raw, index, typed, type);
    }

    const edited = replaceChanged(source, part, typed);
    const newParts = splitEmailParts(edited, type);
    const newTexts = newParts?.filter(isText);
    const newPart = newTexts?.[index];
    const comparable = (text: string): string =>
        (type === 'html' ? text.replace(SPACES, ' ') : text.replace(/\r\n/g, '\n')).replace(/^[ \t\r\n\f]+|[ \t\r\n\f]+$/g, '');

    const isSafe = newParts && newTexts && newPart
        && layoutOf(edited, newParts) === layoutOf(source, parts)
        && comparable(readEmailText(edited, newPart)) === comparable(typed)
        && texts.every((text, i) => i === index
            || source.slice(text.start, text.end) === edited.slice(newTexts[i]?.start, newTexts[i]?.end));
    if (!isSafe) {
        return { ok: false, reason: part.encoding === 'plain' && /[{}|]/.test(typed) ? 'character' : 'structure' };
    }
    // `Filter::transDirective` tests the string with `empty()`, which also drops "0".
    if (part.quote !== null && edited.slice(newPart.start - 1, newPart.end + 1) === `${part.quote}0${part.quote}`) {
        return { ok: false, reason: 'empty' };
    }

    return { ok: true, source: edited };
}
