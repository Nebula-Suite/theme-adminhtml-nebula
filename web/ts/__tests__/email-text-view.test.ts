import { readFileSync, readdirSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { beforeEach, describe, expect, it } from 'vitest';

import { renderEmailTextPanel } from '../email/emailTextPanel';
import { splitEmailParts } from '../email/emailTextParts';
import { buildEmailView, lockedNames } from '../email/emailTextView';
import type { EmailViewNode } from '../email/emailTextView';

const FIXTURES = resolve(__dirname, 'fixtures/magento-email');

/** One line per row, indented by condition, with `#n` for the nth text. */
function outline(source: string): string[] {
    const lines = (nodes: EmailViewNode[], indent: string): string[] => nodes.flatMap((node) => {
        if (node.type === 'bar') {
            return [`${indent}[${lockedNames(node.things).map((thing) => ('value' in thing ? `${thing.name} ${thing.value}` : thing.name)).join(', ')}]`];
        }
        if (node.type === 'group') {
            const { directive, expression, isElse } = node.condition;

            return [`${indent}${isElse ? 'else' : directive} ${expression}:`, ...lines(node.children, `${indent}  `)];
        }

        return [indent + node.pieces.map((piece) => {
            if (piece.type === 'text') {
                return `#${piece.index}(${piece.context})`;
            }

            return 'value' in piece ? `{${piece.value}}` : `<${piece.type}>`;
        }).join(' ')];
    });

    return lines(buildEmailView(source, splitEmailParts(source) ?? []), '');
}

describe('email text view', () => {
    it('keeps a sentence with its variables and links on one row', () => {
        expect(outline('<p>{{trans "Hi %name," name=$order.name}}</p>\n<p>Call <a href="{{var url}}">us</a>: {{var phone}}.</p>'))
            .toEqual(['[layout]', '#0(paragraph) {name} #1(paragraph)', '[layout]', '#2(paragraph) <mark> #3(link) <mark> {:} {phone} {.}', '[layout]']);
    });

    it('groups the texts of each branch of a condition', () => {
        expect(outline('{{depend phone}}<p>A</p>{{/depend}}{{if a}}<h1>B</h1>{{else}}C{{/if}}')).toEqual([
            'depend phone:', '  [layout]', '  #0(paragraph)', '  [layout]',
            'if a:', '  [layout]', '  #1(heading)', '  [layout]',
            'else a:', '  #2(other)',
        ]);
    });

    it('merges what cannot be edited into one bar and names its content', () => {
        const source = '{{template config_path="design/email/header_template"}}\n<table><tr><td>\n'
            + '{{layout handle="sales_email_order_items" order=$order}}\n</td></tr></table>\n'
            + '{{depend a}}<br/>{{var comment}}{{/depend}}';

        expect(outline(source)).toEqual(['[header, orderItems, variable comment]']);
    });

    it('puts a text in an attribute on its own row after its sentence', () => {
        expect(outline('<p>Go <a title="{{trans \'Home\'}}">here</a></p>'))
            .toEqual(['[layout]', '#0(paragraph) <mark> #2(link) <mark>', '#1(attribute)', '[layout]']);
    });

    it.each(readdirSync(FIXTURES))('shows every text of %s once', (file) => {
        const source = readFileSync(join(FIXTURES, file), 'utf8');
        const texts = splitEmailParts(source)?.filter((part) => part.kind === 'text') ?? [];
        const shown = [...outline(source).join('\n').matchAll(/#(\d+)/g)].map(([, index]) => Number(index));

        expect(shown.sort((a, b) => a - b)).toEqual(texts.map((_, index) => index));
    });
});

describe('email text panel', () => {
    let host: HTMLElement;
    let source = '';

    const render = (template: string): boolean => {
        source = template;

        return renderEmailTextPanel(host, { source: template, type: 'html', onChange: (next) => { source = next; } });
    };
    const type = (index: number, value: string): HTMLTextAreaElement => {
        const field = host.querySelectorAll('textarea')[index] as HTMLTextAreaElement;
        field.value = value;
        field.dispatchEvent(new Event('input'));

        return field;
    };

    beforeEach(() => {
        host = document.createElement('div');
        document.body.replaceChildren(host);
    });

    it('names its fields, bars and conditions', () => {
        render('<h1>Title</h1>{{depend phone}}<p>Call {{var phone}}</p>{{/depend}}');

        expect([...host.querySelectorAll('textarea')].map((field) => field.getAttribute('aria-label')))
            .toEqual(['Text 1 of 2, heading', 'Text 2 of 2, paragraph']);
        expect(host.querySelector('.nebula-email-texts-bar')?.textContent).toBe('Locked: layout');
        expect(host.querySelector('[role="group"]')?.getAttribute('aria-label')).toBe('Shown only when phone is set');
        const sentence = host.querySelector('.nebula-email-texts-sentence[role="group"]') as HTMLElement;
        expect(document.getElementById(sentence.getAttribute('aria-describedby') ?? '')?.textContent)
            .toBe('Call variable phone');
    });

    it('writes each edit into the source and leaves the layout', () => {
        render('<p class="a">One</p> <p>Two</p>');
        type(0, 'First');
        type(1, 'Second & last');

        expect(source).toBe('<p class="a">First</p> <p>Second &amp; last</p>');
    });

    it('keeps the source and says why when an edit is refused', () => {
        render('<p>One</p>');
        const field = type(0, '');

        expect(source).toBe('<p>One</p>');
        expect(field.getAttribute('aria-invalid')).toBe('true');
        expect(host.querySelector('[role="status"]')?.textContent).toBe('Not changed. This text cannot be empty.');
        expect(document.getElementById(field.getAttribute('aria-describedby') ?? '')?.textContent)
            .toBe('Not changed. This text cannot be empty.');

        type(0, 'Again');
        expect(source).toBe('<p>Again</p>');
        expect(field.hasAttribute('aria-invalid')).toBe(false);
    });

    it('shows nothing of a template with an unclosed tag', () => {
        expect(render('<p>One</p><div')).toBe(false);
        expect(host.childElementCount).toBe(0);
    });
});
