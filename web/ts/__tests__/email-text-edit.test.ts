import { existsSync, readFileSync, readdirSync } from 'node:fs';
import { basename, join, resolve } from 'node:path';
import { describe, expect, it } from 'vitest';

import { readEmailText, replaceEmailText } from '../email/emailTextEdit';
import { splitEmailParts } from '../email/emailTextParts';
import type { EmailPart, EmailTemplateType, EmailTextPart } from '../email/emailTextParts';

const FIXTURES = resolve(__dirname, 'fixtures/magento-email');
/** Also read by EmailTextReadBackTest.php, which feeds each edited directive to Magento's own reader. */
const READ_BACK = resolve(__dirname, '../../../../module-nebula-email-template-editor/Test/Unit/_files/edited-trans.json');

interface ReadBackCase {
    name: string;
    source: string;
    typed: string;
    edited: string;
    isHtml: boolean;
}

function split(source: string, type: EmailTemplateType = 'html'): EmailPart[] {
    const parts = splitEmailParts(source, type);
    if (!parts) {
        throw new Error('The template could not be split.');
    }

    return parts;
}

function textParts(source: string, type: EmailTemplateType = 'html'): EmailTextPart[] {
    return split(source, type).filter((part) => part.kind === 'text');
}

function texts(source: string, type: EmailTemplateType = 'html'): string[] {
    return textParts(source, type).map((part) => readEmailText(source, part));
}

function edit(source: string, index: number, typed: string, type: EmailTemplateType = 'html'): string {
    const result = replaceEmailText(source, index, typed, type);

    return result.ok ? result.source : `refused: ${result.reason}`;
}

/** What the merchant sees: spaces collapse, and those at the edges belong to the layout. */
function visible(text: string): string {
    return text.replace(/[ \t\r\n\f]+/g, ' ').replace(/^ | $/g, '');
}

function expectCovers(source: string, type: EmailTemplateType = 'html'): void {
    const parts = split(source, type);
    expect(parts.map((part) => source.slice(part.start, part.end)).join('')).toBe(source);
    expect(parts.every((part) => part.end > part.start)).toBe(true);
}

/** Letters outside every text, tag, comment and directive. */
function uncoveredLetters(source: string): string[] {
    return split(source)
        .filter((part) => part.kind === 'gap')
        .map((part) => source.slice(part.start, part.end).replace(/&#?\w+;/g, ''))
        .filter((gap) => /\p{L}/u.test(gap));
}

/** Edit every text of a template in several ways and check that only that text changes. */
function expectEveryTextEditable(source: string): number {
    const found = textParts(source);
    found.forEach((part, index) => {
        const shown = readEmailText(source, part);
        expect(edit(source, index, shown)).toBe(source);

        const attempts = [`${shown} X`, `A & <b> 'q' "d" \\ 100% {{x|y}} ${shown}`, `${shown} \\`, 'Å 🙂'];
        attempts.forEach((typed) => {
            const edited = edit(source, index, typed);
            const after = texts(edited);
            expect(visible(after[index] ?? '')).toBe(visible(typed));
            expect(after.filter((_, i) => i !== index)).toEqual(texts(source).filter((_, i) => i !== index));
            expect(edited.startsWith(source.slice(0, part.start))).toBe(true);
            expect(edited.endsWith(source.slice(part.end))).toBe(true);
        });
    });

    return found.length;
}

function defaultEmails(root: string): string[] {
    const vendor = join(root, 'vendor/magento');

    return readdirSync(vendor)
        .flatMap((module) => ['adminhtml', 'base', 'frontend'].map((area) => join(vendor, module, 'view', area, 'email')))
        .filter((directory) => existsSync(directory))
        .flatMap((directory) => readdirSync(directory).map((file) => join(directory, file)))
        .filter((file) => file.endsWith('.html'));
}

const LAYOUT = `<table>
  <tr><td style="color:red" class="a">
      Dear {{var customer.name}}, thank&nbsp;you   for your
      <b>first</b> order.{{if x}} Gift inside. {{else}}No gift.{{/if}}</td></tr>
  <!-- keep {{var me}} -->
  <style>p::after{content:"}}"}</style>
  {{for item in order.all_items}}<tr><td>Item: {{var item.name}}</td></tr>{{/for}}
  <tr><td {{if a}}width="{{var a}}"{{/if}}><a href="{{store url=''}}" title="{{trans 'Home'}}">Back &amp; more</a></td></tr>
</table>
`;

describe('texts in a template', () => {
    it('finds the words between tags, directives and comments', () => {
        expect(texts(LAYOUT)).toEqual([
            'Dear', ', thank\u00a0you for your', 'first', 'order.', 'Gift inside.', 'No gift.', 'Item:', 'Home', 'Back & more',
        ]);
        expectCovers(LAYOUT);
    });

    it('locks placeholders and tags inside a translation', () => {
        const source = `{{trans 'Hi %name, <a href="%url">see %name_full</a> 5%1.' name=$a name_full=$b url=$c |raw}}`;

        expect(texts(source)).toEqual(['Hi', ',', 'see', '5', '.']);
        expect(split(source).filter((part) => part.kind === 'placeholder').map((part) => source.slice(part.start, part.end)))
            .toEqual(['%name', '%name_full', '%1']);
    });

    it('shows tags in an escaped translation as text, because Magento prints them', () => {
        expect(texts('{{trans "a <b>c</b>"}}')).toEqual(['a <b>c</b>']);
    });

    it.each([
        ['no modifier', '', 'escaped'],
        ['escape', '|escape', 'escaped'],
        ['escape after another modifier', '|nl2br|escape:html', 'escaped'],
        ['raw', '|raw', 'html'],
        ['a modifier that only looks like escape', '|noescape', 'html'],
    ])('reads the encoding of a translation with %s', (_name, modifier, encoding) => {
        expect(textParts(`{{trans "a"${modifier}}}`)).toMatchObject([{ encoding }]);
    });

    it('keeps an unescaped quote inside a string, as Magento does', () => {
        expect(texts(`{{trans "a "b"c" d=$e}}`)).toEqual(['a "b"c']);
    });

    it.each(['{{trans "a", b=$c}}', '{{trans a}}', '{{trans "a|b"}}', '{{trans ""}}'])(
        'locks only the translation that Magento cannot read: %s',
        (directive) => {
            const source = `<p>${directive} b</p>`;
            expect(texts(source)).toEqual(['b']);
            expect(split(source).filter((part) => part.kind === 'directive')).toMatchObject([{ unreadable: true }]);
        },
    );

    it.each(['<p>a <b', '<p title="a>b</p>', '<p>a</p><!-- b', '<style>a', 'a {{var b', 'a {{var b {{var c}}', '<p {{if a>b</p>'])(
        'does not split a template with an open part: %s',
        (source) => {
            expect(splitEmailParts(source)).toBeNull();
            expect(replaceEmailText(source, 0, 'x')).toEqual({ ok: false, reason: 'structure' });
        },
    );
});

describe('editing a text', () => {
    it('keeps entities, line breaks and spaces around the change', () => {
        expect(edit(LAYOUT, 1, ', thank\u00a0you so much for your')).toBe(LAYOUT.replace('you   for your', 'you   so much for your'));
        expect(edit(LAYOUT, 8, 'Back & less')).toBe(LAYOUT.replace('more', 'less'));
    });

    it('edits every text of the sample layout', () => {
        expect(expectEveryTextEditable(LAYOUT)).toBe(9);
    });

    it('moves a typed space at the edge of a text into the layout', () => {
        expect(edit('<b>a</b>', 0, ' a b ')).toBe('<b> a b </b>');
        expect(texts('<b> a b </b>')).toEqual(['a b']);
    });

    it('replaces an entity that stands for two characters whole', () => {
        expect(edit('<p>a &#128578; b</p>', 0, 'a 🙃 b')).toBe('<p>a 🙃 b</p>');
        expect(edit('<p>&#128578;a</p>', 0, '🚂a')).toBe('<p>🚂a</p>');
    });

    it('shows an entity it does not know as it is', () => {
        expect(texts('<p>a &nope; b</p>')).toEqual(['a &nope; b']);
    });

    it('keeps a typed entity name readable', () => {
        expect(edit('<p>a</p>', 0, 'a &copy;')).toBe('<p>a &amp;copy;</p>');
        expect(edit('{{trans "a"}}', 0, 'a & b &copy;')).toBe('{{trans "a & b &amp;copy;"}}');
    });

    it('keeps typed quotes inside the attribute that holds the text', () => {
        const source = `<a title="{{trans 'Home'|raw}}">b</a>`;
        expect(edit(source, 0, `"Home" it's`)).toBe(`<a title="{{trans '&quot;Home&quot; it&#39;s'|raw}}">b</a>`);
    });

    it.each([
        ['empty', '{{trans "a"}}', ' \n'],
        ['empty', '<p>a</p>', ' ... '],
        ['empty', '{{trans "Free"}}', '0'],
        ['structure', '{{trans "Hi %name" name=$a}}', 'Hi %name'],
        ['structure', '{{trans "a"}}', '%1'],
    ])('refuses an edit: %s', (reason, source, typed) => {
        expect(replaceEmailText(source, 0, typed)).toEqual({ ok: false, reason });
    });

    it('refuses a text that does not exist', () => {
        expect(replaceEmailText('<p>a</p>', 1, 'b')).toEqual({ ok: false, reason: 'structure' });
    });
});

describe('a template of type text', () => {
    const source = 'Dear {{var name}},\r\n\r\nA < B &amp; <b>C</b>\r\n{{trans "Bye %name" name=$name}}\r\n';

    it('treats tags and entities as text', () => {
        expect(texts(source, 'text')).toEqual(['Dear', ',\n\nA < B &amp; <b>C</b>', 'Bye']);
        expectCovers(source, 'text');
    });

    it('writes characters as typed', () => {
        expect(edit(source, 1, ',\n\nA < B &amp; <b>D & {e} | f</b>', 'text')).toBe(source.replace('C</b>', 'D & {e} | f</b>'));
        expect(edit('{{trans "Bye"|raw}}', 0, 'Bye "x" & <y> \\ z', 'text'))
            .toBe('{{trans "Bye \\"x\\" & <y> \\\\ z"|raw}}');
    });

    it.each(["Tom's", 'a "b"', 'AT&T', 'A < B', 'A > B'])('prints raw what Magento would send as entities: %s', (typed) => {
        const edited = edit('{{trans "a"}}', 0, typed, 'text');

        expect(edited.endsWith('|raw}}')).toBe(true);
        expect(texts(edited, 'text')).toEqual([typed]);
    });

    it('adds the modifier after the variables of a sentence with a placeholder', () => {
        expect(edit('{{trans "Hi %name," name=$name}}', 1, "' ,", 'text'))
            .toBe(`{{trans "Hi %name' ," name=$name|raw}}`);
    });

    it('keeps the modifier a directive asks for', () => {
        expect(replaceEmailText('{{trans "a"|escape}}', 0, "Tom's", 'text')).toEqual({ ok: false, reason: 'character' });
    });

    it('accepts such a translation unchanged', () => {
        const source = `{{trans "Tom's"}}`;

        expect(edit(source, 0, "Tom's", 'text')).toBe(source);
    });

    it.each([[1, 'a {{b}}'], [2, 'a | b'], [2, 'a }} b']])('refuses characters text %i cannot hold: %s', (index, typed) => {
        expect(replaceEmailText(source, index, typed, 'text')).toEqual({ ok: false, reason: 'character' });
    });
});

describe('Magento default templates', () => {
    it.each(readdirSync(FIXTURES))('edits every text of %s', (file) => {
        const source = readFileSync(join(FIXTURES, file), 'utf8');
        expectCovers(source);
        expect(uncoveredLetters(source)).toEqual([]);
        expectEveryTextEditable(source);
    });

    const root = process.env.NEBULA_MAGENTO_ROOT ?? '';
    it.skipIf(root === '')('edits every text of every default email in NEBULA_MAGENTO_ROOT', () => {
        const files = defaultEmails(root);
        expect(files.length).toBeGreaterThan(40);

        let count = 0;
        files.forEach((file) => {
            const source = readFileSync(file, 'utf8');
            expectCovers(source);
            expect(uncoveredLetters(source), basename(file)).toEqual([]);
            count += expectEveryTextEditable(source);
        });
        expect(count).toBeGreaterThan(300);
    });
});

describe('edited translations that Magento reads back', () => {
    const cases = JSON.parse(readFileSync(READ_BACK, 'utf8')) as ReadBackCase[];

    it.each(cases)('$name', ({ source, typed, edited, isHtml }) => {
        expect(edit(source, 0, typed)).toBe(edited);
        expect(textParts(source)).toMatchObject([{ encoding: isHtml ? 'html' : 'escaped' }]);
    });
});
