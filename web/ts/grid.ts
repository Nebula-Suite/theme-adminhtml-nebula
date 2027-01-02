/**
 * nebulaGrid — Alpine component for the Nebula admin grid template.
 *
 * Owns: row selection, filter manipulation on URL, mass-action submission.
 * No domain logic about grid definitions — it consumes a pre-rendered table.
 */

import type { GridConfig } from './types';
import { t } from './i18n';

interface AdditionalField {
    name: string;
    label: string;
    type: string;
    options: Record<string, string>;
}

interface ConfirmAction {
    url: string;
    label: string;
    field: string;
    additional: AdditionalField[];
    values: Record<string, string>;
    // Explicitly `| undefined`: exactOptionalPropertyTypes is on, and the caller
    // passes an optional argument straight through rather than omitting the key.
    namespace?: string | undefined;
    /**
     * The action's own `confirm` message from the grid definition. Replaces the
     * generic "Are you sure you want to <label> N item(s)?" when set — that
     * sentence cannot say what the controller will silently skip, and several
     * mass actions do skip things (the Default Source is never disabled or
     * deleted, a source assigned to a stock is not deleted).
     */
    confirm?: string | undefined;
    /** The controller answers with a file, so the page stays. */
    download?: boolean | undefined;
}

/**
 * Button labels for a row action's confirm dialog: the action's own label on the confirm
 * button, with the dismiss button renamed when the two would otherwise read the same.
 *
 * @param {string} [actionLabel] The row action's label.
 * @returns {{confirmText?: string, cancelText?: string}}
 */
function rowActionConfirmLabels(actionLabel?: string): { confirmText?: string; cancelText?: string } {
    if (!actionLabel) return {};
    return actionLabel === t('Cancel')
        ? { confirmText: actionLabel, cancelText: t('Go back') }
        : { confirmText: actionLabel };
}

/**
 * A saved grid view as persisted server-side (Nebula\Grid\Api\V1\Data\GridViewInterface,
 * shaped by the Save/Delete/SetDefault controllers' `viewToArray()`). `config` is an opaque
 * JSON string — see `SavedViewConfig` for its decoded shape.
 */
export interface SavedView {
    view_id: number;
    name: string;
    is_default: boolean;
    config: string;
}

/**
 * Decoded shape of a `SavedView.config` JSON string. Mirrors
 * GridViewManager::buildNormalizedConfig() server-side: every key is optional and
 * omitted entirely (rather than emitted empty) when there is nothing to capture.
 */
interface SavedViewConfig {
    filters?: Record<string, string>;
    sort?: { field: string; direction: 'asc' | 'desc' };
    pageSize?: number;
    hiddenColumns?: string[];
}

interface GridState {
    selected: string[];
    /** Total rows matching the current filters, across all pages. 0 when unknown. */
    totalCount: number;
    /** True when the admin chose "select all N matching" rather than the visible page. */
    selectAllMatching: boolean;
    loading: boolean;
    confirmAction: ConfirmAction | null;
    pendingFilters: Record<string, string>;
    gridId: string;
    selectedRowId: string;
    hiddenColumns: string[];
    columnsMenuOpen: boolean;
    views: SavedView[];
    defaultViewId: number | null;
    init(): void;
    isColumnVisible(key: string): boolean;
    toggleColumn(key: string): void;
    resetColumns(): void;
    hideAllColumns(): void;
    applyColumnVisibility(): void;
    persistHiddenColumns(): void;
    toggleSelectAll(checked: boolean): void;
    /** Whether "select all matching" is worth offering: page is fully selected and more rows match than fit the page. */
    canSelectAllMatching(): boolean;
    /** Enter matching mode — the next mass action acts on every filtered row, resolved server-side. */
    selectMatching(): void;
    /** How many rows the next mass action acts on: the whole collection in matching mode, else the page selection. */
    selectionCount(): number;
    /** Leave matching mode and drop the selection entirely. */
    clearSelection(): void;
    applyAllFilters(): void;
    confirmMassAction(
        url: string,
        label: string,
        field?: string,
        additional?: AdditionalField[],
        namespace?: string,
        confirm?: string,
        download?: boolean,
    ): void;
    executeMassAction(): void;
    submitMassAction(
        url: string,
        field: string,
        values: Record<string, string>,
        namespace?: string,
        download?: boolean,
    ): void;
    postRowAction(url: string, confirmLabel?: string, actionLabel?: string): Promise<void>;
    confirmRowAction(url: string, confirmLabel: string, actionLabel?: string): Promise<void>;
    navigate(url: string): void;
    navigateRow(event: MouseEvent, url: string): void;
    selectRow(event: MouseEvent | KeyboardEvent, id: string): void;
    applyView(view: SavedView): void;
    saveView(name: string): Promise<void>;
    deleteView(id: number): Promise<void>;
    setDefaultView(id: number): Promise<void>;
    renameView(id: number, name: string): Promise<void>;
    promptRenameView(view: SavedView): Promise<void>;
    confirmDeleteView(view: SavedView): Promise<void>;
    $root?: HTMLElement;
    $refs?: Record<string, HTMLElement>;
    $nextTick?: (callback: () => void) => void;
}

const DEFAULT_SAVE_VIEW_URL = 'nebula/gridView/save';
const DEFAULT_DELETE_VIEW_URL = 'nebula/gridView/delete';
const DEFAULT_SET_DEFAULT_VIEW_URL = 'nebula/gridView/setDefault';

/**
 * URL param marking a grid URL as an explicit client interaction (a
 * filter/sort/pageSize change, a saved-view switch, ...) rather than a fresh
 * menu navigation. Mirrors Nebula\Grid\Block\Grid::VIEW_APPLIED_PARAM
 * server-side — keep this literal in sync with that constant. Its presence
 * tells the Block to stop seeding the default view, so a user who explicitly
 * clears every filter (or switches to a filter-less saved view) can actually
 * reach an unfiltered grid instead of the default re-seeding itself.
 */
const VIEW_APPLIED_PARAM = 'nvViewApplied';

function isSavedView(value: unknown): value is SavedView {
    if (typeof value !== 'object' || value === null) {
        return false;
    }
    const v = value as Record<string, unknown>;
    return (
        typeof v['view_id'] === 'number'
        && typeof v['name'] === 'string'
        && typeof v['is_default'] === 'boolean'
        && typeof v['config'] === 'string'
    );
}

/**
 * A grid parameter from the current URL, wherever Magento happened to put it.
 *
 * Magento admin URLs carry parameters two ways, and this grid uses both. Anything the CLIENT sets
 * goes in the query string (`?filters[title]=e`), because nested arrays cannot survive path style.
 * Anything the SERVER builds — every sort header, every pagination link, the page-size select — is
 * built by `getUrl()` with a params array, which emits `/sort/title/dir/desc/page/1/pageSize/20/`.
 *
 * Reading only `location.search` therefore saw nothing after any server-rendered navigation, which
 * is every way a user actually sorts or pages a grid. A view saved after sorting captured no sort
 * at all: the merchant sorted, saved, re-applied, and the grid came back unsorted with no
 * indication anything had been dropped.
 */
export function gridUrlParam(name: string): string | null {
    const fromQuery = new URLSearchParams(window.location.search).get(name);
    if (fromQuery !== null) {
        return fromQuery;
    }

    // Path style is `/key/value/key/value/`. Walking pairs from the end is enough: the route
    // segments before them are never an even-length run ending in a name we ask for.
    const segments = window.location.pathname.split('/').filter((segment) => segment !== '');
    for (let i = segments.length - 2; i >= 0; i -= 1) {
        if (segments[i] === name) {
            return decodeURIComponent(segments[i + 1]!);
        }
    }

    return null;
}

/**
 * Assembles a `SavedViewConfig` from the grid's current live state: the
 * in-progress filter set (not yet reduced to just the ones the server has
 * applied), and sort/pageSize as they stand in the current URL — the same
 * values the last full-page navigation put there. Keys are omitted (not
 * emitted empty) when there is nothing to capture, mirroring
 * GridViewManager::buildNormalizedConfig() server-side.
 */
export function buildViewConfig(pendingFilters: Record<string, string>, hiddenColumns: string[]): SavedViewConfig {
    const cfg: SavedViewConfig = {};

    if (Object.keys(pendingFilters).length > 0) {
        cfg.filters = { ...pendingFilters };
    }

    const sortField = gridUrlParam('sort');
    if (sortField) {
        cfg.sort = { field: sortField, direction: gridUrlParam('dir') === 'desc' ? 'desc' : 'asc' };
    }

    const pageSizeParam = gridUrlParam('pageSize');
    if (pageSizeParam !== null) {
        const pageSize = parseInt(pageSizeParam, 10);
        if (!Number.isNaN(pageSize) && pageSize > 0) {
            cfg.pageSize = pageSize;
        }
    }

    if (hiddenColumns.length > 0) {
        cfg.hiddenColumns = [...hiddenColumns];
    }

    return cfg;
}

/**
 * Warns when the grid's rows disagree about how many cells they have.
 *
 * A grid's table is assembled from four independent templates (header, filters,
 * body, and the inline-edit column each of them has to opt into). Adding a
 * column to three of the four produces a table that still renders, still has no
 * PHP error, no console error and no failed request — the browser just invents
 * the missing cell and the column widths quietly go wrong. That is the same
 * shape as D20, and it happened while building inline editing.
 *
 * No server-side gate can see it: it is only wrong once the templates are
 * composed. So the check lives where the composition exists, costs one pass
 * over the rows at init, and says which row disagrees.
 */
export function warnOnRaggedTable(root: HTMLElement | undefined): void {
    const table = root?.querySelector('table');
    if (!table) return;

    const counts = new Map<number, number>();
    for (const row of table.querySelectorAll('tr')) {
        // `children`, not a `:scope >` selector: direct children is what is
        // meant, and it is the one reading every engine agrees on.
        const cells = [...row.children].filter((el) => el.tagName === 'TD' || el.tagName === 'TH');
        // A full-width empty/error row legitimately spans everything.
        if (cells.length === 1 && cells[0]?.hasAttribute('colspan')) continue;
        counts.set(cells.length, (counts.get(cells.length) ?? 0) + 1);
    }

    if (counts.size > 1) {
        // eslint-disable-next-line no-console
        console.error(
            '[nebula-grid] rows disagree on cell count '
            + `(${[...counts.entries()].map(([n, rows]) => `${n} cells x${rows}`).join(', ')}). `
            + 'A row template is missing a cell the others render — check header.phtml, '
            + 'filters.phtml and body.phtml against each other.',
        );
    }
}

/**
 * True when a click landed on something that handles its own click.
 *
 * A row is clickable as a whole to navigate, and it contains controls that mean
 * something else entirely: the Edit action, the mass-action checkbox, a link in
 * a cell. Without this the click bubbles to the row and hijacks them.
 */
function isInteractiveTarget(event: MouseEvent): boolean {
    const target = event.target as HTMLElement | null;

    return !!target?.closest('a, button, input, select, textarea, label, [role="button"]');
}

interface SavedViewApiResponse {
    ok: boolean;
    views: SavedView[] | null;
    error?: string;
}

// Guards the Save/Delete/SetDefault controllers' JSON response shape the same
// way the rest of this file guards server-sourced JSON: never trust it blindly.
function parseSavedViewApiResponse(data: unknown): SavedViewApiResponse {
    if (typeof data !== 'object' || data === null) {
        return { ok: false, views: null };
    }
    const rec = data as Record<string, unknown>;
    const result: SavedViewApiResponse = {
        ok: rec['ok'] === true,
        views: Array.isArray(rec['views']) ? rec['views'].filter(isSavedView) : null,
    };
    if (typeof rec['error'] === 'string') {
        result.error = rec['error'];
    }
    return result;
}

async function postGridViewAction(url: string, body: URLSearchParams): Promise<SavedViewApiResponse> {
    const resp = await fetch(url, {
        method: 'POST',
        headers: {
            'Content-Type': 'application/x-www-form-urlencoded',
            'X-Requested-With': 'XMLHttpRequest',
        },
        body,
    });
    return parseSavedViewApiResponse(await resp.json());
}

// Shared by saveView/deleteView/setDefaultView/renameView: on success, splice
// in the refreshed view list the controller sends back; on failure, surface
// the server's message (or a generic fallback) as a toast, same as the rest
// of the app's fetch-driven components (see components/menu.ts, etc.).
function applyViewsResult(state: GridState, data: SavedViewApiResponse): void {
    if (data.ok) {
        if (data.views) {
            state.views = data.views;
        }
    } else {
        window.nebulaToast?.('error', data.error ?? t('Something went wrong.'));
    }
}

export function createGrid(config: GridConfig): GridState {
    let pendingFilters: Record<string, string> = {};
    try {
        pendingFilters = JSON.parse(config.filters ?? '{}') as Record<string, string>;
    } catch {
        pendingFilters = {};
    }

    // Every column the user is allowed to hide — drives the hide-all action.
    let hideableKeys: string[] = [];
    let hideableKnown = false;
    try {
        const parsedKeys: unknown = config.hideableColumns ? JSON.parse(config.hideableColumns) : null;
        if (Array.isArray(parsedKeys)) {
            hideableKeys = parsedKeys.filter((v): v is string => typeof v === 'string');
            hideableKnown = true;
        }
    } catch {
        hideableKeys = [];
    }

    /**
     * Drop any column the grid pins with `hideable: false`.
     *
     * The block enforces the pin where a user could ask for it — the column
     * picker and hide-all — but visibility is computed from `hiddenColumns`,
     * and two paths fill that array without asking: the localStorage restore
     * below and a saved view. A key that reaches either one hides a pinned
     * column and keeps hiding it, which for a column carrying the only copy of
     * a filter means the filter is gone with no way to ask for it back.
     *
     * Skipped when the hideable set could not be read at all, so a malformed
     * attribute loses the pin rather than every stored column choice.
     *
     * @param {string[]} keys Column keys that want to be hidden.
     * @returns {string[]} Those of them the grid allows to be hidden.
     */
    const onlyHideable = (keys: string[]): string[] =>
        hideableKnown ? keys.filter((key) => hideableKeys.includes(key)) : keys;

    // Columns the definition says start hidden (`hiddenByDefault`), the
    // equivalent of a ui_component column's <visible>false</visible>. Only the
    // starting point: a stored choice replaces it entirely, so showing one of
    // them sticks.
    let defaultHidden: string[] = [];
    try {
        const parsedDefaults: unknown = config.defaultHiddenColumns
            ? JSON.parse(config.defaultHiddenColumns)
            : null;
        if (Array.isArray(parsedDefaults)) {
            defaultHidden = parsedDefaults.filter((v): v is string => typeof v === 'string');
        }
    } catch {
        defaultHidden = [];
    }

    // Per-user, per-grid hidden-column set, persisted in localStorage so the
    // choice survives the full-page reloads the grid does on sort/filter/page.
    const gridId = config.gridId ?? '';
    let totalCount = 0;
    if (config.totalCount) {
        const parsedTotal = parseInt(config.totalCount, 10);
        if (!Number.isNaN(parsedTotal) && parsedTotal > 0) {
            totalCount = parsedTotal;
        }
    }
    const storageKey = gridId ? `nebula.grid.${gridId}.hiddenCols` : '';
    let initialHidden: string[] = defaultHidden;
    if (storageKey) {
        try {
            const raw = window.localStorage.getItem(storageKey);
            const parsed: unknown = raw ? JSON.parse(raw) : null;
            if (Array.isArray(parsed)) {
                initialHidden = parsed.filter((v): v is string => typeof v === 'string');
            }
        } catch {
            initialHidden = defaultHidden;
        }
    }
    initialHidden = onlyHideable(initialHidden);

    let views: SavedView[] = [];
    try {
        const parsedViews: unknown = config.savedViews ? JSON.parse(config.savedViews) : [];
        if (Array.isArray(parsedViews)) {
            views = parsedViews.filter(isSavedView);
        }
    } catch {
        views = [];
    }

    let defaultViewId: number | null = null;
    if (config.defaultViewId) {
        const parsedDefaultViewId = parseInt(config.defaultViewId, 10);
        if (!Number.isNaN(parsedDefaultViewId)) {
            defaultViewId = parsedDefaultViewId;
        }
    }

    return {
        selected: [],
        totalCount,
        selectAllMatching: false,
        loading: false,
        confirmAction: null,
        pendingFilters,
        gridId,
        selectedRowId: '',
        hiddenColumns: initialHidden,
        columnsMenuOpen: false,
        views,
        defaultViewId,

        init(this: GridState): void {
            this.applyColumnVisibility();
            warnOnRaggedTable(this.$root);
        },

        isColumnVisible(this: GridState, key: string): boolean {
            return !this.hiddenColumns.includes(key);
        },

        toggleColumn(this: GridState, key: string): void {
            this.hiddenColumns = this.hiddenColumns.includes(key)
                ? this.hiddenColumns.filter((k) => k !== key)
                : [...this.hiddenColumns, key];
            this.persistHiddenColumns();
            this.applyColumnVisibility();
        },

        resetColumns(this: GridState): void {
            this.hiddenColumns = [];
            this.persistHiddenColumns();
            this.applyColumnVisibility();
        },

        // Hide every hideable column so the grid drops to just the select
        // checkbox and the row actions; the merchant then checks only what they
        // want back — faster than unchecking a wide grid column by column.
        hideAllColumns(this: GridState): void {
            this.hiddenColumns = [...hideableKeys];
            this.persistHiddenColumns();
            this.applyColumnVisibility();
        },

        applyColumnVisibility(this: GridState): void {
            if (!this.$root) return;
            this.$root.querySelectorAll<HTMLElement>('[data-col]').forEach((cell) => {
                const key = cell.getAttribute('data-col') ?? '';
                // '' reverts to the stylesheet — the responsive `hideBelow`
                // class or the default table-cell; 'none' is the explicit hide.
                cell.style.display = this.hiddenColumns.includes(key) ? 'none' : '';
            });
        },

        persistHiddenColumns(this: GridState): void {
            if (!storageKey) return;
            try {
                window.localStorage.setItem(storageKey, JSON.stringify(this.hiddenColumns));
            } catch {
                // Storage unavailable (private mode / quota). Visibility still
                // works for the current page; it just will not persist.
            }
        },

        toggleSelectAll(this: GridState, checked: boolean): void {
            // Any change to the header checkbox is a fresh page-scoped choice,
            // so it always leaves the "all matching" mode a banner may have set.
            this.selectAllMatching = false;
            if (!this.$root) {
                this.selected = [];
                return;
            }
            if (checked) {
                this.selected = Array.from(
                    this.$root.querySelectorAll<HTMLInputElement>(
                        'tbody input[type="checkbox"][value]',
                    ),
                ).map((el) => el.value);
            } else {
                this.selected = [];
            }
        },

        canSelectAllMatching(this: GridState): boolean {
            // Offer it only once every checkbox on the visible page is selected
            // and the collection is genuinely larger than one page. "Fully
            // selected" is what the design says, and it is also what makes the
            // offer meaningful: with a partial page selected, "select all" would
            // be a jump the admin did not build up to.
            if (this.selected.length === 0 || !this.$root) {
                return false;
            }
            const pageBoxes = this.$root.querySelectorAll(
                'tbody input[type="checkbox"][value]',
            ).length;
            return pageBoxes > 0
                && this.selected.length >= pageBoxes
                && this.totalCount > this.selected.length;
        },

        selectMatching(this: GridState): void {
            this.selectAllMatching = true;
        },

        selectionCount(this: GridState): number {
            return this.selectAllMatching ? this.totalCount : this.selected.length;
        },

        clearSelection(this: GridState): void {
            this.selectAllMatching = false;
            this.selected = [];
            if (this.$root) {
                this.$root
                    .querySelectorAll<HTMLInputElement>('input[type="checkbox"][value]')
                    .forEach((el) => { el.checked = false; });
            }
        },

        applyAllFilters(this: GridState): void {
            const url = new URL(window.location.href);
            Array.from(url.searchParams.keys()).forEach((key) => {
                if (key.startsWith('filters[')) {
                    url.searchParams.delete(key);
                }
            });
            Object.entries(this.pendingFilters).forEach(([field, value]) => {
                if (value !== '' && value !== null && value !== undefined) {
                    url.searchParams.set('filters[' + field + ']', String(value));
                }
            });
            url.searchParams.set('page', '1');
            url.searchParams.set(VIEW_APPLIED_PARAM, '1');
            window.location.href = url.toString();
        },

        confirmMassAction(
            this: GridState,
            url: string,
            label: string,
            field?: string,
            additional?: AdditionalField[],
            namespace?: string,
            confirm?: string,
            download?: boolean,
        ): void {
            if (this.selected.length === 0) return;
            const add = Array.isArray(additional) ? additional : [];
            if (download && !confirm && add.length === 0) {
                this.submitMassAction(url, field ?? 'ids', {}, namespace, true);
                return;
            }
            // Seed a value per additional field (default: first option) so the
            // POST always carries a value even if the admin never opens the select.
            const values: Record<string, string> = {};
            add.forEach((fld) => {
                const keys = fld.options ? Object.keys(fld.options) : [];
                values[fld.name] = keys[0] ?? '';
            });
            this.confirmAction = {
                url,
                label,
                field: field ?? 'ids',
                additional: add,
                values,
                ...(download ? { download } : {}),
                // Only set namespace when provided — exactOptionalPropertyTypes
                // forbids assigning `undefined` to the optional `namespace`.
                ...(namespace !== undefined ? { namespace } : {}),
                // Same, and an empty string counts as absent: the template
                // always passes the argument, empty when the definition
                // declares no message.
                ...(confirm ? { confirm } : {}),
            };
        },

        executeMassAction(this: GridState): void {
            if (!this.confirmAction) return;
            this.submitMassAction(
                this.confirmAction.url,
                this.confirmAction.field,
                this.confirmAction.values,
                this.confirmAction.namespace,
                this.confirmAction.download,
            );
            this.confirmAction = null;
        },

        submitMassAction(
            this: GridState,
            url: string,
            field: string,
            values: Record<string, string>,
            namespace?: string,
            download?: boolean,
        ): void {
            if (this.selected.length === 0) return;

            // Individual row changes leave whole-collection mode. Recheck here
            // as well so a programmatic selection change cannot widen a POST.
            if (this.selectAllMatching && !this.canSelectAllMatching()) {
                this.selectAllMatching = false;
            }

            // A file answer leaves this page open, so nothing would ever clear the state.
            this.loading = !download;

            try {
                const form = document.createElement('form');
                form.method = 'POST';
                form.action = url;

                const fkInput = document.createElement('input');
                fkInput.type = 'hidden';
                fkInput.name = 'form_key';
                fkInput.value = config.formKey;
                form.appendChild(fkInput);

                // The submitted field name varies per page: Reviews posts
                // `reviews[]`, Cache Management `types[]`, ui-grids `selected[]`,
                // most `ids[]`. Taken from the action descriptor's `field`.
                const fieldName = (field || 'ids') + '[]';
                this.selected.forEach((id) => {
                    const input = document.createElement('input');
                    input.type = 'hidden';
                    input.name = fieldName;
                    input.value = id;
                    form.appendChild(input);
                });

                // Additional per-action parameters (e.g. Reviews' status select).
                if (values) {
                    Object.entries(values).forEach(([name, value]) => {
                        const extra = document.createElement('input');
                        extra.type = 'hidden';
                        extra.name = name;
                        extra.value = value;
                        form.appendChild(extra);
                    });
                }

                // ui_component-derived grids: the vendor massaction controllers
                // read the selection through the UI MassAction Filter, which needs
                // the grid component `namespace` (with field `selected`).
                if (namespace) {
                    const nsInput = document.createElement('input');
                    nsInput.type = 'hidden';
                    nsInput.name = 'namespace';
                    nsInput.value = namespace;
                    form.appendChild(nsInput);

                    if (this.selectAllMatching) {
                        // Whole-collection select. This mode is offered ONLY on an
                        // unfiltered, unsearched grid (the button is gated server-side
                        // in toolbar.phtml on that state), so "every row" is the whole
                        // collection — which is exactly what `excluded=false` plus a
                        // bare placeholder filter resolves in core's MassAction\Filter.
                        //
                        // We deliberately do NOT forward the URL's `filters[...]` or
                        // `search` here. Those are Nebula's own filter engine, and a
                        // key core's component has no filter for is silently ignored,
                        // WIDENING the set past what the banner counted (the search
                        // param is dropped entirely, same effect). Proving that
                        // translation per grid is a separate piece; until then a
                        // filtered/searched cross-page select is not offered at all,
                        // rather than offered and wrong.
                        form.querySelectorAll(`input[name="${fieldName}"]`).forEach((el) => el.remove());

                        const excludedInput = document.createElement('input');
                        excludedInput.type = 'hidden';
                        excludedInput.name = 'excluded';
                        excludedInput.value = 'false';
                        form.appendChild(excludedInput);

                        // Attribute\Edit branches on `filters` being present at all
                        // (#311); the placeholder trips that branch and matches no
                        // filter component, so it applies nothing to the collection.
                        const placeholder = document.createElement('input');
                        placeholder.type = 'hidden';
                        placeholder.name = 'filters[placeholder]';
                        placeholder.value = 'true';
                        form.appendChild(placeholder);
                    } else {
                        // The same POST a stock listing sends carries its filter state, and one core
                        // controller branches on the param's mere presence: Attribute\Edit copies the
                        // selection into the session only `if ($this->getRequest()->getParam('filters'))`,
                        // so without it Update Attributes succeeded and did nothing (#311). `placeholder`
                        // is what the stock grid itself posts for an unfiltered listing, and it matches
                        // no filter component, so nothing applies it to the collection.
                        const filtersInput = document.createElement('input');
                        filtersInput.type = 'hidden';
                        filtersInput.name = 'filters[placeholder]';
                        filtersInput.value = 'true';
                        form.appendChild(filtersInput);
                    }
                }

                document.body.appendChild(form);
                form.submit();
                if (download) {
                    form.remove();
                }
            } catch (e) {
                // eslint-disable-next-line no-console
                console.error('Mass action error:', e);
                this.loading = false;
            }
        },

        /**
         * Navigate a GET row action that asked for confirmation.
         *
         * The template used to carry `onclick="return confirm(...)"`, whose falsy return
         * cancelled the navigation. A promise cannot do that, so the anchor's default is
         * always prevented and the navigation happens here on resolve instead (#90).
         *
         * @param {string} url The row action's already-interpolated href.
         * @param {string} confirmLabel What to ask.
         * @param {string} [actionLabel] The row action's label, shown on the confirm button.
         * @returns {Promise<void>}
         */
        async confirmRowAction(this: GridState, url: string, confirmLabel: string, actionLabel?: string): Promise<void> {
            const ok = await window.Nebula?.confirm?.({
                title: t('Are you sure?'),
                message: confirmLabel,
                danger: true,
                ...rowActionConfirmLabels(actionLabel),
            }) ?? false;

            if (ok) {
                // The grid's own navigate(), not `location.href` — one place decides how
                // this component leaves a page, and it is already spied on in the suite.
                this.navigate(url);
            }
        },

        // Row-level POST action. Used by actions declared with method: "post"
        // in the grid JSON, for controllers that implement
        // HttpPostActionInterface (e.g. Order Status Unassign). Submits a
        // form-key-carrying POST to the already-interpolated action URL. An
        // optional confirmLabel gates the submit behind the admin's own dialog.
        //
        // This one was NOT on #90's inventory of ten — that list was built from a grep of
        // templates, and this call lives in the bundle. Same class, one more site.
        async postRowAction(this: GridState, url: string, confirmLabel?: string, actionLabel?: string): Promise<void> {
            if (confirmLabel) {
                const ok = await window.Nebula?.confirm?.({
                    title: t('Are you sure?'),
                    message: confirmLabel,
                    danger: true,
                    ...rowActionConfirmLabels(actionLabel),
                }) ?? false;
                if (!ok) return;
            }

            this.loading = true;

            try {
                const form = document.createElement('form');
                form.method = 'POST';
                form.action = url;

                const fkInput = document.createElement('input');
                fkInput.type = 'hidden';
                fkInput.name = 'form_key';
                fkInput.value = config.formKey;
                form.appendChild(fkInput);

                document.body.appendChild(form);
                form.submit();
            } catch (e) {
                // eslint-disable-next-line no-console
                console.error('Row action error:', e);
                this.loading = false;
            }
        },

        // --- Saved views -----------------------------------------------------
        // The grid does full-page reloads on every filter/sort/page change (see
        // applyAllFilters above) — a saved view is just a named URL-plus-hidden-
        // columns bundle the admin can jump back to, so applying one is another
        // navigation, not a client-side re-render. Save/delete/setDefault/rename
        // are thin fetch() calls to Nebula\Grid's GridView controllers,
        // which always respond with the caller's refreshed view list.

        // Navigation seam: real usage hits window.location.assign (a full
        // navigation); tests stub this instead of touching jsdom's location.
        navigate(this: GridState, url: string): void {
            window.location.assign(url);
        },

        // Whole-row navigation (opt-in via settings.rowUrl). Mirrors stock
        // admin grids where clicking a row is the primary action (e.g. the
        // order-create customer picker → select that customer). Clicks that land
        // on an interactive element inside the row (a link, button, checkbox,
        // form control) are left alone so mass-action checkboxes and per-row
        // action buttons keep working.
        navigateRow(this: GridState, event: MouseEvent, url: string): void {
            if (!url) return;
            if (isInteractiveTarget(event)) return;
            this.navigate(url);
        },

        /**
         * Row click mode `select`: marks the row and announces it as `nebula:grid-row-select` on the
         * grid root, so a module can react without reading the row's markup. A cancelled event leaves
         * the selection alone. Modifier clicks and clicks on controls inside the row do not select, and
         * a key press only selects when the row itself has focus.
         *
         * @param event The click or the Enter and Space keydown on the row.
         * @param id The row's id (`data-row-id`).
         */
        selectRow(this: GridState, event: MouseEvent | KeyboardEvent, id: string): void {
            const row = event.currentTarget as HTMLElement | null;
            if (!row || id === '') return;
            if (event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;

            if (event instanceof KeyboardEvent) {
                if (event.target !== row) return;
                event.preventDefault();
            } else if (isInteractiveTarget(event)) {
                return;
            }

            const root = row.closest<HTMLElement>('.nebula-grid') ?? row;
            const accepted = root.dispatchEvent(
                new CustomEvent('nebula:grid-row-select', {
                    bubbles: true,
                    cancelable: true,
                    detail: { gridId: this.gridId, id, row },
                }),
            );
            if (accepted) {
                this.selectedRowId = id;
            }
        },

        applyView(this: GridState, view: SavedView): void {
            let cfg: SavedViewConfig = {};
            try {
                cfg = JSON.parse(view.config) as SavedViewConfig;
            } catch {
                cfg = {};
            }

            this.hiddenColumns = onlyHideable(
                Array.isArray(cfg.hiddenColumns)
                    ? cfg.hiddenColumns.filter((v): v is string => typeof v === 'string')
                    : []
            );
            this.persistHiddenColumns();
            this.applyColumnVisibility();

            const params = new URLSearchParams();
            if (cfg.filters && typeof cfg.filters === 'object') {
                Object.entries(cfg.filters).forEach(([field, value]) => {
                    if (value !== '' && value !== null && value !== undefined) {
                        params.set('filters[' + field + ']', String(value));
                    }
                });
            }
            if (cfg.sort && typeof cfg.sort.field === 'string' && cfg.sort.field !== '') {
                params.set('sort', cfg.sort.field);
                params.set('dir', cfg.sort.direction === 'desc' ? 'desc' : 'asc');
            }
            if (typeof cfg.pageSize === 'number') {
                params.set('pageSize', String(cfg.pageSize));
            }
            params.set('page', '1');
            params.set(VIEW_APPLIED_PARAM, '1');

            /*
             * Built on the server's state-free base URL, not on the current path.
             *
             * Applying a view means replacing the grid's state, and the state used to go in the
             * query while the current path was carried over untouched. Magento reads a path
             * parameter in preference to a query one, so the `/dir/asc/` already in the path beat
             * the `?dir=desc` the view had just set: a view that captured a descending sort came
             * back ascending, and one that captured a page size came back at the size you were
             * already on. The address bar showed the right query, which is what hid it.
             *
             * Stripping those pairs client-side was tried and is not safe: `page` is both a state
             * key and, on `cms/page/index`, a route segment. The server knows which segments are
             * the route; the client does not.
             */
            const base = config.gridBaseUrl ?? window.location.pathname;
            this.navigate(base + (base.includes('?') ? '&' : '?') + params.toString());
        },

        async saveView(this: GridState, name: string): Promise<void> {
            const cfg = buildViewConfig(this.pendingFilters, this.hiddenColumns);
            const body = new URLSearchParams({
                form_key: config.formKey,
                grid_id: this.gridId,
                name,
                config: JSON.stringify(cfg),
            });

            try {
                const data = await postGridViewAction(config.saveViewUrl ?? DEFAULT_SAVE_VIEW_URL, body);
                applyViewsResult(this, data);
            } catch (e) {
                // eslint-disable-next-line no-console
                console.error('Save view failed:', e);
            }
        },

        async deleteView(this: GridState, id: number): Promise<void> {
            const body = new URLSearchParams({
                form_key: config.formKey,
                grid_id: this.gridId,
                view_id: String(id),
            });

            try {
                const data = await postGridViewAction(config.deleteViewUrl ?? DEFAULT_DELETE_VIEW_URL, body);
                applyViewsResult(this, data);
            } catch (e) {
                // eslint-disable-next-line no-console
                console.error('Delete view failed:', e);
            }
        },

        async setDefaultView(this: GridState, id: number): Promise<void> {
            const body = new URLSearchParams({
                form_key: config.formKey,
                grid_id: this.gridId,
                view_id: String(id),
            });

            try {
                const data = await postGridViewAction(config.setDefaultViewUrl ?? DEFAULT_SET_DEFAULT_VIEW_URL, body);
                applyViewsResult(this, data);
            } catch (e) {
                // eslint-disable-next-line no-console
                console.error('Set default view failed:', e);
            }
        },

        /**
         * Ask for the new name in the admin's own dialog, then rename.
         *
         * The template used to inline `prompt(...)` and call `renameView` with the
         * result. Both halves move here: a template is the wrong place for a flow, and
         * `Nebula.prompt` is a promise, which an inline `@click` expression cannot
         * await cleanly (#90).
         *
         * @param {SavedView} view The view being renamed.
         * @returns {Promise<void>}
         */
        async promptRenameView(this: GridState, view: SavedView): Promise<void> {
            const name = await window.Nebula?.prompt?.({
                title: t('Rename view'),
                label: t('View name'),
                value: view.name,
                confirmText: t('Rename'),
                validate: (v) => (v === '' ? t('Enter a name for this view.') : null),
            }) ?? null;

            if (name === null || name === view.name) {
                return;
            }
            await this.renameView(view.view_id, name);
        },

        /**
         * @param {SavedView} view The view being deleted.
         * @returns {Promise<void>}
         */
        async confirmDeleteView(this: GridState, view: SavedView): Promise<void> {
            const ok = await window.Nebula?.confirm?.({
                title: t('Delete this view?'),
                message: t('“%1” will be removed for you. Other users keep theirs.', view.name),
                danger: true,
            }) ?? false;

            if (ok) {
                await this.deleteView(view.view_id);
            }
        },

        async renameView(this: GridState, id: number, name: string): Promise<void> {
            // Rename only — reuses the view's existing config as-is rather than
            // rebuilding it from the grid's current live state (that's saveView's job).
            const existing = this.views.find((v) => v.view_id === id);
            const body = new URLSearchParams({
                form_key: config.formKey,
                grid_id: this.gridId,
                view_id: String(id),
                name,
                config: existing ? existing.config : '{}',
            });

            try {
                const data = await postGridViewAction(config.saveViewUrl ?? DEFAULT_SAVE_VIEW_URL, body);
                applyViewsResult(this, data);
            } catch (e) {
                // eslint-disable-next-line no-console
                console.error('Rename view failed:', e);
            }
        },
    };
}

export function registerGrid(): void {
    document.addEventListener('alpine:init', () => {
        window.Alpine.data('nebulaGrid', (config: GridConfig) => createGrid(config));
    });
}
