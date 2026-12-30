// @vitest-environment happy-dom
import Quill from 'quill';
import { describe, expect, it } from 'vitest';
import { renderVisualHtml, serializeEditorHtml, swapEditorHtml } from '../fields/quill';
import { collapseForCompare } from '../fields/quill-compare';
import { repairStoredLists } from '../fields/quillLists';

/** What the field would save after loading `stored` and receiving an edit elsewhere. */
function roundTrip(stored: string): string {
    const host = document.createElement('div');
    document.body.append(host);
    const editor = new Quill(host, { theme: 'snow' });
    swapEditorHtml(editor, renderVisualHtml(stored));
    const result = serializeEditorHtml(editor.root);
    host.remove();

    return result;
}

describe('list round trip', () => {
    it.each([
        ['bulleted', '<p>Intro</p><ul><li>One</li><li>Two</li></ul>'],
        ['numbered', '<ol><li>One</li><li>Two</li></ol>'],
        ['nested bulleted', '<ul><li>One<ul><li>Deep<ul><li>Deeper</li></ul></li></ul></li><li>Two</li></ul>'],
        ['numbered in bulleted', '<ul><li>One<ol><li>First</li><li>Second</li></ol></li><li>Two</li></ul>'],
        ['mixed neighbours', '<ul><li>One</li></ul><ol><li>Two</li></ol><p>After</p>'],
        ['indented source', '<ul>\n    <li>One</li>\n    <li>Two</li>\n</ul>'],
    ])('keeps a %s list, so no warning fires', (_, stored) => {
        expect(collapseForCompare(roundTrip(stored))).toBe(collapseForCompare(stored));
    });
});

describe('repairStoredLists', () => {
    it('turns a saved bullet list back into a bulleted list', () => {
        const stored = '<ol><li data-list="bullet"><span class="ql-ui" contenteditable="false"></span>One</li>'
            + '<li data-list="bullet" class="ql-indent-1">Deep</li><li data-list="ordered">Two</li></ol>';

        expect(repairStoredLists(stored)).toBe('<ul><li>One<ul><li>Deep</li></ul></li></ul><ol><li>Two</li></ol>');
    });

    it('keeps directives byte for byte', () => {
        const directive = '{{media url="wysiwyg/a.jpg"}}';
        const stored = `<p><img src="${directive}"></p><ol><li data-list="bullet">{{widget type="X" a="b>c"}}</li></ol>`;

        expect(repairStoredLists(stored))
            .toBe(`<p><img src="${directive}"></p><ul><li>{{widget type="X" a="b>c"}}</li></ul>`);
    });

    const one = '<li data-list="bullet">a</li>';
    const two = '<li data-list="bullet">b</li>';
    const deep = '<li data-list="bullet" class="ql-indent-1">b</li>';

    it.each([
        ['a directive', `<ol>${one}{{depend order.note}}${two}{{/depend}}</ol>`],
        ['a directive between levels', `<ol>${one}{{if a}}${deep}{{/if}}</ol>`],
        ['a directive in a nested list', `<div><ol>${one}{{depend x}}${two}{{/depend}}</ol></div>`],
        ['a comment', `<ol>${one}<!-- keep -->${two}</ol>`],
        ['a comment between levels', `<ol>${one}<!-- keep -->${deep}</ol>`],
        ['a comment in a nested list', `<ul><li><ol>${one}<!-- keep -->${two}</ol></li></ul>`],
        ['text', `<ol>${one}loose${two}</ol>`],
        ['a non-breaking space', `<ol>${one}&nbsp;${two}</ol>`],
        ['its own attributes', `<ol class="x" start="3">${one}</ol>`],
    ])('leaves a list with %s untouched', (_, stored) => {
        expect(repairStoredLists(stored)).toBe(stored);
    });

    it('changes nothing outside the lists it repairs', () => {
        const around = (list: string): string => '<P CLASS=\'a\'>x<br/></p>\n<!-- <ol> -->\n'
            + '<table><tbody>{{depend order.note}}<tr><td data-x="</ol>">{{var a}}</td></tr>{{/depend}}</tbody></table>\n'
            + `${list}\n<div>tail &copy;`;

        expect(repairStoredLists(around(`<ol>${one}</ol>`))).toBe(around('<ul><li>a</li></ul>'));
    });

    it('leaves a list the browser would rewrite', () => {
        const stored = '<ol><li data-list="bullet">a<br/></li></ol>';

        expect(repairStoredLists(stored)).toBe(stored);
    });

    it('repairs the other lists beside one it leaves', () => {
        const kept = `<ol>${one}<!-- keep -->{{var a}}${two}</ol>`;

        expect(repairStoredLists(`${kept}<p>x</p><ol>${one}</ol>`)).toBe(`${kept}<p>x</p><ul><li>a</li></ul>`);
    });

    it.each([
        '<div class="x"><p>Hi<br/></p></div>',
        '<ul><li>One</li></ul>',
    ])('leaves %s alone', (stored) => {
        expect(repairStoredLists(stored)).toBe(stored);
    });
});
