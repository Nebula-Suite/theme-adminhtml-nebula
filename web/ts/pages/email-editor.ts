/**
 * Nebula email editor — Alpine shell.
 *
 * This is the thin Nebula-specific layer over the framework-agnostic
 * {@link EmailEditorCore}: it reads the page config, builds the code editors and
 * the `fetch` transport, wires the toolbar, and bridges Nebula's toast and the
 * existing variable/media pickers. All the preview logic lives in the
 * core, which is why the same core can be driven from the native Luma admin with
 * a different (non-Alpine) shell.
 */
import { t } from '../i18n';
import { EmailEditorCore } from '../email/EmailEditorCore';
import { makeCodeEditor } from '../email/makeCodeEditor';
import { buildSendTestRequest, looksLikeEmail } from '../email/sendTest';
import type { SendTestResponse } from '../email/sendTest';
import type { CodeEditor } from '../email/types';
import type {
    CssMode,
    EmailEditorConfig,
    PreviewRequest,
    PreviewResponse,
    PreviewTransport,
    VarsMode,
} from '../email/types';
import { escapeAttr } from '../fields/emailTokenModel';
import { renderEmailTextPanel } from '../email/emailTextPanel';

interface SaveResponse {
    success: boolean;
    message?: string;
    templateId?: number;
}

/** Minimal view of the global media picker (not declared on the shared Window type). */
interface MediaApi {
    open?(): Promise<{ src?: string } | null>;
}

function readConfig(el: HTMLElement | undefined): EmailEditorConfig | null {
    if (!el?.textContent) {
        return null;
    }
    try {
        return JSON.parse(el.textContent) as EmailEditorConfig;
    } catch {
        return null;
    }
}

async function jsonPost<T>(url: string, body: unknown, signal?: AbortSignal): Promise<T> {
    // Magento's admin dispatch (_processUrlKeys) validates form_key as a request
    // PARAM before the controller runs — a raw JSON body isn't seen there — so
    // carry the token in the query string too. It stays in the body as well for
    // the controller's own defence-in-depth check.
    let target = url;
    if (body && typeof body === 'object' && 'form_key' in (body as Record<string, unknown>)) {
        const withKey = new URL(url, window.location.origin);
        withKey.searchParams.set('form_key', String((body as Record<string, unknown>)['form_key']));
        target = withKey.toString();
    }

    const init: RequestInit = {
        method: 'POST',
        credentials: 'same-origin',
        headers: { 'Content-Type': 'application/json', 'X-Requested-With': 'XMLHttpRequest' },
        body: JSON.stringify(body),
    };
    if (signal) {
        init.signal = signal;
    }
    const response = await fetch(target, init);
    return (await response.json()) as T;
}

export function registerEmailEditor(): void {
    const install = (): void => {
        window.Alpine?.data('nebulaEmailEditor', () => ({
            core: null as EmailEditorCore | null,
            customEditor: null as CodeEditor | null,
            config: null as EmailEditorConfig | null,

            // Bound form fields (owned by the shell, not the preview core).
            subject: '',
            // The template_code (its admin name) — required to create a template.
            templateName: '',

            // Toolbar / preview state (mirrors the core, drives the template).
            storeId: 0,
            // The store the page currently reflects — used to revert the selector if a
            // header/footer store switch is cancelled at the unsaved-changes prompt.
            previousStoreId: 0,
            // Set before a navigation THIS component initiates (store reload, delete
            // redirect) so the beforeunload guard doesn't double-prompt over its own move.
            navigatingAway: false,
            forceThemeId: 0,
            // The preview toolbar shows the theme as a badge; "Change" reveals the force-theme select.
            themeChangeOpen: false,
            cssMode: 'theme' as CssMode,
            customCss: '',
            varsMode: 'sample' as VarsMode,
            recordId: '',
            activeTab: 'code' as 'code' | 'styles' | 'css' | 'visual',
            previewWidth: 'desktop' as 'desktop' | 'mobile',
            previewDark: false,
            dirty: false,
            saving: false,
            testEmail: '',
            sendingTest: false,
            testStatus: '',
            warnings: [] as string[],
            error: '' as string,

            // True when the source cannot be split into texts and layout.
            visualReadOnly: false,

            init(): void {
                const config = readConfig(this.$refs?.['emailConfig']);
                if (!config) {
                    return;
                }
                this.config = config;
                this.subject = config.template.subject;
                this.templateName = config.template.code;
                this.storeId = config.initial?.storeId ?? config.stores[0]?.id ?? 0;
                this.previousStoreId = this.storeId;
                this.forceThemeId = config.initial?.forceThemeId ?? 0;
                this.cssMode = config.initial?.cssMode ?? 'theme';
                this.customCss = config.initial?.customCss ?? '';
                this.varsMode = config.initial?.varsMode ?? 'sample';

                const sourceEl = this.$refs?.['source'] as HTMLTextAreaElement | undefined;
                const stylesEl = this.$refs?.['styles'] as HTMLTextAreaElement | undefined;
                const preview = this.$refs?.['preview'] as HTMLIFrameElement | undefined;
                if (!sourceEl || !stylesEl || !preview) {
                    return;
                }

                // The frame filter inverts everything; applying it a second time to media restores them.
                const syncDarkMedia = (): void => {
                    const doc = preview.contentDocument;
                    if (!doc?.head) {
                        return;
                    }
                    doc.getElementById('nebula-dark-media')?.remove();
                    if (!this.previewDark) {
                        return;
                    }
                    const style = doc.createElement('style');
                    style.id = 'nebula-dark-media';
                    style.textContent =
                        'img,picture,video,svg,[style*="background-image"]{filter:invert(1) hue-rotate(180deg)}';
                    doc.head.append(style);
                };
                preview.addEventListener('load', syncDarkMedia);
                this.$watch('previewDark', syncDarkMedia);

                const transport: PreviewTransport = async (request: PreviewRequest, signal) => {
                    const data = await jsonPost<PreviewResponse>(config.previewUrl, request, signal);
                    return data;
                };

                this.core = new EmailEditorCore({
                    source: makeCodeEditor(sourceEl, 'html'),
                    styles: makeCodeEditor(stylesEl, 'css'),
                    preview,
                    transport,
                    context: {
                        mode: config.mode,
                        templateId: config.template.templateId,
                        entityType: config.template.entityType,
                        type: config.template.type,
                        formKey: config.formKey,
                    },
                    initial: {
                        storeId: this.storeId,
                        forceThemeId: this.forceThemeId || null,
                        cssMode: this.cssMode,
                        customCss: this.customCss,
                        varsMode: this.varsMode,
                    },
                    onDirtyChange: (dirty) => {
                        this.dirty = dirty;
                    },
                    onWarnings: (warnings) => {
                        this.warnings = warnings;
                    },
                    onError: (message) => {
                        this.error = message;
                    },
                });

                /*
                 * The custom-CSS pane gets the SAME editor as Source and Styles.
                 *
                 * It was the odd one out: `source` and `styles` were handed to
                 * makeCodeEditor() and became CodeMirror, while this one stayed a raw
                 * <textarea> with an input listener. So of the three panes, the two holding
                 * content the editor generates got syntax highlighting and line numbers,
                 * and the one a merchant actually types CSS into by hand got none — no
                 * highlighting, no line numbers, no bracket matching, on the pane where a
                 * missing brace is hardest to spot.
                 *
                 * It is wired through the returned CodeEditor rather than the element,
                 * because once CodeMirror mounts, the textarea is display:none and its
                 * `input` event never fires again — keeping the old listener would have
                 * looked wired and silently done nothing.
                 *
                 * Still optional: the pane is rendered only when the page includes it, and
                 * makeCodeEditor falls back to the plain textarea if CodeMirror throws.
                 */
                const customEl = this.$refs?.['customCss'] as HTMLTextAreaElement | undefined;
                if (customEl) {
                    customEl.value = this.customCss;
                    this.customEditor = makeCodeEditor(customEl, 'css');
                    this.customEditor.setValue(this.customCss);
                    this.customEditor.onChange((value) => this.core?.setCustomCss(value));
                }

                // Warn before leaving with unsaved changes — covers closing the tab and
                // the sidebar mode-nav links (plain <a href>), which otherwise discard
                // edits silently. Skipped for navigations this component initiates itself.
                window.addEventListener('beforeunload', (event) => {
                    if (this.dirty && !this.navigatingAway) {
                        event.preventDefault();
                        event.returnValue = '';
                    }
                });

                this.dirty = config.template.defaultLoaded === true;

                void this.core.refresh();
            },

            /** Mark the document dirty from a field the core does not own (subject, name). */
            markDirty(): void {
                this.dirty = true;
            },

            // ── Toolbar → core ───────────────────────────────────────────────
            async onStoreChange(): Promise<void> {
                // A header/footer partial's CONTENT is store-scoped, so switching store
                // must load that store's content — a full reload with the ?store= param,
                // guarded so unsaved edits are not lost silently. (Template bodies are
                // store-independent; there only the preview context changes.)
                if (this.config?.mode === 'header' || this.config?.mode === 'footer') {
                    if (this.dirty) {
                        const discard = await window.Nebula?.confirm?.({
                            title: t('Discard your unsaved changes?'),
                            message: t("Loading this store's header and footer will replace what you have edited."),
                            confirmText: t('Discard'),
                            danger: true,
                        }) ?? false;
                        if (!discard) {
                            this.storeId = this.previousStoreId;
                            return;
                        }
                    }
                    const url = new URL(window.location.href);
                    url.searchParams.set('store', String(this.storeId));
                    this.navigatingAway = true;
                    window.location.href = url.toString();
                    return;
                }

                this.previousStoreId = Number(this.storeId);
                this.core?.setStore(Number(this.storeId));
            },
            onThemeChange(): void {
                this.core?.setForceTheme(this.forceThemeId ? Number(this.forceThemeId) : null);
            },
            onCssModeChange(): void {
                this.core?.setCssMode(this.cssMode);
            },
            onVarsModeChange(): void {
                this.core?.setVarsMode(this.varsMode);
            },
            onRecordChange(): void {
                this.core?.setRecord(this.recordId || null);
            },

            /** Show the texts of the source as it is now. An edit goes straight back into the source. */
            openVisual(): void {
                const host = this.$refs?.['visualHost'] as HTMLElement | undefined;
                const core = this.core;
                if (!host || !core || !this.config) {
                    return;
                }
                this.visualReadOnly = !renderEmailTextPanel(host, {
                    source: core.getSource(),
                    type: this.config.template.type,
                    onChange: (source) => core.setSourceHtml(source),
                });
            },

            /** Delete the current (saved) template, then return to the grid. */
            async deleteTemplate(): Promise<void> {
                const templateId = this.config?.template.templateId;
                if (!this.config?.deleteUrl || !templateId) {
                    return;
                }
                const ok = await window.Nebula?.confirm?.({
                    title: t('Delete this email template?'),
                    message: t('This cannot be undone.'),
                    danger: true,
                }) ?? false;
                if (!ok) {
                    return;
                }
                try {
                    const data = await jsonPost<SaveResponse>(this.config.deleteUrl, {
                        templateId,
                        form_key: this.config.formKey,
                    });
                    if (!data.success) {
                        throw new Error(data.message ?? t('Could not delete the email template.'));
                    }
                    window.nebulaToast?.('success', t('Email template deleted.'));
                    if (this.config.listUrl) {
                        this.navigatingAway = true;
                        window.location.href = this.config.listUrl;
                    }
                } catch (error) {
                    const message = error instanceof Error ? error.message : String(error);
                    window.nebulaToast?.('error', message);
                }
            },

            /** Reset the current header/footer partial to the theme/file default. */
            async resetToDefault(): Promise<void> {
                if (!this.config?.resetUrl) {
                    return;
                }
                try {
                    const data = await jsonPost<SaveResponse>(this.config.resetUrl, {
                        which: this.config.mode,
                        storeId: Number(this.storeId),
                        form_key: this.config.formKey,
                    });
                    if (!data.success) {
                        throw new Error(data.message ?? t('Could not reset to the default.'));
                    }
                    window.nebulaToast?.('success', t('Reset to the default.'));
                    window.location.reload();
                } catch (error) {
                    const message = error instanceof Error ? error.message : String(error);
                    window.nebulaToast?.('error', message);
                }
            },

            /** The theme the selected store view resolves to. */
            get resolvedTheme(): string {
                const store = this.config?.stores.find((s) => s.id === Number(this.storeId));
                return store?.themeLabel ?? '';
            },

            /** The theme the preview renders with: the forced one when set, else the store's. */
            get previewTheme(): string {
                const forced = Number(this.forceThemeId);
                const theme = forced ? this.config?.themes.find((th) => th.id === forced) : undefined;
                return theme?.label ?? this.resolvedTheme;
            },

            // ── Insert helpers (bridge Nebula's existing pickers) ────────────
            /** Insert at the caret of the source. */
            insertIntoSource(text: string): void {
                this.core?.insertIntoSource(text);
            },
            async insertVariable(): Promise<void> {
                const directive = await window.NebulaDirective?.openVariable?.();
                if (directive) {
                    this.insertIntoSource(directive);
                }
            },
            async insertImage(): Promise<void> {
                const media = (window as unknown as { NebulaMedia?: MediaApi }).NebulaMedia;
                const selection = await media?.open?.();
                if (selection?.src) {
                    this.insertIntoSource(`<img src="${escapeAttr(selection.src)}" alt="">`);
                }
            },

            // ── Send test email ──────────────────────────────────────────────
            async sendTest(): Promise<void> {
                const url = this.config?.sendTestUrl;
                const request = this.core?.buildRequest();
                if (!this.config || !url || !request || this.sendingTest) {
                    return;
                }
                if (!looksLikeEmail(this.testEmail)) {
                    this.testStatus = t('Enter a valid email address.');
                    return;
                }
                this.sendingTest = true;
                this.testStatus = t('Sending…');
                try {
                    const body = buildSendTestRequest(request, this.testEmail, this.subject);
                    const data = await jsonPost<SendTestResponse>(url, body);
                    this.testStatus = data.ok
                        ? (data.message ?? t('Test email sent.'))
                        : (data.error ?? t('Could not send the test email.'));
                } catch {
                    this.testStatus = t('Could not reach the server.');
                } finally {
                    this.sendingTest = false;
                }
            },

            // ── Save ─────────────────────────────────────────────────────────
            /** Reloads the new template with a default text, asking before typed work is lost. */
            async loadDefault(select: HTMLSelectElement): Promise<void> {
                if (!select.value) {
                    return;
                }
                // Not `dirty`: a typed name is carried over, so it alone loses nothing.
                const request = this.core?.buildRequest();
                const typed =
                    this.subject !== this.config?.template.subject ||
                    request?.text !== this.config?.template.text ||
                    request?.styles !== this.config?.template.styles ||
                    (request?.customCss ?? '') !== (this.config?.initial?.customCss ?? '');
                if (typed) {
                    const replace = await window.Nebula?.confirm?.({
                        title: t('Replace your text?'),
                        message: t('Loading a default text replaces the subject, content and styles you have typed.'),
                        confirmText: t('Replace'),
                        danger: true,
                    }) ?? false;
                    if (!replace) {
                        select.value = '';
                        return;
                    }
                }
                const url = new URL(window.location.href);
                url.searchParams.set('default', select.value);
                url.searchParams.set('name', this.templateName);
                this.navigatingAway = true;
                window.location.href = url.toString();
            },
            async save(): Promise<void> {
                if (!this.config || this.saving) {
                    return;
                }
                this.saving = true;
                this.error = '';
                try {
                    // The core's request is the single source of truth for the
                    // editable content (body, styles, css mode/override).
                    const req = this.core?.buildRequest();

                    // A custom-CSS override cannot be applied at send time, so on save it
                    // is folded into the template's OWN styles (which ARE sent) and the
                    // override is cleared — the CSS now lives in template_styles, reflected
                    // in the Styles editor so later saves keep it (never re-fold / duplicate).
                    let styles = req?.styles ?? '';
                    const cssMode = req?.cssMode ?? this.cssMode;
                    const customCss = req?.customCss ?? '';
                    if ((cssMode === 'custom' || cssMode === 'both') && customCss.trim() !== '') {
                        styles = `${styles.replace(/\s+$/, '')}\n${customCss}`.trim();
                        this.core?.setStyles(styles);
                        this.cssMode = 'theme';
                        this.customCss = '';
                        this.core?.setCssMode('theme');
                        this.core?.setCustomCss('');
                        // Through the editor, not the element: the textarea behind CodeMirror
                        // is display:none and writing to it would leave the visible pane
                        // still showing the CSS that was just folded away.
                        this.customEditor?.setValue('');
                    }

                    const payload = {
                        templateId: this.config.template.templateId,
                        mode: this.config.mode,
                        // Header/footer save at the SELECTED store's scope — without this
                        // the controller defaults to store 0 and a store edit would rewrite
                        // the global header/footer for every store.
                        storeId: Number(this.storeId),
                        code: this.templateName,
                        subject: this.subject,
                        text: req?.text ?? '',
                        styles,
                        // The server keeps an existing row's type and origin, and defaults a new row to HTML.
                        ...(!this.config.template.templateId
                            ? {
                                type: this.config.template.type,
                                origTemplateCode: this.config.template.origTemplateCode ?? undefined,
                                origTemplateVariables: this.config.template.origTemplateVariables ?? undefined,
                            }
                            : {}),
                        form_key: this.config.formKey,
                    };
                    const data = await jsonPost<SaveResponse>(this.config.saveUrl, payload);
                    if (!data.success) {
                        throw new Error(data.message ?? t('Could not save the email template.'));
                    }
                    if (
                        this.config.mode === 'template' &&
                        data.templateId &&
                        !this.config.template.templateId
                    ) {
                        // A create just returned the new id — switch to edit mode so
                        // later saves/deletes target the persisted row, and reflect it
                        // in the URL without a reload (so a refresh reopens it). The core
                        // also needs it, else its preview context stays templateId=null.
                        this.config.template.templateId = data.templateId;
                        this.core?.setTemplateId(data.templateId);
                        try {
                            const url = new URL(window.location.href);
                            url.searchParams.set('id', String(data.templateId));
                            window.history.replaceState({}, '', url.toString());
                        } catch {
                            /* URL sync is best-effort */
                        }
                    }
                    this.core?.markSaved();
                    // The core stays clean when only the shell dirtied the page, so it reports nothing.
                    this.dirty = false;
                    window.nebulaToast?.('success', t('Email template saved.'));
                } catch (error) {
                    const message = error instanceof Error ? error.message : String(error);
                    window.nebulaToast?.('error', message);
                } finally {
                    this.saving = false;
                }
            },

            destroy(): void {
                this.customEditor?.destroy();
                this.core?.destroy();
            },
        }));
    };

    if (window.Alpine) {
        install();
    }

    document.addEventListener('alpine:init', install);
}

registerEmailEditor();
