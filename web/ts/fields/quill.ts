import Quill from 'quill';
import type Embed from 'quill/blots/embed';

import { createBaseField } from './base';
import { t } from '../i18n';
import { collapseForCompare } from './quill-compare';
import { repairStoredLists, restoreLists } from './quillLists';
import { directivesFromEditorHtml, directivesToEditorHtml, setMediaBaseUrl } from './quill-media';
import type {
    NebulaDirectiveMeta,
    NebulaDirectiveOpenOptions,
    NebulaFieldConfig,
    ValidationRulesObject,
} from '../types';

const HISTORY_DELAY = 500;
const HISTORY_MAX_STACK = 100;
const DEFAULT_TABLE_ROWS = 2;
const DEFAULT_TABLE_COLUMNS = 2;
const DIRECTIVE_PATTERN = /{{(?:widget|config|customVar)\b[^{}]*}}/g;

const UNDO_ICON =
    '<svg viewBox="0 0 18 18"><polyline class="ql-stroke" points="6 5 3 8 6 11"></polyline><path class="ql-stroke" d="M5 8h5a4 4 0 1 1 0 8h-1"></path></svg>';
const REDO_ICON =
    '<svg viewBox="0 0 18 18"><polyline class="ql-stroke" points="12 5 15 8 12 11"></polyline><path class="ql-stroke" d="M13 8H8a4 4 0 1 0 0 8h1"></path></svg>';
const VARIABLE_ICON =
    '<svg viewBox="0 0 18 18"><text class="ql-fill" font-family="monospace" font-size="11" font-weight="600" x="1" y="13">{x}</text></svg>';
const WIDGET_ICON =
    '<svg viewBox="0 0 18 18" fill="none" stroke="currentColor" stroke-width="1.5"><rect class="ql-stroke" x="2" y="2" width="6" height="6" rx="1"/><rect class="ql-stroke" x="10" y="2" width="6" height="6" rx="1"/><rect class="ql-stroke" x="2" y="10" width="6" height="6" rx="1"/><rect class="ql-stroke" x="10" y="10" width="6" height="6" rx="1"/></svg>';
const TRANSLATE_ICON =
    '<svg viewBox="0 0 18 18" fill="none"><path class="ql-stroke" stroke-linecap="round" stroke-linejoin="round" d="M2 4h6M5 2.5v1.5M6.5 4c0 3-2 5-4.5 6M3.5 7c1.5 2 3 2.5 4 2.5"></path><path class="ql-stroke" stroke-linecap="round" stroke-linejoin="round" d="M9.5 16l3-7 3 7M10.6 13.5h3.8"></path></svg>';

interface QuillRefs {
    editorHost?: HTMLElement;
    fallbackInput?: HTMLTextAreaElement;
    linkUrlInput?: HTMLInputElement;
    tableRowsInput?: HTMLInputElement;
}

/** Upsell copy for the locked Translate button (Pro absent). Mirrors Nebula\Upgrade\Model\Upsell. */
interface TranslateUpsell {
    title: string;
    message: string;
    ctaLabel: string;
    ctaUrl: string;
}

/**
 * Translate-button config emitted by QuillWysiwygRenderer.
 * - `available`: Pro installed + a store-view scope → POST to `url` and replace the field.
 * - `upsell`:    Pro absent on a store-view scope → PRO-badged button opens the upsell modal.
 * - `hidden`:    not a store-view scope → no button (Pro hides it there too).
 */
interface TranslateConfig {
    mode: 'available' | 'upsell' | 'hidden';
    url?: string;
    storeId?: number;
    label?: string;
    upsell?: TranslateUpsell;
}

interface QuillState extends ReturnType<typeof createBaseField> {
    /** Opaque Quill instance: unwrap with Alpine.raw before calling its methods. */
    editor: Quill | null;
    editorReady: boolean;
    sourceMode: boolean;
    /**
     * Whether the visual editor's serialization is the authoritative value.
     *
     * False means something else is: the stored HTML on load, or the raw HTML
     * the admin typed in the HTML view. While it is false nothing may replace
     * the value with Quill's re-serialization, because doing so would rewrite
     * markup a Delta cannot express (OPEN-WAVES D21). It flips true the moment
     * someone edits in the visual editor — from then on Quill's model *is* the
     * content, and serializing it is correct rather than lossy.
     */
    editorOwnsValue: boolean;
    /**
     * Whether the stored HTML contains markup Quill cannot reproduce, decided
     * once at load by round-tripping it and comparing. Drives the notice that
     * points at the HTML view.
     */
    lossyContent: boolean;
    translate: TranslateConfig | null;
    runTranslate(): void;
    toolbarElement: HTMLDivElement | null;
    lastRange: QuillRange | null;
    savedRange: QuillRange | null;
    editingImageRange: QuillRange | null;
    linkDialogOpen: boolean;
    linkDialogUrl: string;
    linkDialogText: string;
    tableDialogOpen: boolean;
    tableRows: number;
    tableColumns: number;
    $refs?: QuillRefs;
    $nextTick?: (callback: () => void) => void;
    validation: ValidationRulesObject;
    handleSourceInput(): void;
    toggleSourceMode(remember?: boolean): void;
    openSourceVariablePicker(): void;
    openSourceWidgetPicker(): void;
    openSourceImagePicker(): void;
    openLinkDialog(): void;
    closeLinkDialog(): void;
    submitLinkDialog(): void;
    openTableDialog(): void;
    closeTableDialog(): void;
    submitTableDialog(): void;
}

interface HistoryModule {
    undo(): void;
    redo(): void;
    clear(): void;
}

interface TableModule {
    insertTable(rows: number, columns: number): void;
}

interface QuillRange {
    index: number;
    length: number;
}

interface NebulaMediaSelection {
    src: string;
    alt: string;
    width: number | null;
    height: number | null;
    alignment: 'left' | 'center' | 'right';
}

interface NebulaMediaApi {
    open(options?: {
        resetSelection?: boolean;
        kind?: 'image' | 'file';
        selection?: NebulaMediaSelection | null;
    }): Promise<NebulaMediaSelection | null>;
}

interface DirectiveDescriptor {
    directive: string;
    kind: 'widget' | 'variable';
    label: string;
    subtitle: string;
    placeholderUrl: string | null;
}

declare global {
    interface Window {
        NebulaMedia?: NebulaMediaApi;
    }
}

export function asString(value: unknown): string {
    if (typeof value === 'string') {
        return value;
    }

    if (value === null || value === undefined) {
        return '';
    }

    return String(value);
}

function normalizeHtml(html: string): string {
    const trimmed = html.trim();

    return trimmed === '<p><br></p>' ? '' : trimmed;
}

function getDirectiveMeta(): NebulaDirectiveMeta | undefined {
    return window.NebulaDirective?.meta;
}

function getDirectiveAttribute(directive: string, name: string): string | null {
    const match = directive.match(new RegExp(name + '=(?:"([^"]*)"|([^\\s}]+))'));

    if (!match) {
        return null;
    }

    const value = match[1] ?? match[2] ?? '';

    try {
        return decodeURIComponent(value);
    } catch {
        return value;
    }
}

function humanizeSegment(value: string): string {
    return value
        .replace(/([a-z0-9])([A-Z])/g, '$1 $2')
        .replace(/[_-]+/g, ' ')
        .trim();
}

function getFriendlyWidgetName(type: string): string {
    const parts = type.split('\\').filter(Boolean);
    const label = parts.slice(-2).map(humanizeSegment).join(' ');

    return label || humanizeSegment(type);
}

function getVariableLookupKey(directive: string): string | null {
    if (directive.startsWith('{{config')) {
        const path = getDirectiveAttribute(directive, 'path');
        return path ? 'default:' + path : null;
    }

    if (directive.startsWith('{{customVar')) {
        const code = getDirectiveAttribute(directive, 'code');
        return code ? 'custom:' + code : null;
    }

    return null;
}

function describeDirective(directive: string): DirectiveDescriptor {
    if (directive.startsWith('{{widget')) {
        const type = getDirectiveAttribute(directive, 'type') ?? '';
        const widgetMeta = type ? getDirectiveMeta()?.widgets?.[type] : undefined;

        return {
            directive,
            kind: 'widget',
            label: widgetMeta?.name || getFriendlyWidgetName(type),
            subtitle: type,
            placeholderUrl: widgetMeta?.placeholderUrl || null,
        };
    }

    const key = getVariableLookupKey(directive);
    const variableMeta = key ? getDirectiveMeta()?.variables?.[key] : undefined;
    const code = getDirectiveAttribute(directive, 'path') ?? getDirectiveAttribute(directive, 'code') ?? directive;
    const group = variableMeta?.group ? variableMeta.group + ' / ' : '';

    return {
        directive,
        kind: 'variable',
        label: variableMeta ? group + variableMeta.label : humanizeSegment(code),
        subtitle: code,
        placeholderUrl: null,
    };
}

function buildDirectivePlaceholderMarkup(descriptor: DirectiveDescriptor): string {
    const preview = descriptor.kind === 'widget' && descriptor.placeholderUrl
        ? '<span class="nebula-quill-directive__preview"><img src="'
            + escapeHtmlAttribute(descriptor.placeholderUrl)
            + '" alt=""></span>'
        : '<span class="nebula-quill-directive__badge">'
            + (descriptor.kind === 'widget' ? 'Widget' : 'Variable')
            + '</span>';

    return preview
        + '<span class="nebula-quill-directive__content">'
        + '<span class="nebula-quill-directive__label">'
        + escapeHtmlAttribute(descriptor.label)
        + '</span>'
        + '<span class="nebula-quill-directive__subtitle">'
        + escapeHtmlAttribute(descriptor.subtitle)
        + '</span>'
        + '</span>';
}

function buildDirectivePlaceholderHtml(directive: string): string {
    const descriptor = describeDirective(directive);

    return '<span class="nebula-quill-directive nebula-quill-directive--'
        + descriptor.kind
        + '" contenteditable="false" data-directive="'
        + escapeHtmlAttribute(descriptor.directive)
        + '" data-kind="'
        + escapeHtmlAttribute(descriptor.kind)
        + '" data-label="'
        + escapeHtmlAttribute(descriptor.label)
        + '" data-subtitle="'
        + escapeHtmlAttribute(descriptor.subtitle)
        + '"'
        + (descriptor.placeholderUrl
            ? ' data-placeholder-url="' + escapeHtmlAttribute(descriptor.placeholderUrl) + '"'
            : '')
        + '>'
        + buildDirectivePlaceholderMarkup(descriptor)
        + '</span>';
}

const EmbedBlot = Quill.import('blots/embed') as typeof Embed;

let directiveBlotRegistered = false;

function registerDirectiveBlot(): void {
    if (directiveBlotRegistered) {
        return;
    }

    class NebulaDirectiveBlot extends EmbedBlot {
        static override create(value: DirectiveDescriptor): HTMLElement {
            const node = super.create() as HTMLElement;

            node.classList.add('nebula-quill-directive--' + value.kind);
            node.setAttribute('contenteditable', 'false');
            node.dataset.directive = value.directive;
            node.dataset.kind = value.kind;
            node.dataset.label = value.label;
            node.dataset.subtitle = value.subtitle;

            if (value.placeholderUrl) {
                node.dataset.placeholderUrl = value.placeholderUrl;
            } else {
                delete node.dataset.placeholderUrl;
            }

            node.innerHTML = buildDirectivePlaceholderMarkup(value);

            return node;
        }

        static override value(node: HTMLElement): DirectiveDescriptor {
            return {
                directive: node.dataset.directive ?? '',
                kind: (node.dataset.kind === 'widget' ? 'widget' : 'variable') as 'widget' | 'variable',
                label: node.dataset.label ?? '',
                subtitle: node.dataset.subtitle ?? '',
                placeholderUrl: node.dataset.placeholderUrl ?? null,
            };
        }
    }

    (NebulaDirectiveBlot as { blotName?: string }).blotName = 'nebula-directive';
    (NebulaDirectiveBlot as { className?: string }).className = 'nebula-quill-directive';
    (NebulaDirectiveBlot as { tagName?: string }).tagName = 'span';

    Quill.register(NebulaDirectiveBlot, true);
    directiveBlotRegistered = true;
}

function cloneRange(range: QuillRange | null | undefined): QuillRange | null {
    if (!range) {
        return null;
    }

    return {
        index: range.index,
        length: range.length,
    };
}

function getEndRange(quill: Quill): QuillRange {
    return {
        index: quill.getLength(),
        length: 0,
    };
}

function getDialogRange(quill: Quill, lastRange: QuillRange | null): QuillRange {
    return cloneRange(lastRange) ?? getEndRange(quill);
}

function focusEditorRoot(quill: Quill | null, nextTick?: (callback: () => void) => void): void {
    if (!quill) {
        return;
    }

    const focus = (): void => {
        quill.root.focus();
    };

    if (nextTick) {
        nextTick(focus);
        return;
    }

    window.setTimeout(focus, 0);
}

/**
 * Quill 2.x can throw inside its selection machinery when the editor is hidden or its contents
 * are swapped — e.g. our HTML-source toggle, or dangerouslyPasteHTML's internal setSelection.
 * A native range maps to a node the scroll cannot resolve, and `blot.offset(...)` blows up on
 * null.
 *
 * TWO call sites need the guard, and the second one is the #221 lesson. `selection.update`
 * throwing costs only a stale selection, so it is swallowed. But `selection.getRange` runs in
 * Quill's SCROLL_UPDATE handler BEFORE mutation ingestion — a throw there aborted the commit
 * pipeline before `text-change`, so keystrokes rendered in the DOM while the model and the
 * posted value silently stopped following. The recovery is to answer "no selection" ([null,
 * null], getRange's own value for that) so ingestion continues and the edit COMMITS; the
 * selection remaps on the next valid event. Recovered, not swallowed: the first catch on an
 * instance says so on the console, because a guard that keeps an editor looking healthy while
 * something is wrong is how #221 stayed invisible.
 */
export function guardQuillSelection(quill: Quill): void {
    const selection = (quill as unknown as {
        selection?: {
            update?: (...args: unknown[]) => unknown;
            getRange?: (...args: unknown[]) => unknown;
            __nebulaGuarded?: boolean;
        };
    }).selection;

    if (
        !selection
        || typeof selection.update !== 'function'
        || typeof selection.getRange !== 'function'
        || selection.__nebulaGuarded
    ) {
        return;
    }

    /* Every catch is COUNTED and debug-logged; only the first per site warns. The
       first version capped the announcement per instance, and #221's window showed
       why that blindfolds a diagnosis: the absence of a second warn could not
       distinguish "the guarded site kept recovering quietly" from "a different,
       unguarded site died". The counters live on the instance so a browser window
       can read them directly: quill.__nebulaGuardStats. */
    const stats: Record<string, number> = {};
    (quill as unknown as { __nebulaGuardStats?: Record<string, number> }).__nebulaGuardStats = stats;
    const announce = (site: string, error: unknown): void => {
        stats[site] = (stats[site] ?? 0) + 1;
        if (stats[site] === 1) {
            console.warn(
                'Nebula Quill: recovered the selection after a ' + site + ' failure; '
                + 'edits keep committing and the selection remaps on the next click (#221).',
                error
            );
            return;
        }
        console.debug('Nebula Quill: ' + site + ' recovery #' + String(stats[site]) + ' (#221).', error);
    };

    const originalUpdate = selection.update.bind(selection);
    selection.update = (...args: unknown[]): unknown => {
        try {
            return originalUpdate(...args);
        } catch (error) {
            announce('update', error);
            return undefined;
        }
    };

    const originalGetRange = selection.getRange.bind(selection);
    selection.getRange = (...args: unknown[]): unknown => {
        try {
            return originalGetRange(...args);
        } catch (error) {
            announce('getRange', error);
            return [null, null];
        }
    };

    selection.__nebulaGuarded = true;
}

/**
 * Replace the whole editor document from HTML through a single shared operation.
 * Callers in Alpine components must pass the raw instance, not a reactive proxy.
 *
 * What this changes, read off the pinned Quill 2.0.3 in `node_modules`:
 *
 * 1. **One model application instead of two.** The old pattern was `setContents([])` followed by
 *    `clipboard.dangerouslyPasteHTML(html)`. One-arg `dangerouslyPasteHTML` is itself
 *    `convert({html})` + `setContents(delta)` + `setSelection(0, SILENT)`
 *    (`modules/clipboard.js:76`), so the document was emptied and rebuilt as two separate
 *    `setContents` passes. This is one.
 * 2. **Source `'silent'`, not `'api'`.** `setContents` defaults to `Emitter.sources.API`
 *    (`core/quill.js:401`), so each old pass emitted `text-change` and pushed history. `'silent'`
 *    emits nothing, which is why no caller needs a suppress flag around a swap any more.
 * 3. **The caret lands at the end of the new document, not at 0.** `dangerouslyPasteHTML` always
 *    finished `setSelection(0, SILENT)`.
 *
 * Why the earlier explanation is not repeated here: it claimed the paste's DOM mutations settle in
 * an async microtask after the call returns. They do not on this path — parchment's `optimize()`
 * drains `observer.takeRecords()` in a loop before returning and `update()` takes records directly
 * (`parchment/src/blot/scroll.ts:175,187`). The three differences above are what is actually known
 * to change. They did not alone fix the field regression: Alpine callers must also unwrap the
 * instance so Parchment keeps its blot identities. The browser round-trip test covers that path.
 *
 * `convert` handles the empty case (an empty document), so callers do not branch on blank content.
 *
 * Undo history is cleared, deliberately, and this changes undo for every caller. A swap is a new
 * document, so there is nothing coherent to undo back into: Ctrl+Z across a replace rebases a
 * fragment of the old document onto the new one and commits it as a user edit, which is the same
 * ghost-content class this seam exists to end. Every caller here replaces the whole document, so
 * every caller wants this.
 */
export function swapEditorHtml(quill: Quill, html: string, { keepLastLine = false } = {}): void {
    const delta = keepLastLine
        ? convertWithLastLine(quill, html.trim())
        : quill.clipboard.convert({ html: html.trim() });
    quill.setContents(delta, 'silent');
    quill.setSelection(Math.max(0, quill.getLength() - 1), 0, 'silent');
    (quill.getModule('history') as HistoryModule | undefined)?.clear();
}

/**
 * Convert HTML without losing an empty last paragraph, which Quill takes for the newline that
 * ends every document.
 *
 * @param quill The editor.
 * @param html The HTML.
 * @returns The whole document.
 */
function convertWithLastLine(quill: Quill, html: string): ReturnType<Quill['getContents']> {
    const delta = quill.clipboard.convert({ html: `${html}<p>.</p>` });

    return delta.slice(0, delta.length() - 1);
}

function restoreRange(quill: Quill, range: QuillRange | null): QuillRange | null {
    if (!range) {
        return null;
    }

    quill.setSelection(range.index, range.length, 'silent');

    return cloneRange(range);
}

function getSelectedText(quill: Quill, range: QuillRange): string {
    return quill.getText(range.index, range.length).replace(/\n+$/, '');
}

function escapeHtmlAttribute(value: string): string {
    return value
        .replace(/&/g, '&amp;')
        .replace(/"/g, '&quot;')
        .replace(/</g, '&lt;')
        .replace(/>/g, '&gt;');
}

function buildImageHtml(selection: NebulaMediaSelection): string {
    const attributes = [
        'src="' + escapeHtmlAttribute(selection.src) + '"',
        'alt="' + escapeHtmlAttribute(selection.alt) + '"',
    ];
    const styles: string[] = [];

    if (selection.width !== null && Number.isFinite(selection.width) && selection.width > 0) {
        attributes.push('width="' + String(selection.width) + '"');
    }

    if (selection.height !== null && Number.isFinite(selection.height) && selection.height > 0) {
        attributes.push('height="' + String(selection.height) + '"');
    }

    if (selection.alignment === 'left') {
        styles.push('display:block', 'float:left', 'margin:0 16px 16px 0');
    } else if (selection.alignment === 'right') {
        styles.push('display:block', 'float:right', 'margin:0 0 16px 16px');
    } else {
        styles.push('display:block', 'margin:0 auto 16px auto');
    }

    attributes.push('style="' + escapeHtmlAttribute(styles.join(';')) + '"');

    return '<img ' + attributes.join(' ') + '>';
}

export function renderVisualHtml(sourceHtml: string): string {
    return directivesToEditorHtml(sourceHtml).replace(DIRECTIVE_PATTERN, (directive) => buildDirectivePlaceholderHtml(directive));
}

/**
 * Which view a field opens in, remembered per field name.
 *
 * Written only when the admin toggles the view themselves — an explicit choice
 * outranks the protective default below, and nothing else writes here, so the
 * editor never silently develops opinions about how it should open.
 */
const VIEW_PREFERENCE_PREFIX = 'nebula.quill.view.';

function readViewPreference(fieldName: string): 'html' | 'visual' | null {
    if (!fieldName) {
        return null;
    }

    try {
        const stored = window.localStorage?.getItem(VIEW_PREFERENCE_PREFIX + fieldName);
        return stored === 'html' || stored === 'visual' ? stored : null;
    } catch {
        // Private mode, disabled storage, quota — a missing preference is a
        // perfectly good answer, so never let this break the editor.
        return null;
    }
}

function writeViewPreference(fieldName: string, view: 'html' | 'visual'): void {
    if (!fieldName) {
        return;
    }

    try {
        window.localStorage?.setItem(VIEW_PREFERENCE_PREFIX + fieldName, view);
    } catch {
        // See above — remembering is a courtesy, not a requirement.
    }
}

export function serializeEditorHtml(root: HTMLElement): string {
    const clone = root.cloneNode(true) as HTMLElement;

    clone.querySelectorAll<HTMLElement>('.nebula-quill-directive').forEach((placeholder) => {
        placeholder.replaceWith(document.createTextNode(placeholder.dataset.directive ?? ''));
    });

    // Quill's own editing chrome, which is not content. `ql-ui` spans are the
    // bullet/number affordances it injects into list items; they were being
    // written straight into the database, so a saved page carried
    // `<span class="ql-ui" contenteditable="false"></span>` inside every `<li>`
    // and shipped it to the storefront. `contenteditable` is editor state and
    // has no business in stored markup either.
    clone.querySelectorAll('.ql-ui').forEach((element) => element.remove());
    clone.querySelectorAll('[contenteditable]').forEach((element) => element.removeAttribute('contenteditable'));
    restoreLists(clone);

    return directivesFromEditorHtml(normalizeHtml(clone.innerHTML));
}

function getImageAlignment(image: HTMLImageElement): 'left' | 'center' | 'right' {
    const style = (image.getAttribute('style') ?? '').toLowerCase();

    if (style.includes('float:right')) {
        return 'right';
    }

    if (style.includes('margin:0 auto') || style.includes('margin-left:auto') || style.includes('margin-right:auto')) {
        return 'center';
    }

    return 'left';
}

function getImageSelection(image: HTMLImageElement): NebulaMediaSelection {
    const width = image.getAttribute('width');
    const height = image.getAttribute('height');

    return {
        src: image.getAttribute('src') ?? '',
        alt: image.getAttribute('alt') ?? '',
        width: width ? Number(width) : null,
        height: height ? Number(height) : null,
        alignment: getImageAlignment(image),
    };
}

function getImageRange(quill: Quill, image: HTMLImageElement): QuillRange | null {
    const blot = Quill.find(image, true) as { statics?: { blotName?: string } } | null;
    if (!blot) {
        return null;
    }

    const index = quill.getIndex(blot as never);

    return {
        index,
        length: 1,
    };
}

function getDirectiveRange(quill: Quill, directiveElement: HTMLElement): QuillRange | null {
    const blot = Quill.find(directiveElement, true) as { statics?: { blotName?: string } } | null;

    if (!blot) {
        return null;
    }

    return {
        index: quill.getIndex(blot as never),
        length: 1,
    };
}

function insertDirective(
    quill: Quill,
    promise: Promise<string | null>,
    savedRange: QuillRange,
    nextTick?: (callback: () => void) => void,
): void {
    void promise.then((directive) => {
        if (!directive) {
            focusEditorRoot(quill, nextTick);
            return;
        }

        const range = restoreRange(quill, savedRange) ?? savedRange;
        const insertAt = range.index + range.length;
        quill.insertEmbed(insertAt, 'nebula-directive', describeDirective(directive), 'user');
        quill.setSelection(insertAt + 1, 0, 'silent');
        focusEditorRoot(quill, nextTick);
    });
}

function insertAtCursor(textarea: HTMLTextAreaElement, content: string): void {
    const start = textarea.selectionStart ?? textarea.value.length;
    const end = textarea.selectionEnd ?? start;

    textarea.setRangeText(content, start, end, 'end');
    textarea.focus();
}

function buildButton(className: string, title: string, icon?: string): HTMLButtonElement {
    const button = document.createElement('button');
    button.type = 'button';
    button.className = className;
    button.title = title;
    button.setAttribute('aria-label', title);

    if (icon) {
        button.innerHTML = icon;
    }

    return button;
}

/**
 * The Translate toolbar button. `available` renders a plain action button; `upsell` renders the
 * same button with a small "PRO" badge so the merchant sees it is a paid feature before clicking.
 */
function buildTranslateButton(translate: TranslateConfig): HTMLButtonElement {
    const title = translate.mode === 'available'
        ? (translate.label ? 'Translate into ' + translate.label : 'Translate with AI')
        : 'Translate with AI (Nebula Pro)';
    const button = buildButton('ql-translate', title, TRANSLATE_ICON);

    if (translate.mode === 'upsell') {
        button.classList.add('ql-translate--pro');
        button.style.position = 'relative';
        const badge = document.createElement('span');
        badge.textContent = 'PRO';
        badge.style.cssText =
            'position:absolute;top:-5px;right:-7px;font-size:8px;font-weight:700;line-height:1;'
            + 'padding:1px 3px;border-radius:9999px;background:#f59e0b;color:#fff;letter-spacing:.02em;';
        button.appendChild(badge);
    }

    return button;
}

/**
 * Name the picker labels Quill builds from the toolbar selects. Quill gives the
 * label `role="button"` but no name, which axe reports as aria-command-name.
 *
 * @param {HTMLElement} toolbar the toolbar the pickers live in
 * @returns {void}
 */
function namePickers(toolbar: HTMLElement): void {
    const names: Record<string, string> = {
        'ql-header': t('Heading'),
        'ql-align': t('Text alignment'),
    };

    Object.entries(names).forEach(([className, name]) => {
        toolbar.querySelectorAll('.ql-picker.' + className + ' .ql-picker-label').forEach((label) => {
            label.setAttribute('aria-label', name);
        });
    });
}

function buildToolbar(translate?: TranslateConfig | null): HTMLDivElement {
    const toolbar = document.createElement('div');

    const headerGroup = document.createElement('span');
    headerGroup.className = 'ql-formats';
    const headerSelect = document.createElement('select');
    headerSelect.className = 'ql-header';
    [null, '1', '2', '3'].forEach((value) => {
        const option = document.createElement('option');
        if (value !== null) {
            option.value = value;
        } else {
            option.selected = true;
        }
        headerSelect.appendChild(option);
    });
    headerGroup.appendChild(headerSelect);
    toolbar.appendChild(headerGroup);

    const inlineGroup = document.createElement('span');
    inlineGroup.className = 'ql-formats';
    ['bold', 'italic', 'underline', 'strike'].forEach((name) => {
        inlineGroup.appendChild(buildButton('ql-' + name, name));
    });
    toolbar.appendChild(inlineGroup);

    const blockGroup = document.createElement('span');
    blockGroup.className = 'ql-formats';
    ['blockquote', 'code-block'].forEach((name) => {
        blockGroup.appendChild(buildButton('ql-' + name, name));
    });
    toolbar.appendChild(blockGroup);

    const listGroup = document.createElement('span');
    listGroup.className = 'ql-formats';
    const ordered = buildButton('ql-list', 'ordered list');
    ordered.value = 'ordered';
    const bullet = buildButton('ql-list', 'bullet list');
    bullet.value = 'bullet';
    listGroup.appendChild(ordered);
    listGroup.appendChild(bullet);
    toolbar.appendChild(listGroup);

    const mediaGroup = document.createElement('span');
    mediaGroup.className = 'ql-formats';
    ['link', 'image', 'table'].forEach((name) => {
        mediaGroup.appendChild(buildButton('ql-' + name, name));
    });
    toolbar.appendChild(mediaGroup);

    const alignGroup = document.createElement('span');
    alignGroup.className = 'ql-formats';
    const alignSelect = document.createElement('select');
    alignSelect.className = 'ql-align';
    [null, 'center', 'right', 'justify'].forEach((value) => {
        const option = document.createElement('option');
        if (value !== null) {
            option.value = value;
        } else {
            option.selected = true;
        }
        alignSelect.appendChild(option);
    });
    alignGroup.appendChild(alignSelect);
    toolbar.appendChild(alignGroup);

    const directiveGroup = document.createElement('span');
    directiveGroup.className = 'ql-formats';
    directiveGroup.appendChild(buildButton('ql-variable', t('Insert Variable'), VARIABLE_ICON));
    directiveGroup.appendChild(buildButton('ql-widget', t('Insert Widget'), WIDGET_ICON));
    toolbar.appendChild(directiveGroup);

    const historyGroup = document.createElement('span');
    historyGroup.className = 'ql-formats';
    historyGroup.appendChild(buildButton('ql-undo', 'undo', UNDO_ICON));
    historyGroup.appendChild(buildButton('ql-redo', 'redo', REDO_ICON));
    historyGroup.appendChild(buildButton('ql-clean', 'clear formatting'));
    toolbar.appendChild(historyGroup);

    if (translate && translate.mode !== 'hidden') {
        const translateGroup = document.createElement('span');
        translateGroup.className = 'ql-formats';
        translateGroup.appendChild(buildTranslateButton(translate));
        toolbar.appendChild(translateGroup);
    }

    return toolbar;
}

export function registerQuillField(): void {
    const install = (): void => {
        window.Alpine.data('nebulaField_quill', (config: NebulaFieldConfig = {}) => {
            const base = createBaseField(config);
            const baseInit = base.init;
            const baseDestroy = base.destroy;

            return Object.assign(base, {
                editor: null as Quill | null,
                editorReady: false,
                sourceMode: false,
                editorOwnsValue: false,
                lossyContent: false,
                translate: ((config as { translate?: TranslateConfig }).translate ?? null) as TranslateConfig | null,
                toolbarElement: null as HTMLDivElement | null,
                lastRange: null as QuillRange | null,
                savedRange: null as QuillRange | null,
                editingImageRange: null as QuillRange | null,
                linkDialogOpen: false,
                linkDialogUrl: '',
                linkDialogText: '',
                tableDialogOpen: false,
                tableRows: DEFAULT_TABLE_ROWS,
                tableColumns: DEFAULT_TABLE_COLUMNS,

                init(this: QuillState): void {
                    baseInit.call(this);

                    const afterInit = this.$nextTick ?? ((callback: () => void) => callback());
                    afterInit(() => {
                        const host = this.$refs?.editorHost;
                        const fallbackInput = this.$refs?.fallbackInput;
                        const component = this;

                        if (!host || !fallbackInput) {
                            return;
                        }

                        setMediaBaseUrl(asString((config as { mediaUrl?: unknown }).mediaUrl));

                        registerDirectiveBlot();

                        const storedValue = asString(this.value || fallbackInput.value);
                        const initialValue = repairStoredLists(storedValue);
                        if (initialValue !== storedValue) {
                            this.value = initialValue;
                            fallbackInput.value = initialValue;
                        }
                        const toolbar = buildToolbar(this.translate);
                        this.toolbarElement = toolbar;
                        host.before(toolbar);
                        const editor = new Quill(host, {
                            modules: {
                                history: {
                                    delay: HISTORY_DELAY,
                                    maxStack: HISTORY_MAX_STACK,
                                    userOnly: true,
                                },
                                table: true,
                                toolbar: {
                                    container: toolbar,
                                    handlers: {
                                        link(): void {
                                            component.openLinkDialog();
                                        },
                                        image(this: { quill: Quill }): void {
                                            const selection = getDialogRange(this.quill, component.lastRange);
                                            if (!window.NebulaMedia?.open) {
                                                console.error('NebulaMedia is not available.');
                                                return;
                                            }

                                            component.editingImageRange = null;

                                            void window.NebulaMedia.open({ resetSelection: true }).then((imageSelection) => {
                                                if (!imageSelection) {
                                                    focusEditorRoot(this.quill, component.$nextTick);
                                                    return;
                                                }

                                                const imageRange = component.editingImageRange;
                                                const range = imageRange
                                                    ? restoreRange(this.quill, imageRange) ?? imageRange
                                                    : restoreRange(this.quill, selection) ?? selection;
                                                const index = imageRange ? range.index : range.index + range.length;

                                                if (imageRange) {
                                                    this.quill.deleteText(range.index, range.length, 'user');
                                                }

                                                this.quill.clipboard.dangerouslyPasteHTML(
                                                    index,
                                                    buildImageHtml(imageSelection),
                                                    'user',
                                                );
                                                this.quill.setSelection(index + 1, 0, 'silent');
                                                component.lastRange = { index: index + 1, length: 0 };
                                                component.editingImageRange = null;
                                                focusEditorRoot(this.quill, component.$nextTick);
                                            });
                                        },
                                        table(): void {
                                            component.openTableDialog();
                                        },
                                        variable(this: { quill: Quill }): void {
                                            const savedRange = getDialogRange(this.quill, component.lastRange);

                                            if (!window.NebulaDirective?.openVariable) {
                                                console.error('NebulaDirective is not available.');
                                                return;
                                            }

                                            insertDirective(
                                                this.quill,
                                                window.NebulaDirective.openVariable(),
                                                savedRange,
                                                component.$nextTick,
                                            );
                                        },
                                        widget(this: { quill: Quill }): void {
                                            const savedRange = getDialogRange(this.quill, component.lastRange);

                                            if (!window.NebulaDirective?.openWidget) {
                                                console.error('NebulaDirective is not available.');
                                                return;
                                            }

                                            insertDirective(
                                                this.quill,
                                                window.NebulaDirective.openWidget(),
                                                savedRange,
                                                component.$nextTick,
                                            );
                                        },
                                        translate(): void {
                                            component.runTranslate();
                                        },
                                        undo(this: { quill: Quill }): void {
                                            const history = this.quill.getModule('history') as HistoryModule | undefined;
                                            history?.undo();
                                        },
                                        redo(this: { quill: Quill }): void {
                                            const history = this.quill.getModule('history') as HistoryModule | undefined;
                                            history?.redo();
                                        },
                                    },
                                },
                            },
                            readOnly: this.disabled,
                            theme: 'snow',
                        });

                        this.editor = editor;
                        namePickers(toolbar);
                        guardQuillSelection(editor);

                        swapEditorHtml(editor, renderVisualHtml(initialValue));

                        // The stored HTML stays the value until someone edits it.
                        //
                        // Quill's model is a Delta, so loading HTML and reading it
                        // back is lossy for anything Delta cannot express: a
                        // wrapping `<div class="…">`, a class on a paragraph, an
                        // unknown tag. Serializing here — before the admin has
                        // touched anything — meant merely *opening* a page and
                        // saving it rewrote the content. `about-us` lost its
                        // wrapper div and a paragraph class that way, with no edit
                        // at all and nothing on screen to suggest it (D21).
                        //
                        // So the editor is a view over the stored HTML until it
                        // stops being one. The moment a real edit happens the Delta
                        // becomes the truth and the loss is honest — the admin
                        // changed the content and can see what they changed.
                        // Decide once, here, whether an edit would cost anything:
                        // round-trip the stored HTML and see if Quill gives it
                        // back. Comparing with whitespace between tags collapsed,
                        // because indentation is not markup and re-indenting is
                        // not a loss worth warning about.
                        this.lossyContent = initialValue.trim() !== ''
                            && collapseForCompare(initialValue) !== collapseForCompare(serializeEditorHtml(editor.root));

                        fallbackInput.value = asString(this.value);
                        fallbackInput.removeAttribute('name');
                        fallbackInput.hidden = true;
                        host.hidden = false;
                        toolbar.hidden = false;
                        this.editorReady = true;

                        // Open in the view that can hold this content.
                        //
                        // An explicit choice always wins. Failing that, content
                        // the visual editor cannot reproduce opens in the HTML
                        // view, which edits the stored markup directly and loses
                        // nothing — so the first thing an admin does to a page
                        // with a wrapper div or a class is not destroy it. A
                        // warning would have put the burden of noticing on them;
                        // this puts them somewhere it cannot happen.
                        const preferredView = readViewPreference(this.fieldName);
                        const openInHtml = preferredView === 'html'
                            || (preferredView === null && this.lossyContent);

                        if (openInHtml) {
                            this.$nextTick?.(() => this.toggleSourceMode(false));
                        }

                        editor.on('text-change', (
                            _delta: unknown,
                            _oldDelta: unknown,
                            source?: string
                        ) => {
                            // `api` is us loading content, `silent` is internal
                            // bookkeeping; only `user` is a person typing. Paths
                            // that change the content deliberately on the admin's
                            // behalf (HTML source mode, translate) commit the value
                            // themselves right after they paste.
                            if (source !== 'user') {
                                return;
                            }

                            this.editorOwnsValue = true;
                            this.value = serializeEditorHtml(editor.root);
                            fallbackInput.value = asString(this.value);

                            if (
                                window.Nebula?.clearFieldError &&
                                editor.container.classList.contains('nebula-field-error')
                            ) {
                                window.Nebula.clearFieldError(editor.container);
                            }
                        });

                        editor.on('selection-change', (range: { index: number; length: number } | null) => {
                            if (!range) {
                                return;
                            }

                            this.lastRange = {
                                index: range.index,
                                length: range.length,
                            };
                        });

                        editor.root.addEventListener('click', (event) => {
                            const target = event.target;
                            if (!(target instanceof HTMLImageElement) || !window.NebulaMedia?.open) {
                                return;
                            }

                            event.preventDefault();
                            event.stopPropagation();

                            const imageRange = getImageRange(editor, target);
                            if (!imageRange) {
                                return;
                            }

                            component.editingImageRange = imageRange;
                            component.lastRange = imageRange;

                            void window.NebulaMedia.open({
                                resetSelection: false,
                                selection: getImageSelection(target),
                            }).then((imageSelection) => {
                                if (!imageSelection) {
                                    component.editingImageRange = null;
                                    focusEditorRoot(editor, component.$nextTick);
                                    return;
                                }

                                const range = restoreRange(editor, imageRange) ?? imageRange;
                                editor.deleteText(range.index, range.length, 'user');
                                editor.clipboard.dangerouslyPasteHTML(range.index, buildImageHtml(imageSelection), 'user');
                                editor.setSelection(range.index + 1, 0, 'silent');
                                component.lastRange = { index: range.index + 1, length: 0 };
                                component.editingImageRange = null;
                                focusEditorRoot(editor, component.$nextTick);
                            });
                        });

                        editor.root.addEventListener('dblclick', (event) => {
                            const target = event.target;
                            const placeholder = target instanceof HTMLElement
                                ? target.closest<HTMLElement>('.nebula-quill-directive')
                                : null;

                            if (!placeholder) {
                                return;
                            }

                            const directive = placeholder.dataset.directive ?? '';
                            const range = getDirectiveRange(editor, placeholder);

                            if (!range) {
                                return;
                            }

                            const openOptions: NebulaDirectiveOpenOptions = { directive };

                            if (placeholder.dataset.kind === 'widget' && window.NebulaDirective?.openWidget) {
                                event.preventDefault();
                                event.stopPropagation();
                                component.lastRange = range;

                                void window.NebulaDirective.openWidget(openOptions).then((updatedDirective) => {
                                    if (!updatedDirective) {
                                        focusEditorRoot(editor, component.$nextTick);
                                        return;
                                    }

                                    const directiveRange = restoreRange(editor, range) ?? range;
                                    editor.deleteText(directiveRange.index, directiveRange.length, 'user');
                                    editor.insertEmbed(
                                        directiveRange.index,
                                        'nebula-directive',
                                        describeDirective(updatedDirective),
                                        'user',
                                    );
                                    editor.setSelection(directiveRange.index + 1, 0, 'silent');
                                    component.lastRange = { index: directiveRange.index + 1, length: 0 };
                                    focusEditorRoot(editor, component.$nextTick);
                                });

                                return;
                            }

                            if (placeholder.dataset.kind === 'variable' && window.NebulaDirective?.openVariable) {
                                event.preventDefault();
                                event.stopPropagation();
                                component.lastRange = range;

                                void window.NebulaDirective.openVariable(openOptions).then((updatedDirective) => {
                                    if (!updatedDirective) {
                                        focusEditorRoot(editor, component.$nextTick);
                                        return;
                                    }

                                    const directiveRange = restoreRange(editor, range) ?? range;
                                    editor.deleteText(directiveRange.index, directiveRange.length, 'user');
                                    editor.insertEmbed(
                                        directiveRange.index,
                                        'nebula-directive',
                                        describeDirective(updatedDirective),
                                        'user',
                                    );
                                    editor.setSelection(directiveRange.index + 1, 0, 'silent');
                                    component.lastRange = { index: directiveRange.index + 1, length: 0 };
                                    focusEditorRoot(editor, component.$nextTick);
                                });
                            }
                        });
                    });
                },

                handleSourceInput(this: QuillState): void {
                    const fallbackInput = this.$refs?.fallbackInput;

                    if (!fallbackInput) {
                        return;
                    }

                    // Typing here hands authority back to the raw HTML. Quill's
                    // render of the *previous* value is now stale, so it must not
                    // be allowed to overwrite what was just typed — which is what
                    // happened when the admin switched to the editor to look at
                    // their markup and it came back normalised.
                    this.editorOwnsValue = false;
                    this.value = fallbackInput.value;
                },

                runTranslate(this: QuillState): void {
                    const editor = window.Alpine.raw(this.editor);
                    const translate = this.translate;
                    if (!translate) {
                        return;
                    }

                    // Pro absent: the button is purely a marketing prompt.
                    if (translate.mode === 'upsell') {
                        const upsell = translate.upsell;
                        if (upsell && window.Nebula?.upsell) {
                            window.Nebula.upsell({
                                title: upsell.title,
                                message: upsell.message,
                                ctaLabel: upsell.ctaLabel,
                                ctaUrl: upsell.ctaUrl,
                            });
                        }
                        return;
                    }

                    if (translate.mode !== 'available' || !translate.url || !editor) {
                        return;
                    }

                    const fallbackInput = this.$refs?.fallbackInput;
                    const button = this.toolbarElement?.querySelector<HTMLButtonElement>('.ql-translate') ?? null;
                    const content = this.sourceMode && fallbackInput
                        ? fallbackInput.value
                        : serializeEditorHtml(editor.root);

                    if (content.trim() === '') {
                        window.nebulaToast?.('notice', t('Nothing to translate yet.'));
                        return;
                    }

                    if (button) {
                        button.disabled = true;
                        button.classList.add('ql-translate--loading');
                    }

                    const formKey = document.querySelector<HTMLInputElement>('[name=form_key]')?.value ?? '';
                    const body = new URLSearchParams({
                        form_key: formKey,
                        content,
                        store_id: String(translate.storeId ?? 0),
                    });

                    fetch(translate.url, {
                        method: 'POST',
                        credentials: 'same-origin',
                        headers: { 'X-Requested-With': 'XMLHttpRequest' },
                        body,
                    })
                        .then((response) => {
                            if (!response.ok) {
                                throw new Error('HTTP ' + response.status);
                            }
                            return response.json() as Promise<{ success?: boolean; content?: string; message?: string }>;
                        })
                        .then((data) => {
                            if (!data.success || typeof data.content !== 'string') {
                                throw new Error(data.message || t('Translation failed.'));
                            }

                            const translated = data.content;

                            if (this.sourceMode && fallbackInput) {
                                fallbackInput.value = translated;
                                this.handleSourceInput();
                            } else {
                                // Drop any stale browser selection before swapping contents: a
                                // native range left pointing into the replaced DOM makes Quill's
                                // selection mapping read a null leaf (selection.ts "offset of null").
                                // Same guard the source-mode toggle uses.
                                editor.blur();
                                if (typeof window !== 'undefined') {
                                    window.getSelection?.()?.removeAllRanges();
                                }

                                swapEditorHtml(editor, renderVisualHtml(translated));
                                this.editorOwnsValue = true;
                                this.value = serializeEditorHtml(editor.root);
                                if (fallbackInput) {
                                    fallbackInput.value = asString(this.value);
                                }
                            }

                            window.nebulaToast?.('success', t('Field translated.'));
                        })
                        .catch((error: Error) => {
                            window.nebulaToast?.('error', 'Translate failed: ' + (error?.message || 'unknown error'));
                        })
                        .finally(() => {
                            if (button) {
                                button.disabled = false;
                                button.classList.remove('ql-translate--loading');
                            }
                        });
                },

                toggleSourceMode(this: QuillState, remember = true): void {
                    // Alpine proxies nested objects. Quill/Parchment identify blots by object
                    // identity, so mutating through a proxy breaks later DOM-to-model updates.
                    const editor = window.Alpine.raw(this.editor);
                    const fallbackInput = this.$refs?.fallbackInput;
                    const host = this.$refs?.editorHost;

                    if (!fallbackInput || !host) {
                        return;
                    }

                    // `remember` is false only for the automatic open below, so
                    // the protective default never masquerades as a choice the
                    // admin made.
                    if (remember) {
                        writeViewPreference(this.fieldName, this.sourceMode ? 'visual' : 'html');
                    }

                    if (this.sourceMode) {
                        // → rich text. Reveal the editor BEFORE Quill mutates it, so its selection
                        //   updates never run against a hidden root (which throws inside Quill).
                        this.sourceMode = false;
                        fallbackInput.hidden = true;
                        host.hidden = false;
                        if (this.toolbarElement) {
                            this.toolbarElement.hidden = false;
                        }

                        if (editor) {
                            swapEditorHtml(editor, renderVisualHtml(fallbackInput.value));

                            // Render it, do not claim it. `this.value` is already
                            // the HTML the admin typed, and Quill has just made a
                            // best-effort rendering of it; overwriting the value
                            // with that rendering would throw away hand-written
                            // markup for the crime of looking at it. Authority
                            // passes to the editor only when someone edits *in*
                            // it, which the `text-change` handler covers.
                        }

                        focusEditorRoot(editor, this.$nextTick);
                        return;
                    }

                    // → source/HTML. Snapshot, then drop the selection (blur + clear the native range)
                    //   BEFORE hiding the editor, so the selectionchange the hide triggers doesn't read
                    //   a range from a now-hidden root (Quill selection.ts "offset of null" crash).
                    if (editor) {
                        // Only take Quill's version when Quill's version is the
                        // truth. On an untouched field the stored HTML is, and
                        // snapshotting here would show the admin a rewritten
                        // document and then make that rewrite the value — the
                        // same silent loss, one click further along.
                        if (this.editorOwnsValue) {
                            this.value = serializeEditorHtml(editor.root);
                        }
                        fallbackInput.value = asString(this.value);
                        editor.blur();
                    }

                    const activeSelection = typeof window !== 'undefined' ? window.getSelection?.() : null;
                    activeSelection?.removeAllRanges();

                    this.sourceMode = true;
                    fallbackInput.hidden = false;
                    host.hidden = true;
                    if (this.toolbarElement) {
                        this.toolbarElement.hidden = true;
                    }
                    fallbackInput.focus();
                },

                openSourceVariablePicker(this: QuillState): void {
                    const fallbackInput = this.$refs?.fallbackInput;

                    if (!fallbackInput || !window.NebulaDirective?.openVariable) {
                        return;
                    }

                    void window.NebulaDirective.openVariable().then((directive) => {
                        if (!directive) {
                            return;
                        }

                        insertAtCursor(fallbackInput, directive);
                        this.handleSourceInput();
                    });
                },

                openSourceWidgetPicker(this: QuillState): void {
                    const fallbackInput = this.$refs?.fallbackInput;

                    if (!fallbackInput || !window.NebulaDirective?.openWidget) {
                        return;
                    }

                    void window.NebulaDirective.openWidget().then((directive) => {
                        if (!directive) {
                            return;
                        }

                        insertAtCursor(fallbackInput, directive);
                        this.handleSourceInput();
                    });
                },

                openSourceImagePicker(this: QuillState): void {
                    const fallbackInput = this.$refs?.fallbackInput;

                    if (!fallbackInput || !window.NebulaMedia?.open) {
                        return;
                    }

                    void window.NebulaMedia.open({ resetSelection: true }).then((imageSelection) => {
                        if (!imageSelection) {
                            return;
                        }

                        insertAtCursor(fallbackInput, buildImageHtml(imageSelection));
                        this.handleSourceInput();
                    });
                },

                openLinkDialog(this: QuillState): void {
                    const editor = window.Alpine.raw(this.editor);
                    if (!editor) {
                        return;
                    }

                    const range = getDialogRange(editor, this.lastRange);
                    const formats = editor.getFormat(range.index, range.length);

                    this.savedRange = cloneRange(range);
                    this.linkDialogUrl = typeof formats.link === 'string' ? formats.link : '';
                    this.linkDialogText = range.length > 0 ? getSelectedText(editor, range) : this.linkDialogUrl;
                    this.linkDialogOpen = true;

                    this.$nextTick?.(() => {
                        this.$refs?.linkUrlInput?.focus();
                        this.$refs?.linkUrlInput?.select();
                    });
                },

                closeLinkDialog(this: QuillState): void {
                    // The dialog listens for Escape on the window while closed too; only refocus for a real close.
                    if (!this.linkDialogOpen) {
                        return;
                    }
                    this.linkDialogOpen = false;
                    focusEditorRoot(window.Alpine.raw(this.editor), this.$nextTick);
                },

                submitLinkDialog(this: QuillState): void {
                    const editor = window.Alpine.raw(this.editor);
                    if (!editor) {
                        return;
                    }

                    const url = this.linkDialogUrl.trim();
                    const text = this.linkDialogText.trim();
                    const range = restoreRange(editor, this.savedRange) ?? {
                        index: editor.getLength(),
                        length: 0,
                    };

                    if (range.length > 0) {
                        if (url === '') {
                            editor.formatText(range.index, range.length, 'link', false, 'user');
                        } else {
                            const currentText = getSelectedText(editor, range);
                            if (text !== '' && text !== currentText) {
                                editor.deleteText(range.index, range.length, 'user');
                                editor.insertText(range.index, text, { link: url }, 'user');
                                editor.setSelection(range.index + text.length, 0, 'silent');
                                this.lastRange = { index: range.index + text.length, length: 0 };
                            } else {
                                editor.formatText(range.index, range.length, 'link', url, 'user');
                                this.lastRange = cloneRange(range);
                            }
                        }
                    } else if (url !== '') {
                        const displayText = text !== '' ? text : url;
                        editor.insertText(range.index, displayText, { link: url }, 'user');
                        editor.setSelection(range.index + displayText.length, 0, 'silent');
                        this.lastRange = { index: range.index + displayText.length, length: 0 };
                    }

                    this.linkDialogOpen = false;
                    this.savedRange = null;
                    focusEditorRoot(editor, this.$nextTick);
                },

                openTableDialog(this: QuillState): void {
                    const editor = window.Alpine.raw(this.editor);
                    if (!editor) {
                        return;
                    }

                    this.savedRange = getDialogRange(editor, this.lastRange);
                    this.tableRows = DEFAULT_TABLE_ROWS;
                    this.tableColumns = DEFAULT_TABLE_COLUMNS;
                    this.tableDialogOpen = true;

                    this.$nextTick?.(() => {
                        this.$refs?.tableRowsInput?.focus();
                        this.$refs?.tableRowsInput?.select();
                    });
                },

                closeTableDialog(this: QuillState): void {
                    if (!this.tableDialogOpen) {
                        return;
                    }
                    this.tableDialogOpen = false;
                    focusEditorRoot(window.Alpine.raw(this.editor), this.$nextTick);
                },

                submitTableDialog(this: QuillState): void {
                    const editor = window.Alpine.raw(this.editor);
                    if (!editor) {
                        return;
                    }

                    const rows = Number(this.tableRows);
                    const columns = Number(this.tableColumns);

                    if (!Number.isInteger(rows) || rows <= 0 || !Number.isInteger(columns) || columns <= 0) {
                        return;
                    }

                    restoreRange(editor, this.savedRange);
                    const table = editor.getModule('table') as TableModule | undefined;
                    if (table && typeof table.insertTable === 'function') {
                        table.insertTable(rows, columns);
                    }

                    this.lastRange = cloneRange(this.savedRange);
                    this.tableDialogOpen = false;
                    this.savedRange = null;
                    focusEditorRoot(editor, this.$nextTick);
                },

                destroy(this: QuillState): void {
                    this.editor = null;
                    if (typeof baseDestroy === 'function') {
                        baseDestroy.call(this);
                    }
                },

                validate(this: QuillState): boolean {
                    const editor = window.Alpine.raw(this.editor);
                    if (!window.Nebula?.validateValue) {
                        return true;
                    }

                    const message = window.Nebula.validateValue(this.value, this.validation);
                    const field = editor?.container;

                    if (!field || !window.Nebula.clearFieldError || !window.Nebula.setFieldError) {
                        return message === null;
                    }

                    window.Nebula.clearFieldError(field);

                    if (message !== null) {
                        window.Nebula.setFieldError(field, message);
                        return false;
                    }

                    return true;
                },
            });
        });
    };

    if (window.Alpine) {
        install();
    }

    document.addEventListener('alpine:init', install);
}

/**
 * Controller returned by {@link createStandaloneQuill}.
 */
export interface NebulaQuillController {
    getHtml(): string;
    setHtml(html: string): void;
    destroy(): void;
}

/**
 * A compact toolbar for the standalone editor: formatting, lists, link, image, align,
 * clean. (The directive/widget/variable + table buttons of the Alpine field depend on
 * server-rendered dialogs that the live inspector does not host, so they are omitted.)
 */
export function buildSimpleToolbar(): HTMLDivElement {
    const toolbar = document.createElement('div');

    const headerGroup = document.createElement('span');
    headerGroup.className = 'ql-formats';
    const headerSelect = document.createElement('select');
    headerSelect.className = 'ql-header';
    [null, '1', '2', '3'].forEach((value) => {
        const option = document.createElement('option');
        if (value !== null) {
            option.value = value;
        } else {
            option.selected = true;
        }
        headerSelect.appendChild(option);
    });
    headerGroup.appendChild(headerSelect);
    toolbar.appendChild(headerGroup);

    const inlineGroup = document.createElement('span');
    inlineGroup.className = 'ql-formats';
    ['bold', 'italic', 'underline', 'strike'].forEach((name) => {
        inlineGroup.appendChild(buildButton('ql-' + name, name));
    });
    toolbar.appendChild(inlineGroup);

    const listGroup = document.createElement('span');
    listGroup.className = 'ql-formats';
    const ordered = buildButton('ql-list', 'ordered list');
    ordered.value = 'ordered';
    const bullet = buildButton('ql-list', 'bullet list');
    bullet.value = 'bullet';
    listGroup.appendChild(ordered);
    listGroup.appendChild(bullet);
    toolbar.appendChild(listGroup);

    const mediaGroup = document.createElement('span');
    mediaGroup.className = 'ql-formats';
    ['link', 'image'].forEach((name) => {
        mediaGroup.appendChild(buildButton('ql-' + name, name));
    });
    toolbar.appendChild(mediaGroup);

    const alignGroup = document.createElement('span');
    alignGroup.className = 'ql-formats';
    const alignSelect = document.createElement('select');
    alignSelect.className = 'ql-align';
    [null, 'center', 'right', 'justify'].forEach((value) => {
        const option = document.createElement('option');
        if (value !== null) {
            option.value = value;
        } else {
            option.selected = true;
        }
        alignSelect.appendChild(option);
    });
    alignGroup.appendChild(alignSelect);
    toolbar.appendChild(alignGroup);

    const cleanGroup = document.createElement('span');
    cleanGroup.className = 'ql-formats';
    cleanGroup.appendChild(buildButton('ql-clean', 'clear formatting'));
    toolbar.appendChild(cleanGroup);

    return toolbar;
}

/**
 * Create a standalone Quill editor not bound to the NebulaForm Alpine model — for hosts
 * like the Nebula CMS live inspector that hold their own reactive state. Mounts a Quill
 * snow editor on `host`, seeds it with `value`, and invokes `onChange(html)` on every
 * edit. Images route through the Nebula media picker (window.NebulaMedia); links use
 * Quill's built-in tooltip. Returns a controller for value sync + teardown.
 */
export function createStandaloneQuill(
    host: HTMLElement,
    value: string,
    onChange: (html: string) => void,
): NebulaQuillController {
    registerDirectiveBlot();

    const toolbar = buildSimpleToolbar();
    host.before(toolbar);

    const editor = new Quill(host, {
        modules: {
            history: {
                delay: HISTORY_DELAY,
                maxStack: HISTORY_MAX_STACK,
                userOnly: true,
            },
            toolbar: {
                container: toolbar,
                handlers: {
                    image(this: { quill: Quill }): void {
                        if (!window.NebulaMedia?.open) {
                            console.error('NebulaMedia is not available.');
                            return;
                        }

                        const range = this.quill.getSelection(true) ?? getEndRange(this.quill);

                        void window.NebulaMedia.open({ resetSelection: true }).then((selection) => {
                            if (!selection) {
                                return;
                            }

                            const index = range.index + range.length;
                            this.quill.clipboard.dangerouslyPasteHTML(index, buildImageHtml(selection), 'user');
                            this.quill.setSelection(index + 1, 0, 'silent');
                        });
                    },
                },
            },
        },
        theme: 'snow',
    });

    guardQuillSelection(editor);

    swapEditorHtml(editor, renderVisualHtml(asString(value)));

    // No suppress flag. Every swap on this controller goes through `swapEditorHtml`, which
    // applies as `'silent'` and emits no `text-change`, so a guard around `setHtml` could never
    // see a true value. Only a real edit reaches this handler.
    editor.on('text-change', () => {
        onChange(serializeEditorHtml(editor.root));
    });

    return {
        getHtml: (): string => serializeEditorHtml(editor.root),
        setHtml: (html: string): void => {
            swapEditorHtml(editor, renderVisualHtml(asString(html)));
        },
        destroy: (): void => {
            toolbar.remove();
        },
    };
}
