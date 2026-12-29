import { Decoration, EditorView, MatchDecorator, ViewPlugin, keymap } from '@codemirror/view';
import type { DecorationSet, ViewUpdate } from '@codemirror/view';
import { EditorState } from '@codemirror/state';
import { basicSetup } from 'codemirror';
import { indentWithTab } from '@codemirror/commands';
import { html } from '@codemirror/lang-html';
import { css } from '@codemirror/lang-css';
import { HighlightStyle, syntaxHighlighting, type TagStyle } from '@codemirror/language';
import { tags } from '@lezer/highlight';
import type { CodeEditor, PlaceInsertion } from './types';

export type CodeLanguage = 'html' | 'css';

/**
 * Colour each `{{ ... }}` directive by its FAMILY so the different kinds stand
 * apart at a glance: `var`/`config`/`customVar` (variables) green, `trans`
 * (translation) amber, `if`/`depend`/`else`/`for` (control flow) violet,
 * `template`/`block`/`layout` (includes) blue, `store`/`media`/`css`/`inlinecss`/
 * `protocol` (resources) pink, everything else the default indigo. Styled inline
 * via a CodeMirror theme (no app.css rebuild) and theme-aware via rgba tints
 * that read on both light and dark editors.
 */
const DIRECTIVE_FAMILY: Record<string, string> = {
    var: 'var', config: 'var', customvar: 'var',
    trans: 'trans',
    if: 'ctl', else: 'ctl', elseif: 'ctl', depend: 'ctl', for: 'ctl',
    template: 'inc', block: 'inc', layout: 'inc',
    store: 'res', media: 'res', css: 'res', inlinecss: 'res', protocol: 'res',
};

function directiveFamily(keyword: string): string {
    return DIRECTIVE_FAMILY[keyword.toLowerCase()] ?? 'default';
}

const directiveMatcher = new MatchDecorator({
    // Capture the keyword (var/trans/…) so we can colour by family. The optional `/`
    // makes the CLOSING directives — `{{/depend}}`, `{{/if}}`, `{{/for}}` — colour the
    // same as their opening tag instead of being left uncoloured.
    regexp: /\{\{\s*\/?([a-zA-Z]+)[^{}]*\}\}/g,
    decoration: (match) =>
        Decoration.mark({
            class: 'cm-nebula-directive cm-nebula-directive--' + directiveFamily(match[1] ?? ''),
        }),
});

const directiveHighlighter = ViewPlugin.fromClass(
    class {
        decorations: DecorationSet;
        constructor(view: EditorView) {
            this.decorations = directiveMatcher.createDeco(view);
        }
        update(update: ViewUpdate): void {
            this.decorations = directiveMatcher.updateDeco(update, this.decorations);
        }
    },
    { decorations: (plugin) => plugin.decorations },
);

const directiveTheme = EditorView.theme({
    /*
     * A floor, so an EMPTY pane is still something you can aim at.
     *
     * CodeMirror sizes to its content, so a pane with nothing in it collapsed to a single
     * 26px line — measured on both Styles and Custom CSS. That is a 26px click target on a
     * surface whose entire purpose is typing into, and it reads as "there is nothing here"
     * rather than "this is empty and yours to fill".
     *
     * 28rem is not a new opinion: it is what all three panes carried as
     * `style="min-height:28rem"` (and `rows="24"`) before CodeMirror took two of them over,
     * so this restores the authored intent the migration dropped. Panes with content, like
     * the HTML source, are taller than the floor and unaffected.
     */
    '&': { minHeight: '28rem' },
    '.cm-nebula-directive': { borderRadius: '3px', padding: '0 1px' },
    '.cm-nebula-directive--var': { backgroundColor: 'rgba(16, 185, 129, 0.22)' },
    '.cm-nebula-directive--trans': { backgroundColor: 'rgba(245, 158, 11, 0.24)' },
    '.cm-nebula-directive--ctl': { backgroundColor: 'rgba(139, 92, 246, 0.22)' },
    '.cm-nebula-directive--inc': { backgroundColor: 'rgba(59, 130, 246, 0.20)' },
    '.cm-nebula-directive--res': { backgroundColor: 'rgba(236, 72, 153, 0.20)' },
    '.cm-nebula-directive--default': { backgroundColor: 'rgba(99, 102, 241, 0.18)' },
});

/**
 * A theme hue pulled 60% toward the skin's text colour: darker on a light surface, lighter on
 * a dark one, so one value clears 4.5:1 in both themes on every editor surface.
 *
 * @param {string} hue CSS custom property holding the hue, e.g. `--nebula-color-info`.
 * @returns {string} A CSS colour expression.
 */
function ink(hue: string): string {
    return `color-mix(in oklab, var(${hue}), var(--nebula-text-primary) 60%)`;
}

/**
 * Replaces CodeMirror's default highlight style, whose fixed colours are picked for white and
 * fail on the admin's tinted and dark surfaces.
 */
const highlightRules: TagStyle[] = [
    { tag: [tags.keyword, tags.tagName, tags.className, tags.definitionKeyword, tags.modifier], color: ink('--color-nebula-500') },
    { tag: [tags.attributeName, tags.propertyName, tags.definition(tags.propertyName)], color: ink('--nebula-color-warning') },
    { tag: [tags.string, tags.attributeValue, tags.special(tags.string), tags.regexp, tags.url], color: ink('--nebula-color-success') },
    { tag: [tags.number, tags.unit, tags.atom, tags.bool, tags.color, tags.literal, tags.labelName], color: ink('--nebula-color-info') },
    { tag: [tags.variableName, tags.typeName, tags.namespace, tags.macroName, tags.character, tags.escape], color: ink('--nebula-color-error') },
    { tag: [tags.comment, tags.meta, tags.processingInstruction, tags.documentMeta], color: 'var(--nebula-text-tertiary)' },
    { tag: [tags.angleBracket, tags.punctuation, tags.separator, tags.bracket], color: 'var(--nebula-text-secondary)' },
    { tag: tags.invalid, color: ink('--nebula-color-error'), textDecoration: 'underline wavy' },
];

const nebulaHighlightStyle = HighlightStyle.define(highlightRules);

/**
 * CodeMirror 6 implementation of {@link CodeEditor} — syntax highlighting, line
 * numbers, bracket matching, undo/history (all via `basicSetup`), for the HTML
 * source and the CSS editors.
 *
 * It satisfies the exact same interface as {@link TextareaCodeEditor}, so the
 * framework-agnostic {@link EmailEditorCore} never knows which one it is driving
 * — the shell picks CodeMirror and silently falls back to the textarea if
 * construction ever throws. Kept deliberately thin: no attempt to unit-test
 * CodeMirror's own behaviour (it needs real layout measurement); the Playwright
 * suite exercises it through the running editor.
 */
export class CodeMirrorEditor implements CodeEditor {
    private readonly view: EditorView;
    private handler: ((value: string) => void) | null = null;

    constructor(parent: HTMLElement, doc: string, language: CodeLanguage) {
        const languageExtension = language === 'css' ? css() : html();

        this.view = new EditorView({
            parent,
            state: EditorState.create({
                doc,
                extensions: [
                    basicSetup,
                    languageExtension,
                    syntaxHighlighting(nebulaHighlightStyle),
                    directiveHighlighter,
                    directiveTheme,
                    EditorView.lineWrapping,
                    keymap.of([indentWithTab]),
                    EditorView.updateListener.of((update) => {
                        if (update.docChanged) {
                            this.handler?.(this.getValue());
                        }
                    }),
                ],
            }),
        });
    }

    getValue(): string {
        return this.view.state.doc.toString();
    }

    setValue(value: string): void {
        this.view.dispatch({
            changes: { from: 0, to: this.view.state.doc.length, insert: value },
        });
    }

    onChange(handler: (value: string) => void): void {
        this.handler = handler;
    }

    insertAtCursor(text: string, place?: PlaceInsertion): void {
        const { from, to } = this.view.state.selection.main;
        const atCaret = { from, to, text };
        const change = place?.(this.getValue(), atCaret) ?? atCaret;
        this.view.dispatch({
            changes: { from: change.from, to: change.to, insert: change.text },
            selection: { anchor: change.from + change.text.length },
        });
        this.view.focus();
    }

    focus(): void {
        this.view.focus();
    }

    destroy(): void {
        this.view.destroy();
        this.handler = null;
    }
}
