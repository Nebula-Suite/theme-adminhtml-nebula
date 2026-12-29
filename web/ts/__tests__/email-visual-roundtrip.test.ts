import { readFileSync, readdirSync } from 'node:fs';
import { resolve } from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import Quill from 'quill';

import { joinTemplateContent, splitTemplateContent } from '../email/templateContent';
import { placeInsertion } from '../email/placeInsertion';
import { createEmailQuill, rebuildEmailSource } from '../fields/emailTokenBlots';
import type { EmailQuillController, EmailQuillOptions } from '../fields/emailTokenBlots';
import { tokenizeEmailBody } from '../fields/emailTokenModel';

const FIXTURES = resolve(__dirname, 'fixtures/magento-email');

interface Mounted {
    controller: EmailQuillController;
    quill: Quill;
    onChange: ReturnType<typeof vi.fn>;
}

function mount(source: string, options: EmailQuillOptions = {}): Mounted {
    const host = document.createElement('div');
    document.body.append(host);
    const onChange = vi.fn();
    const controller = createEmailQuill(host, source, onChange, options);

    return { controller, quill: Quill.find(host) as Quill, onChange };
}

afterEach(() => {
    document.body.replaceChildren();
});

/** Sources Visual can edit, with the source expected after typing "X" at the start. */
const EDITABLE: [string, string, string][] = [
    ['a paragraph', '<p>Hello</p>', '<p>XHello</p>'],
    [
        'a directive in a link',
        `<p>Go <a href="{{var this.getUrl($store,'customer/account/',[_nosid:1])}}">here</a></p>`,
        `<p>XGo <a href="{{var this.getUrl($store,'customer/account/',[_nosid:1])}}">here</a></p>`,
    ],
    ['a bullet list', '<p>a</p><ul><li>b</li><li>c</li></ul>', '<p>Xa</p><ul><li>b</li><li>c</li></ul>'],
    ['an ordered list', '<p>a</p><ol><li>b</li></ol>', '<p>Xa</p><ol><li>b</li></ol>'],
    ['lists of both kinds', '<p>a</p><ul><li>b</li></ul><ol><li>c</li></ol>', '<p>Xa</p><ul><li>b</li></ul><ol><li>c</li></ol>'],
    ['whitespace around the body', '\n\n<p>a</p>\n', '\n\n<p>Xa</p>\n'],
    [
        'a link that opens a new window',
        '<p>a <a href="https://example.com" rel="noopener noreferrer" target="_blank">b</a></p>',
        '<p>Xa <a href="https://example.com" rel="noopener noreferrer" target="_blank">b</a></p>',
    ],
    [
        'a single quoted trans over several lines',
        `<p>a {{trans\n  'Hi <b>%name</b>'\n  name=$customer.name\n|raw}}</p>`,
        `<p>Xa {{trans\n  'Hi <b>%name</b>'\n  name=$customer.name\n|raw}}</p>`,
    ],
    [
        'conditions inside a paragraph',
        '<p>a {{if x}}b{{else}}c{{/if}}{{depend y}}{{var y|escape|nl2br}}{{/depend}}</p>',
        '<p>Xa {{if x}}b{{else}}c{{/if}}{{depend y}}{{var y|escape|nl2br}}{{/depend}}</p>',
    ],
    [
        'a layout block',
        '<p>a</p>{{layout handle="sales_email_order_items" order_id=$order_id}}',
        '<p>Xa</p>{{layout handle="sales_email_order_items" order_id=$order_id}}',
    ],
];

const READ_ONLY: [string, string][] = [
    ['a table', '<table><tr><td>a {{var b}}</td></tr></table>'],
    ['a class on a paragraph', '<p class="greeting">a</p>'],
    ['line breaks between blocks', '<p>a</p>\n<p>b</p>'],
    ['a condition around a block', '{{depend a}}<p>b</p>{{/depend}}'],
    ['a condition between table rows', '<table>{{if a}}<tr><td>b</td></tr>{{/if}}</table>'],
    ['a comment', '<p>a</p><!-- {{var b}} --><p>c</p>'],
    ['a style block', '<style>{{css file="css/email.css"}}</style><p>a</p>'],
    ['a directive as an attribute', '<p><img {{if a}}width="{{var a}}"{{/if}} src="{{var b}}"></p>'],
    ['the same quotes in a directive and its attribute', '<p><a href="{{store url="contact"}}">a</a></p>'],
    ['a wrapper', '<div style="color:red"><p>a</p></div>'],
    ['inlinecss', '{{inlinecss file="css/email-inline.css"}}<p>a</p>'],
];

describe('source the Visual tab can rebuild', () => {
    it.each(EDITABLE)('%s: only the edited text changes', (_name, source, edited) => {
        const { controller, quill, onChange } = mount(source);

        expect(controller.isReadOnly()).toBe(false);
        expect(controller.getHtml()).toBe(source);
        expect(onChange).not.toHaveBeenCalled();

        quill.insertText(0, 'X', 'user');

        expect(onChange).toHaveBeenLastCalledWith(edited);
    });

    it('starts empty and editable', () => {
        const { controller, quill, onChange } = mount('');

        expect(controller.isReadOnly()).toBe(false);
        expect(controller.getHtml()).toBe('');

        quill.insertText(0, 'X', 'user');

        expect(onChange).toHaveBeenLastCalledWith('<p>X</p>');
    });
});

describe('source the Visual tab cannot rebuild', () => {
    it.each(READ_ONLY)('%s: read only and untouched', (_name, source) => {
        const { controller, quill, onChange } = mount(source);

        expect(controller.isReadOnly()).toBe(true);
        expect(quill.isEnabled()).toBe(false);

        quill.insertText(0, 'X', 'user');

        expect(onChange).not.toHaveBeenCalled();
        expect(controller.getHtml()).toBe(source);
    });

    it('follows the source when the tab is opened again', () => {
        const { controller, quill } = mount('<table><tr><td>a</td></tr></table>');

        controller.setHtml('<p>a</p>');
        expect(controller.isReadOnly()).toBe(false);
        expect(quill.isEnabled()).toBe(true);

        controller.setHtml('<p class="b">a</p>');
        expect(controller.isReadOnly()).toBe(true);
        expect(quill.isEnabled()).toBe(false);
    });
});

describe('directives inside markup', () => {
    it.each([
        '<a href="{{var url}}">',
        "<a href='{{var url}}'>",
        '<img {{if a}}width="{{var a}}"{{/if}}>',
        '<!-- {{var a}} -->',
    ])('%s gets no token', (source) => {
        expect(tokenizeEmailBody(source)).toBe(source);
    });

    it('keeps the tokens after the tag', () => {
        expect(tokenizeEmailBody('<a title="1 > 0" href="{{var url}}">{{var name}}</a>')).toContain('data-src="{{var name}}"');
        expect(tokenizeEmailBody('1 < 2 {{var name}}')).toContain('data-src="{{var name}}"');
    });
});

/** The source after an edit, once a new editor opened it for editing and gave it back unchanged. */
function reopened({ controller, onChange }: Mounted): string {
    const saved = controller.getHtml();
    expect(onChange).toHaveBeenLastCalledWith(saved);

    const next = mount(saved).controller;
    expect(next.isReadOnly()).toBe(false);
    expect(next.getHtml()).toBe(saved);

    return saved;
}

const VARIABLE = '{{var customer.name}}';
const IMAGE = '<img src="{{media url=a.png}}" alt="">';

describe('what the Visual tab writes itself', () => {
    it.each([
        ['Enter at the end', 2, '\n', '<p>a.</p><p><br></p>'],
        ['two empty lines at the end', 2, '\n\n', '<p>a.</p><p><br></p><p><br></p>'],
        ['two spaces', 1, '  ', '<p>a &nbsp;.</p>'],
        ['a trailing space', 2, ' ', '<p>a.&nbsp;</p>'],
        ['a leading space', 0, ' ', '<p>&nbsp;a.</p>'],
        ['a non breaking space', 1, '\u00a0', '<p>a .</p>'],
        ['a tab', 1, '\t', '<p>a .</p>'],
        ['a typed layout directive', 2, '{{layout handle="x"}}', '<p>a.{{layout handle="x"}}</p>'],
    ])('%s can be edited again', (_name, index, text, expected) => {
        const editor = mount('<p>a.</p>');
        editor.quill.insertText(index, text, 'user');

        expect(reopened(editor)).toBe(expected);
    });

    it('spaces next to formatted text can be edited again', () => {
        const editor = mount('<p>a<strong>b</strong></p>');
        editor.quill.insertText(1, '  ', { bold: false }, 'user');
        editor.quill.insertText(4, ' ', { bold: true }, 'user');

        expect(reopened(editor)).toBe('<p>a &nbsp;<strong>b </strong></p>');
    });

    it('typing, a variable and an image can be edited again', () => {
        const editor = mount('<p>a.</p>');
        editor.quill.insertText(2, '\nDear ', 'user');
        editor.quill.setSelection(8, 0, 'silent');
        editor.controller.insert(VARIABLE);
        editor.controller.insert(IMAGE);

        expect(reopened(editor)).toBe(`<p>a.</p><p>Dear ${VARIABLE}${IMAGE}</p>`);
    });

    it.each([
        ['in text', '<p>ab</p>', 1, 'X', '<p>aXb</p>'],
        ['in an empty paragraph', '<p>a</p><p><br></p>', 2, '', '<p>a</p><p><br></p>'],
    ])('the caret after switching bold on is not written, %s', (_name, source, caret, text, expected) => {
        const { controller, quill } = mount(source);
        quill.insertText(caret, text, 'user');
        quill.setSelection(caret, 0, 'silent');
        quill.format('bold', true, 'user');
        expect(quill.root.querySelector('.ql-cursor')).not.toBeNull();

        expect(controller.getHtml()).toBe(expected);
        expect(rebuildEmailSource(controller.getHtml())).toBe(expected);
    });

    it('inserts nothing in a read only editor', () => {
        const { controller, onChange } = mount('<p class="b">a</p>');
        controller.insert(VARIABLE);

        expect(onChange).not.toHaveBeenCalled();
        expect(controller.getHtml()).toBe('<p class="b">a</p>');
    });

    it.each([
        ['Hi <b>there</b>', '', '{{trans "Hi <b>there</b>" |raw}}'],
        ['Hi <b>%n</b>', 'n=$name', '{{trans "Hi <b>%n</b>" n=$name |raw}}'],
        ['Hi <b>there</b>', '|escape', '{{trans "Hi <b>there</b>" |escape}}'],
        ['Hi there', '', '{{trans "Hi there"}}'],
    ])('the trans popup writes %s with bindings "%s"', async (text, bindings, directive) => {
        const editor = mount('<p>{{trans "Hi"}}</p>', { onEditTrans: () => Promise.resolve({ text, bindings }) });
        editor.quill.root.querySelector('[data-token="trans"]')
            ?.dispatchEvent(new MouseEvent('dblclick', { bubbles: true }));
        await vi.waitFor(() => expect(editor.onChange).toHaveBeenCalled());

        expect(reopened(editor)).toBe(`<p>${directive}</p>`);
    });
});

describe('inserting in the Source tab', () => {
    const insert = (marked: string, text: string): string => {
        const from = marked.indexOf('|');
        const source = marked.replace('|', '');
        const change = placeInsertion(source, { from, to: from, text }, rebuildEmailSource);

        return source.slice(0, change.from) + change.text + '|' + source.slice(change.to);
    };

    describe.each([['a variable', VARIABLE], ['an image', IMAGE]])('%s', (_name, text) => {
        it.each([
            ['an empty template', '|', `<p>${text}</p>|`],
            ['before the content', '|<p>a</p>', `<p>${text}</p>|<p>a</p>`],
            ['between paragraphs', '<p>a</p>|<p>b</p>', `<p>a</p><p>${text}</p>|<p>b</p>`],
            ['after the last newline', '<p>a</p>\n|', `<p>a</p><p>${text}</p>|\n`],
            ['between list items', '<ul><li>a</li>|<li>b</li></ul>', `<ul><li>a</li><li>${text}</li>|<li>b</li></ul>`],
            ['inside a paragraph', '<p>a|b</p>', `<p>a${text}|b</p>`],
            ['in an empty paragraph', '<p>a</p><p>|<br></p>', `<p>a</p><p>${text}|</p>`],
            ['after a trailing space', '<p>Dear&nbsp;|</p>', `<p>Dear ${text}|</p>`],
        ])('%s', (_position, marked, expected) => {
            const result = insert(marked, text);
            expect(result).toBe(expected);

            const { controller } = mount(result.replace('|', ''));
            expect(controller.isReadOnly()).toBe(false);
        });

        it.each([
            '<table><tr><td>a|</td></tr></table>',
            '<p class="b">a</p>|\n<p>b</p>',
            '|{{template config_path="design/email/header_template"}}<p>a</p>',
            '<p title="|">a</p>',
            '<p>Dear,</p><p|>Body text</p>',
            '<|ul><li>a</li><li>b</li></ul>',
        ])('stays at the caret in %s', (marked) => {
            expect(insert(marked, text)).toBe(marked.replace('|', `${text}|`));
        });

        it.each([
            '<h1>Hi</h1><p>a <strong>b</strong> <a href="https://example.com">c</a></p><blockquote>d</blockquote>',
            '<ul><li>a</li><li>b</li></ul><p><br></p><ol><li>c</li></ol><p>{{var y}}&nbsp;</p>\n',
            '<p class="b">a</p><table><tr><td>b</td></tr></table>',
        ])('changes nothing but the caret position in %s', (source) => {
            const withoutBlanks = (value: string): string => value.replace(/\s|&nbsp;|<br>/g, '');
            for (let at = 0; at <= source.length; at++) {
                const result = insert(`${source.slice(0, at)}|${source.slice(at)}`, text).replace('|', '');
                const isKept = [text, `<p>${text}</p>`, `<li>${text}</li>`].some((inserted) =>
                    withoutBlanks(source.slice(0, at)) + withoutBlanks(inserted) + withoutBlanks(source.slice(at))
                        === withoutBlanks(result)
                    || source.slice(0, at) + inserted + source.slice(at) === result);
                expect(isKept, `caret at ${at}: ${result}`).toBe(true);
            }
        });
    });
});

/** Every default email template of the Magento install in MAGENTO_ROOT, when it is set. */
function installedTemplates(): string[] {
    const root = process.env['MAGENTO_ROOT'];
    if (!root) {
        return [];
    }
    const vendor = resolve(root, 'vendor/magento');

    return readdirSync(vendor).flatMap((module) =>
        ['frontend', 'adminhtml'].flatMap((area) => {
            const directory = resolve(vendor, module, 'view', area, 'email');
            try {
                return readdirSync(directory).filter((file) => file.endsWith('.html')).map((file) => resolve(directory, file));
            } catch {
                return [];
            }
        }));
}

describe('Magento default templates', () => {
    const files = [...readdirSync(FIXTURES).map((file) => resolve(FIXTURES, file)), ...installedTemplates()];

    it.each(files)('%s is unchanged after opening, an attempted edit and a save', (file) => {
        const source = readFileSync(file, 'utf8');
        const parts = splitTemplateContent(source);
        const { controller, quill, onChange } = mount(parts.content);

        expect(joinTemplateContent(parts, controller.getHtml())).toBe(source);
        expect(onChange).not.toHaveBeenCalled();

        if (controller.isReadOnly()) {
            quill.insertText(0, 'X', 'user');
            expect(onChange).not.toHaveBeenCalled();
            expect(joinTemplateContent(parts, controller.getHtml())).toBe(source);
        }
    });
});
