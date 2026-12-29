/**
 * Contracts for the Nebula email editor.
 *
 * These are the single source of truth shared by the framework-agnostic core
 * ({@link EmailEditorCore}) and the Alpine shell (ts/pages/email-editor.ts), and
 * they mirror the PHP endpoints of `Nebula_Email` (preview/render,
 * template/save). Keep them in sync with those controllers.
 */

/** What the editor is currently editing. Header/footer are edited exactly like a template. */
export type EmailEditorMode = 'template' | 'header' | 'footer';

/** Magento template type: HTML or plain text. */
export type EmailTemplateType = 'html' | 'text';

/**
 * How the rendered email sources its base CSS.
 * - `theme`  — the frontend theme's `email.css` / `email-inline.css` (default).
 * - `custom` — the author's stylesheet instead of the theme's.
 * - `both`   — theme CSS first, then the author's on top.
 */
export type CssMode = 'theme' | 'custom' | 'both';

/** Where the preview's business variables come from. */
export type VarsMode = 'sample' | 'record';

/** A store view the preview can render as; `themeId`/`themeLabel` are the theme it resolves to. */
export interface StoreOption {
    id: number;
    name: string;
    themeId: number;
    themeLabel: string;
}

/** A frontend theme available for the optional force-theme override. */
export interface ThemeOption {
    id: number;
    label: string;
}

/** The config blob the editor page emits (read once at init). */
export interface EmailEditorConfig {
    mode: EmailEditorMode;
    formKey: string;
    /** POST endpoint that renders the live preview. */
    previewUrl: string;
    /** POST endpoint that emails the current draft to an address. */
    sendTestUrl?: string;
    /** POST endpoint that persists the template / partial. */
    saveUrl: string;
    /** POST endpoint that resets a header/footer partial to the theme/file default. */
    resetUrl?: string;
    /** POST endpoint that deletes a saved template. */
    deleteUrl?: string;
    /** Admin URL of the email-template grid, for the post-delete redirect. */
    listUrl?: string;
    /** Optional GET endpoint for the "load from record" picker. */
    recordSearchUrl?: string;
    stores: StoreOption[];
    themes: ThemeOption[];
    /** orig_template_code → var-builder entity type, for the record picker. */
    entityTypeMap?: Record<string, string>;
    template: EmailTemplateData;
    /** Preview state to open with (defaults applied by the core when absent). */
    initial?: Partial<PreviewState>;
}

/** The persisted fields of the template (or header/footer partial). */
export interface EmailTemplateData {
    templateId: number | null;
    code: string;
    subject: string;
    type: EmailTemplateType;
    text: string;
    styles: string;
    origTemplateCode: string | null;
    /** Entity type the real-record var-builder should use (e.g. `order`, `customer`). */
    entityType?: string | null;
    origTemplateVariables?: string | null;
    /** The fields hold a core default text that no row stores yet. */
    defaultLoaded?: boolean;
}

/** The preview-only knobs (do not mark the document dirty). */
export interface PreviewState {
    storeId: number;
    forceThemeId: number | null;
    cssMode: CssMode;
    customCss: string;
    varsMode: VarsMode;
    recordId: string | null;
}

/** Request body sent to `nebulaemail/preview/render`. */
export interface PreviewRequest {
    mode: EmailEditorMode;
    templateId: number | null;
    entityType?: string | null;
    type: EmailTemplateType;
    text: string;
    styles: string;
    storeId: number;
    forceThemeId: number | null;
    cssMode: CssMode;
    customCss: string;
    varsMode: VarsMode;
    recordId: string | null;
    /**
     * Preview-only author "test data": scalar values keyed by var `code`, layered
     * over the resolved sample/record vars server-side (see OverrideVarsMerger) so
     * a `{{if}}`/`{{var}}` can be exercised live. Never sent with a real email.
     */
    overrideVars?: Record<string, string | boolean>;
    form_key: string;
}

/** Response from the preview endpoint. `html` is always present, even on soft failures. */
export interface PreviewResponse {
    html: string;
    /** Non-fatal notices to strip over the preview (e.g. "email CSS could not be resolved"). */
    warnings?: string[];
    /** Fatal render error; the core surfaces it without blanking the last good preview. */
    error?: string;
}

/**
 * Renders a preview. The core owns debouncing and abort; an implementation is a
 * thin `fetch` wrapper (production) or a stub (tests). It must honour `signal`.
 */
export type PreviewTransport = (
    request: PreviewRequest,
    signal: AbortSignal,
) => Promise<PreviewResponse>;

/** One replacement in the source, with the caret going after `text`. */
export interface SourceChange {
    from: number;
    to: number;
    text: string;
}

/** Decide what an insertion at the caret changes in the source. */
export type PlaceInsertion = (source: string, change: SourceChange) => SourceChange;

/**
 * A pluggable code editor. `TextareaCodeEditor` is the zero-dependency default
 * (and the test target); `CodeMirrorEditor` swaps in syntax highlighting + line
 * numbers. The core only ever talks to this interface, so neither it nor the
 * native-admin port depends on a specific editor library.
 */
export interface CodeEditor {
    getValue(): string;
    setValue(value: string): void;
    /** Register a change handler. The most recent registration wins. */
    onChange(handler: (value: string) => void): void;
    /** Insert text at the caret (used by the insert-variable/widget/image helpers). */
    insertAtCursor(text: string, place?: PlaceInsertion): void;
    focus(): void;
    destroy(): void;
}
