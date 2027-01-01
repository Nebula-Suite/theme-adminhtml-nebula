/**
 * Arranges the parts of an email template as a merchant reads it: sentences to edit, the
 * conditions around them and locked bars for the layout between them.
 */
import type { EmailPart, EmailTextPart } from './emailTextParts';

/** Where a text stands, used to name its field. */
export type EmailTextContext = 'heading' | 'paragraph' | 'list' | 'cell' | 'link' | 'attribute' | 'other';

/** A value the mail fills in, shown inside its sentence and not editable. */
export type EmailChip = { type: 'variable' | 'setting' | 'custom'; value: string } | { type: 'storeLink' };

export type EmailPiece =
    | { type: 'text'; index: number; context: EmailTextContext }
    | EmailChip
    | { type: 'fixed'; value: string }
    | { type: 'mark' };

/** What a locked bar stands for. */
export type EmailLockedThing =
    | { name: 'layout' | 'table' | 'image' | 'styles' | 'header' | 'footer' | 'orderItems' | 'items' | 'block' | 'unreadable' }
    | { name: 'variable' | 'setting' | 'custom'; value: string }
    | { name: 'storeLink' };

export interface EmailCondition {
    directive: 'if' | 'depend' | 'for';
    expression: string;
    /** True for the branch after `{{else}}`. */
    isElse: boolean;
}

export type EmailViewNode =
    | { type: 'sentence'; pieces: EmailPiece[] }
    | { type: 'bar'; things: EmailLockedThing[] }
    | { type: 'group'; condition: EmailCondition; children: EmailViewNode[] };

const INLINE_TAGS = new Set(['a', 'abbr', 'b', 'em', 'font', 'i', 'mark', 'small', 'span', 'strong', 'sub', 'sup', 'u']);
const TABLE_TAGS = new Set(['table', 'tbody', 'thead', 'tfoot', 'tr', 'td', 'th']);
const LAYOUT: EmailLockedThing = { name: 'layout' };

function blockContext(tag: string): EmailTextContext {
    if (/^h[1-6]$/.test(tag)) {
        return 'heading';
    }

    return ({ p: 'paragraph', li: 'list', td: 'cell', th: 'cell' } as const)[tag as 'p' | 'li' | 'td' | 'th'] ?? 'other';
}

/** The inline value a directive prints, or null when it is not one. */
function inlineChip(name: string, body: string): EmailChip | null {
    const [expression = ''] = body.split('|');
    if (name === 'var') {
        return { type: 'variable', value: expression.trim() };
    }
    if (name === 'config') {
        return { type: 'setting', value: /path\s*=\s*["']([^"']*)/.exec(body)?.[1] ?? expression.trim() };
    }
    if (name === 'customvar') {
        return { type: 'custom', value: /code\s*=\s*["']?([\w-]+)/.exec(body)?.[1] ?? expression.trim() };
    }

    return name === 'store' || name === 'protocol' || name === 'media' ? { type: 'storeLink' } : null;
}

function blockThing(name: string, body: string): EmailLockedThing {
    if (name === 'template' && /header_template/.test(body)) {
        return { name: 'header' };
    }
    if (name === 'template' && /footer_template/.test(body)) {
        return { name: 'footer' };
    }
    if (name === 'css' || name === 'inlinecss') {
        return { name: 'styles' };
    }
    if (/order_items/.test(body)) {
        return { name: 'orderItems' };
    }

    return { name: /items/.test(body) ? 'items' : 'block' };
}

/** Collects the nodes of one template while its parts are read in order. */
class ViewBuilder {
    private readonly root: EmailViewNode[] = [];
    private readonly groups: Array<Extract<EmailViewNode, { type: 'group' }>> = [];
    private pieces: EmailPiece[] = [];
    private attributes: EmailViewNode[] = [];
    private block: EmailTextContext = 'other';
    private inLink = false;
    private texts = 0;

    private get nodes(): EmailViewNode[] {
        return this.groups[this.groups.length - 1]?.children ?? this.root;
    }

    /** Add things to the bar at the end, so neighbouring locked parts make one bar. */
    private lock(...things: EmailLockedThing[]): void {
        const last = this.nodes[this.nodes.length - 1];
        if (last?.type === 'bar') {
            last.things.push(...things);
        } else {
            this.nodes.push({ type: 'bar', things });
        }
    }

    /** End the sentence. One without a text to edit is part of the layout. */
    private flush(): void {
        if (this.pieces.some((piece) => piece.type === 'text')) {
            this.nodes.push({ type: 'sentence', pieces: this.pieces });
        } else {
            for (const piece of this.pieces) {
                if (piece.type === 'variable' || piece.type === 'setting' || piece.type === 'custom') {
                    this.lock({ name: piece.type, value: piece.value });
                } else {
                    this.lock(piece.type === 'storeLink' ? { name: 'storeLink' } : LAYOUT);
                }
            }
        }
        this.pieces = [];
        this.nodes.push(...this.attributes);
        this.attributes = [];
    }

    text(part: EmailTextPart): void {
        const index = this.texts++;
        if (part.inAttribute) {
            this.attributes.push({ type: 'sentence', pieces: [{ type: 'text', index, context: 'attribute' }] });
        } else {
            this.pieces.push({ type: 'text', index, context: this.inLink ? 'link' : this.block });
        }
    }

    /** Fixed characters between texts, such as a colon. */
    gap(raw: string): void {
        const value = raw.trim();
        if (value !== '') {
            this.pieces.push({ type: 'fixed', value });
        }
    }

    placeholder(raw: string): void {
        this.pieces.push({ type: 'variable', value: raw.slice(1) });
    }

    styles(): void {
        this.flush();
        this.lock({ name: 'styles' });
    }

    tag(raw: string): void {
        const match = /^<(\/?)([a-z][\w:-]*)/i.exec(raw);
        if (!match) {
            return;
        }
        const [, slash = '', name = ''] = match;
        const tag = name.toLowerCase();
        if (INLINE_TAGS.has(tag)) {
            if (tag === 'a') {
                this.inLink = slash === '';
            }
            if (this.pieces[this.pieces.length - 1]?.type !== 'mark') {
                this.pieces.push({ type: 'mark' });
            }
            return;
        }
        this.flush();
        // A line break ends the row but not the paragraph.
        if (tag === 'br') {
            return;
        }
        this.block = slash === '' ? blockContext(tag) : 'other';
        this.lock(tag === 'img' ? { name: 'image' } : TABLE_TAGS.has(tag) ? { name: 'table' } : LAYOUT);
    }

    directive(raw: string, unreadable: boolean): void {
        if (unreadable) {
            this.flush();
            this.lock({ name: 'unreadable' });
            return;
        }
        // The other directive parts are the start and end of a `{{trans}}` around its text.
        const match = /^\{\{\s*(\/?)([a-z]+)\s*([\s\S]*?)\}\}$/i.exec(raw);
        if (!match) {
            return;
        }
        const [, slash = '', keyword = '', body = ''] = match;
        const name = keyword.toLowerCase();

        if (name === 'if' || name === 'depend' || name === 'for') {
            this.flush();
            if (slash === '') {
                this.open({ directive: name, expression: body.trim(), isElse: false });
            } else {
                this.close();
            }
        } else if (name === 'else') {
            this.flush();
            const current = this.groups[this.groups.length - 1];
            if (current) {
                this.close();
                this.open({ ...current.condition, isElse: true });
            }
        } else if (name !== 'trans') {
            const chip = inlineChip(name, body);
            if (chip) {
                this.pieces.push(chip);
            } else {
                this.flush();
                this.lock(blockThing(name, body));
            }
        }
    }

    private open(condition: EmailCondition): void {
        this.groups.push({ type: 'group', condition, children: [] });
    }

    /** Close the innermost condition. One without a text to edit joins the layout around it. */
    private close(): void {
        const group = this.groups.pop();
        if (!group) {
            return;
        }
        if (group.children.some((child) => child.type !== 'bar')) {
            this.nodes.push(group);
        } else {
            for (const child of group.children) {
                if (child.type === 'bar') {
                    this.lock(...child.things);
                }
            }
        }
    }

    finish(): EmailViewNode[] {
        this.flush();
        while (this.groups.length > 0) {
            this.close();
        }

        return this.root;
    }
}

/**
 * Arrange the parts of a template for the Visual tab.
 *
 * @param source The template source.
 * @param parts Its parts, from `splitEmailParts`.
 * @returns The rows in template order.
 */
export function buildEmailView(source: string, parts: EmailPart[]): EmailViewNode[] {
    const view = new ViewBuilder();
    for (const part of parts) {
        const raw = source.slice(part.start, part.end);
        if (part.kind === 'text') {
            view.text(part);
        } else if (part.kind === 'tag') {
            view.tag(raw);
        } else if (part.kind === 'directive') {
            view.directive(raw, part.unreadable === true);
        } else if (part.kind === 'placeholder') {
            view.placeholder(raw);
        } else if (part.kind === 'gap') {
            view.gap(raw);
        } else if (part.kind === 'code') {
            view.styles();
        }
    }

    return view.finish();
}

/**
 * The things a bar names. Layout is only named when the bar holds nothing else.
 *
 * @param things What the bar stands for, with repeats.
 */
export function lockedNames(things: EmailLockedThing[]): EmailLockedThing[] {
    const unique = [...new Map(things.map((thing) => [JSON.stringify(thing), thing])).values()];
    const content = unique.filter((thing) => thing.name !== 'layout' && thing.name !== 'table');
    if (content.length > 0) {
        return content;
    }

    return [{ name: unique.some((thing) => thing.name === 'table') ? 'table' : 'layout' }];
}
