import type {
    CodeEditor,
    CssMode,
    EmailEditorMode,
    EmailTemplateType,
    PreviewRequest,
    PlaceInsertion,
    PreviewResponse,
    PreviewState,
    PreviewTransport,
    VarsMode,
} from './types';

/** Everything {@link EmailEditorCore} needs, injected so it stays framework- and DOM-library-agnostic. */
export interface EmailEditorDeps {
    /** The HTML/text source editor. */
    source: CodeEditor;
    /** The per-template styles editor (`template_styles`). */
    styles: CodeEditor;
    /** Sandboxed iframe the rendered preview is written into via `srcdoc`. */
    preview: HTMLIFrameElement;
    /** Renders a preview; the core owns debounce + abort, this just does the round-trip. */
    transport: PreviewTransport;
    /** Immutable facts about what is being edited. */
    context: EmailEditorContext;
    /** Opening preview state; missing keys fall back to sensible defaults. */
    initial?: Partial<PreviewState>;
    /** Fired when the unsaved-changes flag flips. */
    onDirtyChange?: (dirty: boolean) => void;
    /** Fired with a fatal render error; the last good preview is left on screen. */
    onError?: (message: string) => void;
    /** Fired with non-fatal notices (e.g. unresolved theme CSS). */
    onWarnings?: (warnings: string[]) => void;
    /** Debounce before a preview request; defaults to 400 ms. */
    debounceMs?: number;
}

/** Immutable identity of the thing being edited. */
export interface EmailEditorContext {
    mode: EmailEditorMode;
    templateId: number | null;
    entityType?: string | null | undefined;
    type: EmailTemplateType;
    formKey: string;
}

const DEFAULT_DEBOUNCE_MS = 400;

function errorMessage(error: unknown): string {
    return error instanceof Error ? error.message : String(error);
}

/**
 * Framework-agnostic heart of the email editor.
 *
 * It owns the live-preview loop and nothing else: it watches the source/styles
 * editors and the preview knobs, debounces, cancels any in-flight request, and
 * writes the rendered HTML into the preview iframe. It has no dependency on
 * Alpine, Nebula, or a specific code-editor library — the Alpine shell wires it
 * up for Nebula, and the same class can be driven from the native Luma admin.
 *
 * Deliberately a plain class (not Alpine reactive data): it sidesteps the
 * `const self = this` proxy-aliasing trap that bit other Nebula components, and
 * it is unit-testable with a fake transport and a `<textarea>` editor.
 */
export class EmailEditorCore {
    private readonly debounceMs: number;
    private readonly state: PreviewState;

    private timer: ReturnType<typeof setTimeout> | null = null;
    private controller: AbortController | null = null;
    private dirty = false;
    private destroyed = false;

    constructor(private readonly deps: EmailEditorDeps) {
        this.debounceMs = deps.debounceMs ?? DEFAULT_DEBOUNCE_MS;
        this.state = {
            storeId: deps.initial?.storeId ?? 0,
            forceThemeId: deps.initial?.forceThemeId ?? null,
            cssMode: deps.initial?.cssMode ?? 'theme',
            customCss: deps.initial?.customCss ?? '',
            varsMode: deps.initial?.varsMode ?? 'sample',
            recordId: deps.initial?.recordId ?? null,
        };

        // Editing the body or the per-template styles is a content change:
        // it both dirties the document and re-renders the preview.
        this.deps.source.onChange(() => this.onContentChange());
        this.deps.styles.onChange(() => this.onContentChange());
    }

    // ── Preview context (does NOT dirty the document) ────────────────────────

    setStore(storeId: number): void {
        this.state.storeId = storeId;
        this.schedulePreview();
    }

    /**
     * Point the preview at a newly-persisted template id (after a create). Without
     * this the core keeps templateId=null, so the preview can no longer resolve the
     * saved template's orig_template_code (entity type, record picker) after a create.
     */
    setTemplateId(templateId: number): void {
        this.deps.context.templateId = templateId;
        this.schedulePreview();
    }

    setForceTheme(themeId: number | null): void {
        this.state.forceThemeId = themeId;
        this.schedulePreview();
    }

    setVarsMode(mode: VarsMode): void {
        this.state.varsMode = mode;
        this.schedulePreview();
    }

    setRecord(recordId: string | null): void {
        this.state.recordId = recordId;
        this.schedulePreview();
    }

    // ── CSS override (IS a content change) ───────────────────────────────────

    setCssMode(mode: CssMode): void {
        this.state.cssMode = mode;
        this.onContentChange();
    }

    setCustomCss(css: string): void {
        this.state.customCss = css;
        this.onContentChange();
    }

    // ── Insert helpers (delegate to the source editor, which re-fires change) ─

    insertIntoSource(text: string, place?: PlaceInsertion): void {
        this.deps.source.insertAtCursor(text, place);
    }

    /** The current HTML body — the visual (Quill) editor seeds itself from this. */
    getSource(): string {
        return this.deps.source.getValue();
    }

    /**
     * Replace the HTML body from the visual editor. Marks the document dirty and
     * re-renders the preview, exactly like a keystroke in the source editor — so
     * the source pane and preview always reflect the last visual edit. Only ever
     * called when the user actually edits in Visual mode (the guard lives in the
     * shell), so a template opened-but-not-edited in Visual is never rewritten.
     */
    setSourceHtml(html: string): void {
        this.deps.source.setValue(html);
        this.onContentChange();
    }

    /** The per-template styles (`template_styles`). */
    getStyles(): string {
        return this.deps.styles.getValue();
    }

    /**
     * Replace the per-template styles. Used when the shell folds a custom-CSS
     * override into the template's own styles on save, so the Styles editor
     * reflects what was persisted and later saves keep it.
     */
    setStyles(styles: string): void {
        this.deps.styles.setValue(styles);
        this.onContentChange();
    }

    // ── Preview loop ─────────────────────────────────────────────────────────

    /** Render immediately, bypassing the debounce (used on open and in tests). */
    refresh(): Promise<void> {
        this.clearTimer();
        return this.runPreview();
    }

    private onContentChange(): void {
        this.markDirty(true);
        this.schedulePreview();
    }

    private schedulePreview(): void {
        this.clearTimer();
        this.timer = setTimeout(() => {
            this.timer = null;
            void this.runPreview();
        }, this.debounceMs);
    }

    private async runPreview(): Promise<void> {
        if (this.destroyed) {
            return;
        }

        // Supersede any request still in flight — the newest input wins.
        this.controller?.abort();
        const controller = new AbortController();
        this.controller = controller;

        const request = this.buildRequest();

        try {
            const response = await this.deps.transport(request, controller.signal);
            if (controller.signal.aborted || this.controller !== controller) {
                return;
            }
            this.applyPreview(response);
        } catch (error) {
            if (controller.signal.aborted || this.controller !== controller) {
                return;
            }
            this.deps.onError?.(errorMessage(error));
        } finally {
            if (this.controller === controller) {
                this.controller = null;
            }
        }
    }

    private applyPreview(response: PreviewResponse): void {
        // `html` is always present (soft failures ship a last-good or error card),
        // so a warning or error never blanks the preview pane.
        this.deps.preview.srcdoc = response.html;

        // Publish the CURRENT warnings/error on every render, so a later clean
        // response clears a stale one instead of leaving it on screen forever.
        this.deps.onWarnings?.(response.warnings ?? []);
        this.deps.onError?.(response.error ?? '');
    }

    /**
     * Render an arbitrary fragment (e.g. the header or footer `{{template …}}`
     * include on its own) with the CURRENT preview context — same store, theme,
     * css mode and vars as the live preview. The Visual tab uses this to paint
     * the read-only header/footer chrome around the editable middle, so what you
     * see there matches how the email actually renders. Runs on its own
     * AbortController so it never disturbs the debounced live-preview loop.
     */
    async renderFragment(text: string): Promise<string> {
        const request: PreviewRequest = { ...this.buildRequest(), text };
        const controller = new AbortController();
        const response = await this.deps.transport(request, controller.signal);
        return response.html;
    }

    buildRequest(): PreviewRequest {
        return {
            mode: this.deps.context.mode,
            templateId: this.deps.context.templateId,
            entityType: this.deps.context.entityType ?? null,
            type: this.deps.context.type,
            text: this.deps.source.getValue(),
            styles: this.deps.styles.getValue(),
            storeId: this.state.storeId,
            forceThemeId: this.state.forceThemeId,
            cssMode: this.state.cssMode,
            customCss: this.state.customCss,
            varsMode: this.state.varsMode,
            recordId: this.state.recordId,
            form_key: this.deps.context.formKey,
        };
    }

    // ── Dirty tracking ───────────────────────────────────────────────────────

    isDirty(): boolean {
        return this.dirty;
    }

    /** Call after a successful save. */
    markSaved(): void {
        this.markDirty(false);
    }

    private markDirty(next: boolean): void {
        if (this.dirty === next) {
            return;
        }
        this.dirty = next;
        this.deps.onDirtyChange?.(next);
    }

    /** Read-only snapshot of the preview context (for the shell and tests). */
    getState(): Readonly<PreviewState> {
        return { ...this.state };
    }

    // ── Teardown ─────────────────────────────────────────────────────────────

    destroy(): void {
        this.destroyed = true;
        this.clearTimer();
        this.controller?.abort();
        this.controller = null;
        this.deps.source.destroy();
        this.deps.styles.destroy();
    }

    private clearTimer(): void {
        if (this.timer !== null) {
            clearTimeout(this.timer);
            this.timer = null;
        }
    }
}
