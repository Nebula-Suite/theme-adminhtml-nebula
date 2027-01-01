/**
 * nebulaMediaPicker — the one media browser, in both its hosts.
 *
 * Until 2026-08-12 there were two: this one (the picker modal and the free Media Gallery page)
 * and `nebulaMediaLibrary` (Nebula Pro's Media Manager page), 1,250 lines between them, two
 * independent implementations over the same eight endpoints. Pro's page was not a second tool,
 * it was this one with more of it. The behaviour that was only in Pro's — search, pagination,
 * multi-select, bulk delete, drag-and-drop multi upload, inline rename, folder rename and delete,
 * the detail panel — is library behaviour and lives here now. Focal points, edit history and the
 * editor are the genuinely Pro half and mount into this component's slots from Pro's own bundle.
 *
 * THREE SELECTION CONCEPTS, THREE FIELDS. They were previously conflated and the conflation is
 * how the insert flow breaks silently:
 *
 *   inspected      the file the detail panel is showing, and the insert target. One at a time.
 *   bulkSelected   the checkbox set the bulk actions operate on. Independent of `inspected`.
 *   inspectedIsVirtual
 *                  the inspected file came from `open({selection})` rehydrating a previous
 *                  insert, so it is NOT in the current folder listing. Without this flag the
 *                  "clear the selection when a reloaded folder no longer contains it" rule
 *                  throws away exactly the selection the WYSIWYG asked us to restore.
 *
 * The public method `currentAsset()` returns the inspected file. That METHOD is the cross-package
 * contract for the `preview_overlay` and `detail_panels` slots, deliberately not the property
 * behind it, so this component can keep renaming its own state.
 */

import { t } from '../../i18n';

interface MediaCapabilityConfig {
    [key: string]: unknown;
}

interface MediaPickerConfig {
    treeUrl: string;
    contentsUrl: string;
    uploadUrl: string;
    createDirectoryUrl: string;
    deleteDirectoryUrl: string;
    renameDirectoryUrl: string;
    deleteFileUrl: string;
    renameUrl: string;
    moveUrl: string;
    saveAltTextUrl: string;
    formKey: string;
    defaultPathId: string;
    /**
     * True on the Media page, where the browser is the page rather than a dialog over one: it
     * loads on init, never locks page scroll, and does not claim `window.NebulaMedia` — that
     * global belongs to the modal instance every admin page carries, and a second claimant would
     * hijack the editor's Insert Image button.
     */
    standalone?: boolean;
    /**
     * Contributed capabilities, keyed by code, merged in by
     * `Nebula\Media\Plugin\CapabilityConfig`. Absent keys mean absent features; there is
     * no `proInstalled` flag anywhere and nothing here checks for one.
     */
    capabilities?: Record<string, MediaCapabilityConfig>;
}

interface MediaDirectory {
    /** Whether files may be written here. Ancestors of the allowed folders are shown, not writable. */
    writable?: boolean;
    id: string;
    name: string;
    relativePath: string;
    children?: MediaDirectory[];
}

interface MediaTreeNode extends MediaDirectory {
    depth: number;
    hasChildren: boolean;
}

interface MediaFile {
    id: string;
    name: string;
    shortName: string;
    relativePath: string;
    url: string;
    thumbUrl: string | null;
    width: number;
    height: number;
    size: number;
    mimeType: string;
    /**
     * Alt text stored against the asset: core's `media_gallery_asset.title` where core holds one,
     * otherwise Nebula's local column. Null means nobody has described this image yet, which is
     * different from an empty string somebody deliberately saved.
     */
    altText?: string | null;
    description?: string | null;
}

interface MediaBreadcrumb {
    id: string;
    name: string;
    relativePath: string;
}

interface MediaPagination {
    page: number;
    limit: number;
    total: number;
    search: string;
    sort?: string;
    direction?: string;
}

/**
 * What the index knows, and when it last knew it.
 *
 * The listing is served from `nebula_media_asset` rather than by walking the filesystem, which
 * makes a folder of any size cheap and introduces one new way to be wrong: the index can be
 * behind. A per-browse freshness check catches the common case (a directory whose mtime moved),
 * but a library that has never been indexed at all renders as an empty folder, and an empty folder
 * is exactly what a working library with nothing in it looks like. So the state is shown rather
 * than assumed.
 */
interface MediaFreshness {
    indexed: boolean;
    assets: number;
    indexedAt: number;
    rescanned: boolean;
}

interface MediaContentsResponse {
    currentPath: MediaDirectory;
    breadcrumbs: MediaBreadcrumb[];
    directories: MediaDirectory[];
    files: MediaFile[];
    pagination?: MediaPagination;
    freshness?: MediaFreshness;
}

interface MediaPickerResponse<T> {
    success: boolean;
    message?: string;
    data?: T;
}

interface MediaSelection {
    src: string;
    alt: string;
    width: number | null;
    height: number | null;
    alignment: 'left' | 'center' | 'right';
}

type MediaKind = 'image' | 'file';

interface MediaOpenOptions {
    resetSelection?: boolean;
    /** `file` lists and uploads downloadable documents (PDF) instead of pictures. */
    kind?: MediaKind;
    selection?: MediaSelection | null;
}

interface MediaOpenHandle {
    open(options?: MediaOpenOptions): Promise<MediaSelection | null>;
}

declare global {
    interface Window {
        NebulaMedia?: MediaOpenHandle;
    }
}

/** How many tiles a page holds. Sent to the server, which slices and reports the true total. */
const PER_PAGE = 12;

function buildDisplayAlt(file: MediaFile): string {
    // A stored value beats a guess. Deriving alt text from the file name is a fallback for images
    // nobody has described, not a default to be preferred over what a merchant actually wrote —
    // and before the write path existed, the guess was all there was.
    const stored = (file.altText ?? '').trim();

    if (stored !== '') {
        return stored;
    }

    return file.name.replace(/\.[^.]+$/, '').replace(/[-_]+/g, ' ').trim();
}

function fileExtension(name: string): string {
    const match = name.match(/\.[^.]+$/);
    return match ? match[0] : '';
}

function fileBaseName(name: string): string {
    return name.replace(/\.[^.]+$/, '');
}

function formatBytes(bytes: number): string {
    if (!bytes || bytes < 1024) {
        return `${bytes || 0} B`;
    }
    const units = ['KB', 'MB', 'GB'];
    let value = bytes / 1024;
    let unit = 0;
    while (value >= 1024 && unit < units.length - 1) {
        value /= 1024;
        unit += 1;
    }
    return `${value.toFixed(value >= 10 ? 0 : 1)} ${units[unit]}`;
}

/**
 * The typed envelope, kept from this component rather than adopting the library's
 * `json.data || json`.
 *
 * Every free endpoint answers `{success, data}` through `AbstractJson`; the loose form existed
 * only because Pro's four endpoints answered flat, and those now answer in this shape too. A
 * throw here carries the server's own message, which is what puts a real reason in front of the
 * user instead of a generic failure string.
 */
async function parseResponse<T>(response: Response): Promise<T> {
    const payload = await response.json() as MediaPickerResponse<T>;

    if (!response.ok || !payload.success || !payload.data) {
        throw new Error(payload.message ?? 'Media request failed.');
    }

    return payload.data;
}

const JSON_HEADERS = { 'X-Requested-With': 'XMLHttpRequest' };

export function registerMediaPicker(): void {
    const install = (): void => {
        window.Alpine?.data('nebulaMediaPicker', (config: MediaPickerConfig) => ({
            isOpen: false,
            loading: false,
            treeLoading: false,
            uploading: false,
            kind: 'image' as MediaKind,
            busy: false,
            errorMessage: '',

            tree: [] as MediaDirectory[],
            expanded: {} as Record<string, boolean>,
            treeOpen: true,

            currentPath: { id: '__root__', name: 'Media', relativePath: '/' } as MediaDirectory,
            breadcrumbs: [] as MediaBreadcrumb[],
            directories: [] as MediaDirectory[],
            files: [] as MediaFile[],

            query: '',
            page: 1,
            total: 0,

            /** What the index knows. Null until the first listing answers. */
            freshness: null as MediaFreshness | null,

            /**
             * Sequence number for in-flight listing requests. Only the newest may apply.
             *
             * The search box is debounced, so two loads are easily in flight at once, and the
             * responses are not guaranteed to come back in the order they were sent: a slower
             * earlier request landing second overwrites the newer results with stale ones. The
             * user-visible symptom is typing a query, seeing the right result, and watching it
             * revert to the previous one a moment later. Caught by Playwright rather than by
             * anyone looking, which is how races usually go.
             */
            loadToken: 0,

            /** The detail panel's file, and the insert target. See the header. */
            inspected: null as MediaFile | null,
            /** True when `inspected` was rehydrated and is not in the current folder listing. */
            inspectedIsVirtual: false,
            /** The bulk-action set, independent of `inspected`. */
            bulkSelected: {} as Record<string, boolean>,

            /**
             * The file ids currently being dragged, and the folder under the cursor.
             *
             * `dragPayload` is captured on dragstart rather than read from `bulkSelected` on drop,
             * because dragging an UNSELECTED tile must move that tile and not the selection the
             * merchant forgot was still active. Dragging a selected tile moves the whole selection,
             * which is what the checkboxes are for.
             *
             * `dropTargetId` drives the highlight only. The drop handler reads the node it was
             * given, so a stale highlight cannot send files somewhere unintended.
             */
            dragPayload: [] as string[],
            dropTargetId: '' as string,

            selectedAlt: '',
            selectedWidth: '',
            selectedHeight: '',
            selectedAlignment: 'left' as 'left' | 'center' | 'right',

            createDirectoryName: '',
            showNewFolder: false,
            editingFolderId: '',
            editFolderName: '',
            renameValue: '',

            dragging: false,
            deleteDialogOpen: false,
            /** Gets focus back when the delete dialog closes. */
            deleteOpener: null as HTMLElement | null,
            deleteCandidate: null as MediaFile | null,
            deleteCandidateCount: 0,
            /** The files the open dialog names. The selection can change behind it. */
            deleteCandidateIds: [] as string[],

            resolver: null as ((selection: MediaSelection | null) => void) | null,
            scrollLockCount: 0,

            // ─── lifecycle ────────────────────────────────────────────────

            init(): void {
                if (config.standalone) {
                    // The page *is* the browser: show it and load it now, and leave the
                    // `window.NebulaMedia` global to the modal.
                    this.isOpen = true;
                    void Promise.all([this.reloadTree(), this.load(config.defaultPathId, 1)]);
                    return;
                }

                window.NebulaMedia = {
                    open: async (options?: MediaOpenOptions): Promise<MediaSelection | null> => this.open(options),
                };
            },

            /**
             * Open the picker and resolve with what the user chose, or null if they cancelled.
             *
             * NOT `async`, deliberately. It used to await the tree and the folder listing and only
             * then create the promise that stores `resolver`, which left a window where the dialog
             * was on screen and interactive but nothing had anywhere to resolve to: pressing
             * Insert in that window returned early and did nothing at all, silently, and the only
             * cure was to press it again. The dialog becomes visible on the first line, so the
             * resolver has to exist by the first line too. Loading then happens behind the already
             * open dialog, which is what the loading state is for.
             */
            open(options?: MediaOpenOptions): Promise<MediaSelection | null> {
                const kind = options?.kind ?? 'image';
                if (kind !== this.kind) {
                    this.kind = kind;
                    this.files = [];
                    this.page = 1;
                }
                this.isOpen = true;
                this.errorMessage = '';
                this.lockPageScroll();
                const initialPathId = this.currentPath.id === '__root__' ? config.defaultPathId : this.currentPath.id;

                if (options?.resetSelection ?? true) {
                    this.clearInspected();
                }

                const chosen = new Promise<MediaSelection | null>((resolve) => {
                    this.resolver = resolve;
                });

                void Promise.all([
                    this.tree.length === 0 ? this.reloadTree() : Promise.resolve(),
                    this.load(initialPathId, 1),
                ]).then(() => {
                    // After the listing, so `applyContents()` cannot clear it on the way past.
                    if (options?.selection) {
                        this.inspectVirtual(options.selection);
                    }
                });

                return chosen;
            },

            close(): void {
                if (config.standalone) {
                    // Nothing to close — there is no dialog, and hiding the browser would leave
                    // an empty page.
                    this.closeDeleteDialog();
                    return;
                }

                this.isOpen = false;
                this.closeDeleteDialog();
                this.unlockPageScroll();
                const resolver = this.resolver;
                this.resolver = null;
                if (resolver) {
                    resolver(null);
                }
            },

            // ─── the cross-package contract ───────────────────────────────

            /**
             * The file the detail panel is showing, for contributed slot content.
             *
             * Published as a method so the state behind it stays this component's business. Slot
             * islands mounted into `preview_overlay` and `detail_panels` read it through Alpine's
             * normal scope chain.
             */
            currentAsset(): MediaFile | null {
                return this.inspected;
            },

            /** A contributed capability's config, or undefined when nothing registered it. */
            capability(code: string): MediaCapabilityConfig | undefined {
                return config.capabilities?.[code];
            },

            /**
             * Has the library never been indexed?
             *
             * Distinguished from "this folder is empty", which looks identical in the grid and is
             * the reason this exists at all. Only true when the index holds nothing whatsoever;
             * a folder that is genuinely empty on an indexed library says nothing here.
             */
            get needsIndexing(): boolean {
                return this.freshness !== null && !this.freshness.indexed;
            },

            /** "Indexed 3 minutes ago", for the folder footer. */
            get indexedAgo(): string {
                if (!this.freshness || this.freshness.indexedAt === 0) {
                    return '';
                }

                const seconds = Math.max(0, Math.floor(Date.now() / 1000) - this.freshness.indexedAt);

                if (seconds < 90) {
                    return t('just now');
                }
                if (seconds < 3600) {
                    return t('%1 minutes ago', Math.round(seconds / 60));
                }
                if (seconds < 86400) {
                    return t('%1 hours ago', Math.round(seconds / 3600));
                }

                return t('%1 days ago', Math.round(seconds / 86400));
            },

            /**
             * Is this instance the picker, rather than the standalone page?
             *
             * The template needs it because the insertion fields (alt text, alignment, width,
             * height) describe one USAGE of an image and are returned to whatever opened the
             * picker. On the standalone page nothing opened it, there is no Insert action, and
             * nothing reads them, so rendering them there is four controls that do nothing.
             *
             * Exposed as a member because `config` lives in the factory closure and a template
             * cannot reach it.
             */
            get isPicker(): boolean {
                return !config.standalone;
            },

            // ─── folder tree ──────────────────────────────────────────────

            /**
             * EVERY folder, regardless of expansion, indented for a <select>.
             *
             * The drag interaction cannot be the only way to move a file: it is unusable from a
             * keyboard and awkward when the destination is collapsed or scrolled out of the tree.
             * This backs the picker in the selection bar, which is the accessible path to the same
             * endpoint rather than a second feature.
             */
            get allFolders(): Array<{ id: string; label: string }> {
                const out: Array<{ id: string; label: string }> = [];
                const walk = (nodes: MediaDirectory[], depth: number): void => {
                    nodes.forEach((node) => {
                        // Non-writable folders are still WALKED, because an allowed folder can sit
                        // under one, but they are not offered. Skipping the subtree would hide
                        // catalog/category behind catalog.
                        if (node.writable !== false) {
                            out.push({ id: node.id, label: '\u00a0'.repeat(depth * 2) + node.name });
                        }
                        const children = Array.isArray(node.children) ? node.children : [];
                        if (children.length > 0) {
                            walk(children, depth + 1);
                        }
                    });
                };
                walk(this.tree, 0);
                return out;
            },

            /** The destination chosen in the selection bar's folder picker. */
            moveTargetId: '',

            /** Alt text as STORED against the asset, as opposed to the insert-time `selectedAlt`. */
            storedAlt: '',

            async moveSelection(): Promise<void> {
                const files = Object.keys(this.bulkSelected).filter((id) => this.bulkSelected[id]);

                if (!files.length || !this.moveTargetId) {
                    return;
                }

                const target = this.moveTargetId;
                const position = this.files.findIndex((file) => files.includes(file.id));
                this.moveTargetId = '';
                await this.moveFiles(files, target);

                // A refused move leaves the files and the reason. A done one hides the selection bar.
                if (this.errorMessage) {
                    this.focusFile(files[0] ?? '', true);
                } else {
                    this.focusFile(this.files[Math.min(Math.max(position, 0), this.files.length - 1)]?.id ?? '');
                }
            },

            /** The tree flattened to the nodes an expanded/collapsed state actually shows. */
            get visibleNodes(): MediaTreeNode[] {
                const out: MediaTreeNode[] = [];
                const walk = (nodes: MediaDirectory[], depth: number): void => {
                    nodes.forEach((node) => {
                        const children = Array.isArray(node.children) ? node.children : [];
                        out.push({ ...node, depth, hasChildren: children.length > 0 });
                        if (children.length > 0 && this.expanded[node.id]) {
                            walk(children, depth + 1);
                        }
                    });
                };
                walk(this.tree, 0);
                return out;
            },

            async reloadTree(): Promise<void> {
                this.treeLoading = true;
                try {
                    const response = await fetch(config.treeUrl, {
                        credentials: 'same-origin',
                        headers: JSON_HEADERS,
                    });
                    const data = await parseResponse<{ tree: MediaDirectory[] }>(response);
                    this.tree = data.tree;
                    this.expandRoots();
                } catch (error) {
                    // The tree is a convenience; a failure here should not blank the page, and
                    // the grid reports its own errors.
                    this.errorMessage = error instanceof Error ? error.message : t('Unable to load folders.');
                } finally {
                    this.treeLoading = false;
                }
            },

            expandRoots(): void {
                this.tree.forEach((node) => {
                    this.expanded[node.id] = true;
                });
            },

            toggleExpand(id: string): void {
                this.expanded[id] = !this.expanded[id];
            },

            async openPath(pathId: string): Promise<void> {
                this.query = '';
                this.bulkSelected = {};
                await this.load(pathId, 1);
            },

            // ─── contents, search, pagination ─────────────────────────────

            get totalPages(): number {
                return Math.max(1, Math.ceil(this.total / PER_PAGE));
            },

            get rangeLabel(): string {
                if (this.total === 0) {
                    return '0';
                }
                const start = (this.page - 1) * PER_PAGE + 1;
                const end = Math.min(start + PER_PAGE - 1, this.total);
                return `${start}–${end} of ${this.total}`;
            },

            /** Re-fetch the current folder from page 1. Bound to the search box. */
            searchChanged(): void {
                void this.load(this.currentPath.id, 1);
            },

            prevPage(): void {
                if (this.page > 1) {
                    void this.load(this.currentPath.id, this.page - 1);
                }
            },

            nextPage(): void {
                if (this.page < this.totalPages) {
                    void this.load(this.currentPath.id, this.page + 1);
                }
            },

            /**
             * Load one page of one folder.
             *
             * Replaces the old `reloadContents(pathId)`, which always meant "the whole folder,
             * from the top". Every caller has to say which page it wants, because the ones that
             * silently reset to 1 (rename, delete, upload) are the ones that used to throw the
             * user back to the start of the library.
             */
            async load(pathId?: string, page?: number): Promise<void> {
                const target = pathId ?? this.currentPath.id;
                const wanted = Math.max(1, page ?? this.page);
                const token = ++this.loadToken;

                this.loading = true;
                this.errorMessage = '';

                try {
                    const url = new URL(config.contentsUrl, window.location.origin);
                    if (target) {
                        url.searchParams.set('path', target);
                    }
                    url.searchParams.set('page', String(wanted));
                    url.searchParams.set('limit', String(PER_PAGE));
                    url.searchParams.set('kind', this.kind);

                    const search = this.query.trim();
                    if (search !== '') {
                        url.searchParams.set('search', search);
                    }

                    const response = await fetch(url.toString(), {
                        credentials: 'same-origin',
                        headers: JSON_HEADERS,
                    });
                    const data = await parseResponse<MediaContentsResponse>(response);

                    // A newer load started while this one was in flight, so this answer is stale.
                    // Drop it rather than let it overwrite the newer one.
                    if (token !== this.loadToken) {
                        return;
                    }

                    this.applyContents(data);
                } catch (error) {
                    if (token !== this.loadToken) {
                        return;
                    }

                    this.errorMessage = error instanceof Error ? error.message : t('Unable to load media contents.');
                } finally {
                    // Only the newest request owns the loading flag; a superseded one clearing it
                    // would say "done" while the real request is still running.
                    if (token === this.loadToken) {
                        this.loading = false;
                    }
                }
            },

            applyContents(data: MediaContentsResponse): void {
                this.currentPath = data.currentPath;
                this.breadcrumbs = data.breadcrumbs;
                this.directories = data.directories;
                this.files = data.files;
                this.total = data.pagination?.total ?? data.files.length;
                // The server clamps a page past the end and tells us which page it actually
                // served, so there is no second request and no chance of the two disagreeing.
                this.page = data.pagination?.page ?? 1;
                this.freshness = data.freshness ?? null;

                // A virtual selection is not in this listing by definition, so it survives.
                if (this.inspectedIsVirtual) {
                    return;
                }

                if (!this.inspected || !this.files.some((file) => file.id === this.inspected?.id)) {
                    this.clearInspected();
                }
            },

            // ─── inspection and insert ────────────────────────────────────

            inspect(file: MediaFile): void {
                this.inspected = file;
                this.inspectedIsVirtual = false;
                this.renameValue = fileBaseName(file.name);
                // The STORED value, verbatim and possibly empty. Distinct from `selectedAlt`,
                // which is what will be written into the editor and falls back to the file name.
                // Seeding this from the guess would save a machine-generated string the merchant
                // never chose, over every image they opened.
                this.storedAlt = (file.altText ?? '').trim();
                this.selectedAlt = buildDisplayAlt(file);
                this.selectedWidth = String(file.width || '');
                this.selectedHeight = String(file.height || '');
                this.selectedAlignment = 'left';
                this.focusCoveringDetail();
            },

            /**
             * Restore a previous insert so the dialog opens showing what the editor already has.
             *
             * The file is described by the caller, not fetched, so it may not be in this folder
             * or even in the library. `inspectedIsVirtual` keeps `applyContents()` from
             * discarding it.
             */
            inspectVirtual(selection: MediaSelection): void {
                const name = selection.src.split('/').pop() ?? selection.src;

                this.inspected = {
                    id: selection.src,
                    name,
                    shortName: name,
                    relativePath: selection.src,
                    url: selection.src,
                    thumbUrl: selection.src,
                    width: selection.width ?? 0,
                    height: selection.height ?? 0,
                    size: 0,
                    mimeType: 'image',
                };
                this.inspectedIsVirtual = true;
                this.renameValue = fileBaseName(name);
                this.selectedAlt = selection.alt;
                this.selectedWidth = selection.width === null ? '' : String(selection.width);
                this.selectedHeight = selection.height === null ? '' : String(selection.height);
                this.selectedAlignment = selection.alignment;
            },

            /** Closes the details and returns focus to the file they were about. */
            closePreview(): void {
                if (this.inspected) {
                    this.focusFile(this.inspected.id);
                }

                this.clearInspected();
            },

            clearInspected(): void {
                this.inspected = null;
                this.inspectedIsVirtual = false;
                this.renameValue = '';
                this.selectedAlt = '';
                this.selectedWidth = '';
                this.selectedHeight = '';
                this.selectedAlignment = 'left';
            },

            insertSelected(): void {
                if (!this.inspected || !this.resolver) {
                    return;
                }

                const resolver = this.resolver;
                this.resolver = null;
                this.isOpen = false;
                this.closeDeleteDialog();
                this.unlockPageScroll();
                resolver({
                    src: this.inspected.url,
                    alt: this.selectedAlt.trim(),
                    width: this.selectedWidth === '' ? null : Number(this.selectedWidth),
                    height: this.selectedHeight === '' ? null : Number(this.selectedHeight),
                    alignment: this.selectedAlignment,
                });
            },

            // ─── bulk selection ───────────────────────────────────────────

            isBulkSelected(file: MediaFile): boolean {
                return this.bulkSelected[file.id] === true;
            },

            toggleBulkSelect(file: MediaFile): void {
                if (this.bulkSelected[file.id]) {
                    delete this.bulkSelected[file.id];
                } else {
                    this.bulkSelected[file.id] = true;
                }
            },

            get bulkSelectedCount(): number {
                return Object.values(this.bulkSelected).filter(Boolean).length;
            },

            clearBulkSelection(): void {
                this.bulkSelected = {};
            },

            // ─── upload ───────────────────────────────────────────────────

            async handleUpload(event: Event): Promise<void> {
                const input = event.target as HTMLInputElement;
                const files = input.files ? Array.from(input.files) : [];
                input.value = '';
                await this.uploadFiles(files);
            },

            async dropUpload(event: DragEvent): Promise<void> {
                this.dragging = false;
                const list = event.dataTransfer?.files;
                await this.uploadFiles(list ? Array.from(list).filter((file) => (this.kind === 'file' ? file.type === 'application/pdf' : file.type.startsWith('image/'))) : []);
            },

            /**
             * Upload one or many.
             *
             * A single file is auto-inspected on success, because that is the insert flow: pick
             * one, it becomes the selection, press Insert. A batch is not, because auto-selecting
             * an arbitrary member of a drag-and-drop of thirty is a guess, and it would silently
             * change what the Insert button does.
             */
            async uploadFiles(files: File[]): Promise<void> {
                if (files.length === 0) {
                    return;
                }

                if (this.currentPath.id === '__root__') {
                    this.errorMessage = t('Select an allowed folder such as /wysiwyg before uploading.');
                    return;
                }

                this.uploading = true;
                this.errorMessage = '';

                try {
                    let last: MediaFile | null = null;

                    for (const file of files) {
                        const body = new FormData();
                        body.append('image', file);
                        body.append('form_key', config.formKey);
                        body.append('path', this.currentPath.id);
                        body.append('kind', this.kind);

                        const response = await fetch(config.uploadUrl, {
                            method: 'POST',
                            body,
                            credentials: 'same-origin',
                            headers: JSON_HEADERS,
                        });
                        const data = await parseResponse<{ file: MediaFile; contents: MediaContentsResponse }>(response);
                        last = data.file;
                    }

                    await this.load(this.currentPath.id, this.page);

                    if (files.length === 1 && last) {
                        this.inspect(last);
                    }
                } catch (error) {
                    this.errorMessage = error instanceof Error ? error.message : (this.kind === 'file' ? t('Unable to upload the file.') : t('Unable to upload the image.'));
                } finally {
                    this.uploading = false;
                }
            },

            // ─── folders ──────────────────────────────────────────────────

            async createDirectory(): Promise<void> {
                const name = this.createDirectoryName.trim();
                if (name === '') {
                    return;
                }

                if (this.currentPath.id === '__root__') {
                    this.errorMessage = t('Select an allowed folder such as /wysiwyg before creating a subfolder.');
                    return;
                }

                this.busy = true;
                this.errorMessage = '';

                try {
                    const body = new FormData();
                    body.append('form_key', config.formKey);
                    body.append('path', this.currentPath.id);
                    body.append('name', name);

                    const response = await fetch(config.createDirectoryUrl, {
                        method: 'POST',
                        body,
                        credentials: 'same-origin',
                        headers: JSON_HEADERS,
                    });
                    const data = await parseResponse<{
                        contents: MediaContentsResponse;
                        tree: MediaDirectory[];
                    }>(response);

                    this.tree = data.tree;
                    this.expandRoots();
                    this.expanded[this.currentPath.id] = true;
                    this.applyContents(data.contents);
                    this.createDirectoryName = '';
                    this.showNewFolder = false;
                } catch (error) {
                    this.errorMessage = error instanceof Error ? error.message : t('Unable to create the folder.');
                } finally {
                    this.busy = false;
                }
            },

            startRenameFolder(node: MediaTreeNode): void {
                this.editingFolderId = node.id;
                this.editFolderName = node.name;
            },

            cancelRenameFolder(): void {
                this.editingFolderId = '';
                this.editFolderName = '';
            },

            async renameFolder(node: MediaTreeNode): Promise<void> {
                const name = this.editFolderName.trim();
                if (name === '' || name === node.name) {
                    this.cancelRenameFolder();
                    return;
                }

                this.busy = true;
                this.errorMessage = '';

                try {
                    const body = new FormData();
                    body.append('form_key', config.formKey);
                    body.append('path', node.id);
                    body.append('name', name);
                    this.appendView(body);

                    const response = await fetch(config.renameDirectoryUrl, {
                        method: 'POST',
                        body,
                        credentials: 'same-origin',
                        headers: JSON_HEADERS,
                    });
                    const data = await parseResponse<{
                        tree: MediaDirectory[];
                        directory: MediaDirectory;
                        contents: MediaContentsResponse;
                    }>(response);

                    this.tree = data.tree;
                    this.expandRoots();

                    if (this.currentPath.id === node.id) {
                        // Renamed the folder we are looking at, so follow it to its new id.
                        this.applyContents(data.contents);
                    } else {
                        await this.load(this.currentPath.id, this.page);
                    }

                    this.cancelRenameFolder();
                } catch (error) {
                    this.errorMessage = error instanceof Error ? error.message : t('Unable to rename the folder.');
                } finally {
                    this.busy = false;
                }
            },

            async deleteFolder(node: MediaTreeNode): Promise<void> {
                const confirmed = await this.confirmDanger(
                    t('Delete this folder and everything in it? This cannot be undone.')
                );
                if (!confirmed) {
                    return;
                }

                this.busy = true;
                this.errorMessage = '';

                try {
                    const body = new FormData();
                    body.append('form_key', config.formKey);
                    body.append('path', node.id);
                    this.appendView(body);

                    const response = await fetch(config.deleteDirectoryUrl, {
                        method: 'POST',
                        body,
                        credentials: 'same-origin',
                        headers: JSON_HEADERS,
                    });
                    const data = await parseResponse<{
                        tree: MediaDirectory[];
                        contents: MediaContentsResponse;
                    }>(response);

                    this.tree = data.tree;
                    this.expandRoots();

                    if (this.currentPath.id === node.id) {
                        // We were inside the folder that just went, so fall back to its parent,
                        // which is what the response already describes.
                        this.applyContents(data.contents);
                    } else {
                        await this.load(this.currentPath.id, this.page);
                    }
                } catch (error) {
                    this.errorMessage = error instanceof Error ? error.message : t('Unable to delete the folder.');
                } finally {
                    this.busy = false;
                }
            },

            // ─── alt text, stored against the asset ───────────────────────

            /**
             * Save alt text against the file itself, so every later use of it starts from a real
             * description rather than a filename with the hyphens taken out.
             *
             * Explicit rather than on every keystroke: this writes through Magento's media gallery
             * and fires its plugins, which is not something to do sixty times while somebody types.
             */
            async saveAltText(): Promise<void> {
                if (!this.inspected) {
                    return;
                }

                this.busy = true;
                this.errorMessage = '';

                try {
                    const body = new FormData();
                    body.append('form_key', config.formKey);
                    body.append('file', this.inspected.id);
                    body.append('alt', this.storedAlt);

                    const response = await fetch(config.saveAltTextUrl, {
                        method: 'POST',
                        body,
                        credentials: 'same-origin',
                        headers: JSON_HEADERS,
                    });
                    const data = await parseResponse<{ file: MediaFile }>(response);

                    // Re-seed from the SERVER's answer, not from what was typed. Core's title wins
                    // on read, so a value that fell back to the local column while core held a
                    // different one would otherwise leave the field disagreeing with the store.
                    this.inspected = data.file;
                    this.storedAlt = (data.file.altText ?? '').trim();

                    // The listing carries alt text too, so the row behind the panel is now stale.
                    const index = this.files.findIndex((f) => f.id === data.file.id);
                    if (index !== -1) {
                        this.files.splice(index, 1, data.file);
                    }

                    window.nebulaToast?.('success', t('Alternative text saved.'));
                } catch (error) {
                    this.errorMessage = error instanceof Error ? error.message : t('Unable to save the alternative text.');
                } finally {
                    this.busy = false;
                }
            },

            // ─── move files between folders ───────────────────────────────

            /**
             * What this drag carries: the selection if the dragged tile is part of it, otherwise
             * just the dragged tile.
             *
             * Dragging an unselected tile must NOT move a selection the merchant left active three
             * folders ago. Dragging a selected one moves all of them, which is the only reason the
             * checkboxes exist.
             */
            startFileDrag(file: MediaFile, event: DragEvent): void {
                this.dragPayload = this.isBulkSelected(file)
                    ? Object.keys(this.bulkSelected).filter((id) => this.bulkSelected[id])
                    : [file.id];

                if (event.dataTransfer) {
                    event.dataTransfer.effectAllowed = 'move';
                    // Firefox will not start a drag without data set on the transfer.
                    event.dataTransfer.setData('text/plain', this.dragPayload.join(','));
                }
            },

            endFileDrag(): void {
                this.dragPayload = [];
                this.dropTargetId = '';
            },

            /**
             * Whether this folder is a legitimate destination for the drag in flight.
             *
             * The current folder is not: dropping a file where it already lives is a no-op the
             * model would reject, and highlighting it invites the merchant to try.
             */
            canDropInto(pathId: string, writable?: boolean): boolean {
                return this.dragPayload.length > 0
                    && pathId !== this.currentPath.id
                    && writable !== false;
            },

            async dropIntoFolder(pathId: string): Promise<void> {
                const files = this.dragPayload;
                this.endFileDrag();

                if (!files.length || pathId === this.currentPath.id) {
                    return;
                }

                await this.moveFiles(files, pathId);
            },

            /**
             * Move files, and say why when the server refuses.
             *
             * The refusal is the interesting path, not the error path. Move fails closed on
             * anything the usage sources cannot vouch for, so "cannot move: still used in
             * cms_page #12" is a normal, expected answer that the merchant has to be able to read
             * and act on — it is surfaced verbatim rather than replaced with a generic message.
             */
            async moveFiles(fileIds: string[], targetPathId: string): Promise<void> {
                this.busy = true;
                this.errorMessage = '';

                try {
                    const body = new FormData();
                    body.append('form_key', config.formKey);
                    body.append('target', targetPathId);
                    body.append('path', this.currentPath.id);
                    fileIds.forEach((id) => body.append('files[]', id));
                    this.appendView(body);

                    const response = await fetch(config.moveUrl, {
                        method: 'POST',
                        body,
                        credentials: 'same-origin',
                        headers: JSON_HEADERS,
                    });
                    const data = await parseResponse<{
                        moved: number;
                        tree: MediaDirectory[];
                        contents: MediaContentsResponse;
                    }>(response);

                    this.tree = data.tree;
                    this.expandRoots();
                    this.applyContents(data.contents);

                    // The files are not here any more, so a selection pointing at them is stale.
                    this.bulkSelected = {};
                    if (this.inspected && fileIds.includes(this.inspected.id)) {
                        this.inspected = null;
                    }

                    window.nebulaToast?.(
                        'success',
                        data.moved === 1
                            ? t('Image moved.')
                            : t('%1 images moved.').replace('%1', String(data.moved))
                    );
                } catch (error) {
                    this.errorMessage = error instanceof Error ? error.message : t('Unable to move the images.');
                } finally {
                    this.busy = false;
                }
            },

            // ─── rename a file ────────────────────────────────────────────

            async renameFile(): Promise<void> {
                const file = this.inspected;
                const value = this.renameValue.trim();

                if (!file || value === '' || value === fileBaseName(file.name)) {
                    return;
                }

                this.busy = true;
                this.errorMessage = '';

                try {
                    const body = new FormData();
                    body.append('form_key', config.formKey);
                    body.append('file', file.id);
                    body.append('name', value);
                    body.append('path', this.currentPath.id);
                    this.appendView(body);

                    const response = await fetch(config.renameUrl, {
                        method: 'POST',
                        body,
                        credentials: 'same-origin',
                        headers: JSON_HEADERS,
                    });
                    const data = await parseResponse<{
                        file: MediaFile;
                        contents: MediaContentsResponse;
                    }>(response);

                    this.applyContents(data.contents);
                    // Deliberately re-inspect: the file the user was working on is still the file
                    // they are working on, it just has a different name and therefore a different
                    // id, so `applyContents()` would otherwise have cleared the panel out from
                    // under them.
                    this.inspect(data.file);
                    window.nebulaToast?.('success', t('Image renamed.'));
                } catch (error) {
                    this.errorMessage = error instanceof Error ? error.message : t('Rename failed.');
                } finally {
                    this.busy = false;
                }
            },

            // ─── delete ───────────────────────────────────────────────────

            /**
             * The nested `<dialog>` in delete-dialog.phtml, not `window.Nebula.confirm`.
             *
             * `Nebula.confirm` mounts a root-level `<dialog>` and calls `showModal()` on it.
             * Stacking that inside the picker's own open modal breaks Escape: the top-level
             * dialog takes the key, so one press closes the confirm and the next closes the
             * picker rather than returning to the browser. Folder deletes still route through
             * `Nebula.confirm`, because a folder delete is only reachable from the standalone
             * page where there is no outer dialog.
             */
            openDeleteDialog(file: MediaFile, opener?: HTMLElement): void {
                this.deleteCandidate = file;
                this.deleteCandidateIds = [file.id];
                this.deleteCandidateCount = 1;
                this.showDeleteDialog(opener);
            },

            openBulkDeleteDialog(opener?: HTMLElement): void {
                if (this.bulkSelectedCount === 0) {
                    return;
                }

                this.deleteCandidate = null;
                this.deleteCandidateIds = Object.keys(this.bulkSelected).filter((id) => this.bulkSelected[id]);
                this.deleteCandidateCount = this.deleteCandidateIds.length;
                this.showDeleteDialog(opener);
            },

            /**
             * Opens the delete dialog with focus on Cancel, remembering what opened it.
             *
             * @param opener  The pressed button. Safari does not focus a button on click.
             */
            showDeleteDialog(opener?: HTMLElement): void {
                const component = this as unknown as { $refs?: { deleteCancel?: HTMLElement }; $nextTick?(callback: () => void): void };

                this.deleteOpener = opener ?? document.activeElement as HTMLElement | null;
                this.deleteDialogOpen = true;
                // x-show can reveal the dialog a frame later, and WebKit does not focus a hidden button.
                component.$nextTick?.(() => requestAnimationFrame(() => component.$refs?.deleteCancel?.focus()));
            },

            closeDeleteDialog(): void {
                const component = this as unknown as { $nextTick?(callback: () => void): void };
                const opener = this.deleteOpener;

                this.deleteOpener = null;
                if (opener) {
                    component.$nextTick?.(() => opener.isConnected && opener.focus());
                }
                this.deleteDialogOpen = false;
                this.deleteCandidate = null;
                this.deleteCandidateCount = 0;
                this.deleteCandidateIds = [];
            },

            async confirmDanger(message: string): Promise<boolean> {
                // No `window.confirm` fallback. `installConfirm()` runs unconditionally from
                // nebula-core, so the only way to reach the old branch was a bundle that
                // failed to load — in which case refusing is the safe answer for a delete,
                // and a native dialog would be the wrong one (#90).
                return await window.Nebula?.confirm?.({
                    title: t('Delete media'),
                    message,
                    confirmText: t('Delete'),
                    danger: true,
                }) ?? false;
            },

            async confirmDeleteFile(): Promise<void> {
                const ids = [...this.deleteCandidateIds];

                if (ids.length === 0) {
                    return;
                }

                this.busy = true;
                this.errorMessage = '';
                let current = '';
                const position = this.files.findIndex((file) => ids.includes(file.id));

                try {
                    for (const id of ids) {
                        current = id;
                        await this.sendDelete(id);

                        if (this.inspected?.id === id) {
                            this.clearInspected();
                        }
                        delete this.bulkSelected[id];
                    }

                    // Same page, not page 1: the server clamps if this page no longer exists.
                    const page = this.page;
                    await this.load(this.currentPath.id, page);
                    // On an earlier page, the file before the deleted ones is its last.
                    const next = this.page < page ? this.files.length - 1 : Math.min(Math.max(position, 0), this.files.length - 1);
                    // The button that asked is gone or hidden, so the file that moved up gets focus.
                    this.deleteOpener = null;
                    this.closeDeleteDialog();
                    this.focusFile(this.files[next]?.id ?? '');
                } catch (error) {
                    const message = error instanceof Error ? error.message : t('Unable to delete the image.');

                    this.closeDeleteDialog();
                    // A bulk delete may have removed some files before the refusal.
                    await this.load(this.currentPath.id, this.page);
                    // Last, because load() clears the message.
                    this.errorMessage = message;
                    this.focusFile(current, true);
                } finally {
                    this.busy = false;
                }
            },

            /**
             * Whether the manager is so narrow that the details stand in place of the file list.
             *
             * @returns
             */
            detailCoversLibrary(): boolean {
                const { $root } = this as unknown as { $root?: HTMLElement };
                const sidebar = $root?.querySelector('.nebula-media-sidebar');

                return !!sidebar && getComputedStyle(sidebar).display === 'none';
            },

            /** Moves focus into the details when they hide the tile that opened them. */
            focusCoveringDetail(): void {
                const component = this as unknown as { $root: HTMLElement; $nextTick?(callback: () => void): void };

                const root = component.$root;

                component.$nextTick?.(() => {
                    if (this.detailCoversLibrary()) {
                        root.querySelector<HTMLElement>('.nebula-media-detail button')?.focus();
                    }
                });
            },

            /**
             * Moves focus to a file's tile. When the tile is gone or hidden, moves it to the message,
             * or to the file list when there is no message.
             *
             * @param fileId
             * @param keepReasonInView  Move on to the message when the focused tile leaves it unseen.
             */
            focusFile(fileId: string, keepReasonInView = false): void {
                const component = this as unknown as { $root: HTMLElement; $nextTick?(callback: () => void): void };
                // Read now: the element that asked may be gone by the next tick.
                const root = component.$root;

                component.$nextTick?.(() => {
                    const tile = root.querySelector<HTMLElement>(`[data-file-id="${fileId}"]`);

                    const alert = root.querySelector<HTMLElement>('[role="alert"]');
                    const showReason = (): void => {
                        alert?.focus({ preventScroll: true });
                        // x-show reveals the message a frame later, and until then there is no height to scroll to.
                        requestAnimationFrame(() => alert?.scrollIntoView({ block: 'center' }));
                    };

                    // A tile behind the narrow layout's details is still in the page but takes no focus.
                    if (!tile?.getClientRects().length) {
                        if (this.errorMessage) {
                            showReason();
                        } else {
                            root.querySelector<HTMLElement>('.nebula-media-grid-wrap')?.focus();
                        }

                        return;
                    }

                    tile.focus();

                    if (keepReasonInView && alert) {
                        requestAnimationFrame(() => {
                            const box = alert.getBoundingClientRect();
                            // Near the top edge: a sticky header can cover the first line and leave the centre clear.
                            const hit = document.elementFromPoint?.(box.x + box.width / 2, box.y + Math.min(4, box.height / 2));

                            if (hit !== undefined && (box.top < 0 || !alert.contains(hit))) {
                                showReason();
                            }
                        });
                    }
                });
            },

            async sendDelete(fileId: string): Promise<void> {
                const body = new FormData();
                body.append('form_key', config.formKey);
                body.append('file', fileId);
                body.append('path', this.currentPath.id);
                this.appendView(body);

                const response = await fetch(config.deleteFileUrl, {
                    method: 'POST',
                    body,
                    credentials: 'same-origin',
                    headers: JSON_HEADERS,
                });

                await parseResponse<{ contents: MediaContentsResponse }>(response);
            },

            // ─── detail panel helpers ─────────────────────────────────────

            detailExtension(): string {
                return this.inspected ? fileExtension(this.inspected.name) : '';
            },

            formatSize(bytes?: number): string {
                return formatBytes(bytes ?? 0);
            },

            async copyUrl(url: string): Promise<void> {
                try {
                    await navigator.clipboard.writeText(url);
                    window.nebulaToast?.('success', t('URL copied to clipboard.'));
                } catch (error) {
                    window.nebulaToast?.('error', t('Unable to copy the URL.'));
                }
            },

            // ─── plumbing ─────────────────────────────────────────────────

            /**
             * Tell a mutation which slice of the folder the user is looking at.
             *
             * Every mutation returns a rebuilt listing. Without these the response describes page
             * 1 of an unsearched folder, so renaming a file on page 4 of a filtered view drops
             * the user back at the top of the library.
             */
            appendView(body: FormData): void {
                body.append('page', String(this.page));
                body.append('limit', String(PER_PAGE));
                body.append('kind', this.kind);

                const search = this.query.trim();
                if (search !== '') {
                    body.append('search', search);
                }
            },

            lockPageScroll(): void {
                if (this.scrollLockCount > 0) {
                    this.scrollLockCount += 1;
                    return;
                }

                document.documentElement.style.overflow = 'hidden';
                document.body.style.overflow = 'hidden';
                this.scrollLockCount = 1;
            },

            unlockPageScroll(): void {
                if (this.scrollLockCount === 0) {
                    return;
                }

                this.scrollLockCount -= 1;
                if (this.scrollLockCount > 0) {
                    return;
                }

                document.documentElement.style.overflow = '';
                document.body.style.overflow = '';
            },
        }));
    };

    if (window.Alpine) {
        install();
    }

    document.addEventListener('alpine:init', install);
}
