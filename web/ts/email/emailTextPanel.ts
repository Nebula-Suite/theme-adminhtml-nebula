/**
 * The Visual tab of the email editor: one field per text, locked bars for the layout between them.
 */
import { t } from '../i18n';
import { readEmailText, replaceEmailText } from './emailTextEdit';
import type { EmailTextRefusal } from './emailTextEdit';
import { splitEmailParts } from './emailTextParts';
import type { EmailTemplateType, EmailTextPart } from './emailTextParts';
import { buildEmailView, lockedNames } from './emailTextView';
import type { EmailChip, EmailCondition, EmailLockedThing, EmailPiece, EmailTextContext, EmailViewNode } from './emailTextView';

export interface EmailTextPanelOptions {
    source: string;
    type: EmailTemplateType;
    /** Receives the whole new source after each accepted edit. */
    onChange: (source: string) => void;
}

function element<K extends keyof HTMLElementTagNameMap>(
    tag: K,
    className: string,
    text = '',
): HTMLElementTagNameMap[K] {
    const node = document.createElement(tag);
    node.className = className;
    node.textContent = text;

    return node;
}

function thingLabel(thing: EmailLockedThing): string {
    switch (thing.name) {
        case 'layout': return t('layout');
        case 'table': return t('table layout');
        case 'image': return t('image');
        case 'styles': return t('styles');
        case 'header': return t('email header');
        case 'footer': return t('email footer');
        case 'orderItems': return t('order items');
        case 'items': return t('item list');
        case 'block': return t('block content');
        case 'unreadable': return t('a translation that Magento cannot read and prints as nothing');
        case 'storeLink': return t('store link');
        case 'variable': return t('variable %1', thing.value);
        case 'setting': return t('setting %1', thing.value);
        case 'custom': return t('custom variable %1', thing.value);
    }
}

function contextLabel(context: EmailTextContext): string {
    switch (context) {
        case 'heading': return t('heading');
        case 'paragraph': return t('paragraph');
        case 'list': return t('list item');
        case 'cell': return t('table cell');
        case 'link': return t('link');
        case 'attribute': return t('tooltip or description');
        case 'other': return t('text');
    }
}

function conditionLabel({ directive, expression, isElse }: EmailCondition): string {
    if (directive === 'for') {
        return t('Repeated: %1', expression);
    }

    return isElse ? t('Shown when %1 is not set', expression) : t('Shown only when %1 is set', expression);
}

function refusalMessage(reason: EmailTextRefusal): string {
    switch (reason) {
        case 'empty': return t('Not changed. This text cannot be empty.');
        case 'character': return t('Not changed. This text cannot hold one of the characters you typed.');
        case 'structure': return t('Not changed. This text would break the template.');
    }
}

function chipLabel(piece: EmailChip): string {
    return piece.type === 'storeLink' ? thingLabel({ name: 'storeLink' }) : thingLabel({ name: piece.type, value: piece.value });
}

/** Grow a field to its content. The height stays as it is while the field is not rendered. */
function fit(field: HTMLTextAreaElement): void {
    field.style.height = 'auto';
    if (field.scrollHeight > 0) {
        field.style.height = `${field.scrollHeight + field.offsetHeight - field.clientHeight}px`;
    }
}

let panels = 0;

/** Draws one template and writes each edit back into its source. */
class EmailTextPanel {
    private source: string;
    private readonly texts: EmailTextPart[];
    private readonly id = `nebula-email-texts-${++panels}`;
    private readonly status = element('div', 'sr-only');
    private rows = 0;

    constructor(private readonly options: EmailTextPanelOptions, texts: EmailTextPart[]) {
        this.source = options.source;
        this.texts = texts;
        this.status.setAttribute('role', 'status');
    }

    render(nodes: EmailViewNode[]): HTMLElement[] {
        return [this.list(nodes), this.status];
    }

    private list(nodes: EmailViewNode[]): HTMLUListElement {
        const list = element('ul', 'nebula-email-texts-list');
        list.setAttribute('role', 'list');
        list.append(...nodes.map((node) => this.item(node)));

        return list;
    }

    private item(node: EmailViewNode): HTMLLIElement {
        if (node.type === 'bar') {
            const names = lockedNames(node.things).map(thingLabel).join(', ');

            return element('li', 'nebula-email-texts-bar', t('Locked: %1', names));
        }
        const item = element('li', 'nebula-email-texts-item');
        if (node.type === 'group') {
            const group = element('div', 'nebula-email-texts-group');
            const label = conditionLabel(node.condition);
            group.setAttribute('role', 'group');
            group.setAttribute('aria-label', label);
            const title = element('p', 'nebula-email-texts-condition', label);
            title.setAttribute('aria-hidden', 'true');
            group.append(title, this.list(node.children));
            item.append(group);
        } else {
            item.append(this.sentence(node.pieces));
        }

        return item;
    }

    private sentence(pieces: EmailPiece[]): HTMLElement {
        const row = element('div', 'nebula-email-texts-sentence');
        const description = element('span', 'sr-only');
        description.id = `${this.id}-sentence-${++this.rows}`;
        const fields: HTMLTextAreaElement[] = [];
        const describe = (): void => {
            description.textContent = pieces.map((piece) => {
                if (piece.type === 'text') {
                    return fields.find((field) => field.dataset['index'] === String(piece.index))?.value ?? '';
                }

                return piece.type === 'mark' ? '' : piece.type === 'fixed' ? piece.value : chipLabel(piece);
            }).filter(Boolean).join(' ');
        };

        for (const piece of pieces) {
            if (piece.type === 'text') {
                const { field, wrapper } = this.field(piece.index, piece.context, describe);
                fields.push(field);
                row.append(wrapper);
            } else if (piece.type === 'mark') {
                const mark = element('span', 'nebula-email-texts-mark');
                mark.setAttribute('aria-hidden', 'true');
                row.append(mark);
            } else if (piece.type === 'fixed') {
                const fixed = element('span', 'nebula-email-texts-fixed');
                fixed.innerHTML = piece.value.replace(/</g, '&lt;');
                row.append(fixed);
            } else {
                row.append(element('span', 'nebula-email-texts-chip', chipLabel(piece)));
            }
        }

        if (pieces.some((piece) => piece.type !== 'text' && piece.type !== 'mark')) {
            describe();
            row.setAttribute('role', 'group');
            row.setAttribute('aria-label', t('Sentence'));
            row.setAttribute('aria-describedby', description.id);
            row.append(description);
        }

        return row;
    }

    private field(
        index: number,
        context: EmailTextContext,
        onInput: () => void,
    ): { field: HTMLTextAreaElement; wrapper: HTMLElement } {
        const wrapper = element('span', 'nebula-email-texts-field');
        const field = element('textarea', 'nebula-control nebula-email-texts-input');
        const error = element('span', 'nebula-email-texts-error');
        const part = this.texts[index];
        error.id = `${this.id}-error-${index}`;
        error.hidden = true;
        field.rows = 1;
        field.dataset['index'] = String(index);
        field.value = part ? readEmailText(this.options.source, part) : '';
        field.setAttribute('aria-label', `${t('Text %1 of %2', index + 1, this.texts.length)}, ${contextLabel(context)}`);

        field.addEventListener('keydown', (event) => {
            // A line break in HTML shows as a space.
            if (event.key === 'Enter' && this.options.type === 'html') {
                event.preventDefault();
            }
        });
        field.addEventListener('input', () => {
            fit(field);
            onInput();
            const result = replaceEmailText(this.source, index, field.value, this.options.type);
            if (result.ok) {
                this.source = result.source;
                this.options.onChange(result.source);
            }
            this.report(field, error, result.ok ? '' : refusalMessage(result.reason));
        });
        wrapper.append(field, error);

        return { field, wrapper };
    }

    private report(field: HTMLTextAreaElement, error: HTMLElement, message: string): void {
        if (error.textContent === message) {
            return;
        }
        error.textContent = message;
        error.hidden = message === '';
        this.status.textContent = message;
        if (message === '') {
            field.removeAttribute('aria-invalid');
            field.removeAttribute('aria-describedby');
        } else {
            field.setAttribute('aria-invalid', 'true');
            field.setAttribute('aria-describedby', error.id);
        }
    }
}

/**
 * Show the texts of a template in `host`, replacing what it held.
 *
 * @param host The element that holds the panel.
 * @param options The source, its type and where edits go.
 * @returns False when a tag, comment or directive is not closed, so nothing can be edited safely.
 */
export function renderEmailTextPanel(host: HTMLElement, options: EmailTextPanelOptions): boolean {
    const parts = splitEmailParts(options.source, options.type);
    if (!parts) {
        host.replaceChildren();

        return false;
    }
    const texts = parts.filter((part): part is EmailTextPart => part.kind === 'text');
    const panel = new EmailTextPanel(options, texts);
    host.replaceChildren(
        ...(texts.length === 0 ? [element('p', 'nebula-email-texts-empty', t('This template has no text to edit.'))] : []),
        ...panel.render(buildEmailView(options.source, parts)),
    );
    host.querySelectorAll('textarea').forEach(fit);

    return true;
}
