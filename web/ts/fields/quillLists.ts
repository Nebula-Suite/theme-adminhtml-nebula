/**
 * Quill keeps every list as one flat `<ol>`, with the kind in `data-list` and the depth in a
 * `ql-indent-N` class. Outside the editor that renders as one numbered list.
 */

const KINDS = ['ordered', 'bullet'];
const INDENT = /^ql-indent-(\d+)$/;
// Not `\s`: that also matches a non-breaking space, which is content.
const BLANK = /^[ \t\n\r\f]*$/;

const DIRECTIVE = /\{\{[\s\S]*?\}\}/g;
// A comment, or a tag with its closing slash and name. Quoted attribute values may hold `>`.
const TAG = /<!--[\s\S]*?-->|<(\/?)([a-z][^\s/>]*)(?:"[^"]*"|'[^']*'|[^>"'])*>/gi;

/** A list being rebuilt; its position in the stack is its depth. */
interface OpenList {
    list: HTMLElement;
    tag: 'ol' | 'ul';
}

/** Read the depth of an item and drop the class that carried it. */
function takeDepth(item: Element): number {
    let depth = 0;
    Array.from(item.classList).forEach((name) => {
        const match = INDENT.exec(name);
        if (match) {
            depth = Number(match[1]);
            item.classList.remove(name);
        }
    });
    if (item.getAttribute('class') === '') {
        item.removeAttribute('class');
    }

    return depth;
}

/**
 * Whether rebuilding the list loses nothing: it has no attributes and holds only ordered and
 * bullet items and indentation. A directive, comment or text between items would be dropped.
 *
 * @param list The list to judge.
 * @returns True when the list can be rebuilt.
 */
function isRebuildable(list: Element): boolean {
    const isKnown = (node: ChildNode): boolean => node.nodeType === Node.ELEMENT_NODE
        ? (node as Element).localName === 'li' && KINDS.includes((node as Element).getAttribute('data-list') ?? '')
        : node.nodeType === Node.TEXT_NODE && BLANK.test(node.textContent ?? '');

    return list.attributes.length === 0
        && list.childElementCount > 0
        && Array.from(list.childNodes).every(isKnown);
}

/**
 * Turn Quill's lists into real `<ul>` and `<ol>`, nested by depth. A list that cannot be
 * rebuilt without loss is left as it is.
 *
 * @param root The element to change in place.
 * @returns True when at least one list was rebuilt.
 */
export function restoreLists(root: ParentNode): boolean {
    const sources = Array.from(root.querySelectorAll('ol')).filter(isRebuildable);
    sources.forEach((source) => {
        const items = Array.from(source.children);
        const open: OpenList[] = [];
        items.forEach((item) => {
            const tag = item.getAttribute('data-list') === 'bullet' ? 'ul' : 'ol';
            const depth = Math.min(takeDepth(item), open.length);
            item.removeAttribute('data-list');
            item.querySelectorAll(':scope > .ql-ui').forEach((element) => element.remove());
            open.length = Math.min(open.length, depth + 1);

            if (open[depth]?.tag !== tag) {
                const list = source.ownerDocument.createElement(tag);
                const parentItem = open[depth - 1]?.list.lastElementChild;
                if (parentItem) {
                    parentItem.append(list);
                } else {
                    source.before(list);
                }
                open[depth] = { list, tag };
            }
            open[depth].list.append(item);
        });
        source.remove();
    });

    return sources.length > 0;
}

/**
 * Find the outermost `<ol>` elements in the source text.
 *
 * @param html The stored value.
 * @returns The start and end of each.
 */
function outerLists(html: string): [number, number][] {
    // Same length as what it hides, so a position in the masked text is one in the value.
    const masked = html.replace(DIRECTIVE, (directive) => 'x'.repeat(directive.length));
    const ranges: [number, number][] = [];
    let depth = 0;
    let start = 0;
    for (const match of masked.matchAll(TAG)) {
        if (match[2]?.toLowerCase() !== 'ol') {
            continue;
        }
        if (!match[1]) {
            if (depth === 0) {
                start = match.index;
            }
            depth += 1;
        } else if (depth > 0) {
            depth -= 1;
            if (depth === 0) {
                ranges.push([start, match.index + match[0].length]);
            }
        }
    }

    return ranges;
}

/**
 * Rebuild one list from its source. It is returned as it was when the browser would already
 * change it by reading and writing it, because that can move or drop what it holds.
 *
 * @param source The list's own source text.
 * @returns The rebuilt list, or the source.
 */
function repairList(source: string): string {
    // Directives hold quotes inside attribute values, which an HTML parser would cut apart.
    const directives: string[] = [];
    const masked = source.replace(DIRECTIVE, (directive) =>
        `__nebula_directive_${directives.push(directive) - 1}__`);
    const template = document.createElement('template');
    template.innerHTML = masked;
    if (template.innerHTML !== masked || !restoreLists(template.content)) {
        return source;
    }

    return template.innerHTML.replace(/__nebula_directive_(\d+)__/g, (_, index: string) => directives[Number(index)] ?? '');
}

/**
 * Repair stored HTML that was saved with Quill's own list markup. Only the text of a rebuilt
 * list changes; everything around it stays character for character.
 *
 * @param html The stored value.
 * @returns The value with real lists.
 */
export function repairStoredLists(html: string): string {
    if (!/<li\b[^>]*\sdata-list=/i.test(html)) {
        return html;
    }

    let result = '';
    let copied = 0;
    outerLists(html).forEach(([start, end]) => {
        result += html.slice(copied, start) + repairList(html.slice(start, end));
        copied = end;
    });

    return result + html.slice(copied);
}
