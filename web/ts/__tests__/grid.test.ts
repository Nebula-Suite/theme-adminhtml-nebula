import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createGrid, warnOnRaggedTable } from '../grid';
import type { SavedView } from '../grid';

/**
 * Swaps `window.location` for a Proxy that records every `href` assignment
 * instead of performing it (happy-dom does not implement real navigation),
 * so a test can inspect the URL a full-page navigation would have gone to.
 * Returns the capture array and a `restore()` to undo the swap.
 */
function captureLocationHrefAssignments(): { hrefCapture: string[]; restore: () => void } {
    const originalLocation = window.location;
    const hrefCapture: string[] = [];
    Object.defineProperty(window, 'location', {
        writable: true,
        value: new Proxy(originalLocation, {
            set(t, p, value) {
                if (p === 'href') {
                    hrefCapture.push(String(value));
                    return true;
                }
                (t as unknown as Record<string | symbol, unknown>)[p as string] = value;
                return true;
            },
            get(t, p) {
                return (t as unknown as Record<string | symbol, unknown>)[p as string];
            },
        }),
    });

    return {
        hrefCapture,
        restore: () => {
            Object.defineProperty(window, 'location', { writable: true, value: originalLocation });
        },
    };
}

describe('createGrid', () => {
    beforeEach(() => {
        document.body.innerHTML = '';
        window.localStorage.clear();
    });

    it('parses the pending filters from the config JSON', () => {
        const g = createGrid({ filters: '{"status":"enabled","price":"10"}', formKey: 'fk' });
        expect(g.pendingFilters).toEqual({ status: 'enabled', price: '10' });
    });

    it('defaults pending filters to empty object on missing input', () => {
        const g = createGrid({ formKey: 'fk' });
        expect(g.pendingFilters).toEqual({});
    });

    it('falls back to empty filters on malformed JSON', () => {
        const g = createGrid({ filters: '{bad', formKey: 'fk' });
        expect(g.pendingFilters).toEqual({});
    });

    it('starts with the definition-declared hidden columns when the user has no stored choice', () => {
        const g = createGrid({
            formKey: 'fk',
            gridId: 'sources',
            defaultHiddenColumns: JSON.stringify(['fax', 'latitude']),
        });
        expect(g.hiddenColumns).toEqual(['fax', 'latitude']);
    });

    // The stored set replaces the defaults outright rather than merging, so an
    // admin who unhides a column keeps it unhidden — and one who hides
    // everything and then presses Show all gets an empty set, not the defaults
    // back.
    it('lets a stored column choice override the declared defaults, including an empty one', () => {
        window.localStorage.setItem('nebula.grid.sources.hiddenCols', JSON.stringify([]));
        const g = createGrid({
            formKey: 'fk',
            gridId: 'sources',
            defaultHiddenColumns: JSON.stringify(['fax', 'latitude']),
        });
        expect(g.hiddenColumns).toEqual([]);
    });

    it('falls back to the declared defaults when defaultHiddenColumns is malformed', () => {
        const g = createGrid({ formKey: 'fk', gridId: 'sources', defaultHiddenColumns: '[bad' });
        expect(g.hiddenColumns).toEqual([]);
    });

    it('toggleSelectAll(true) reads every checkbox value in the tbody', () => {
        const root = document.createElement('div');
        root.innerHTML =
            '<table><tbody>' +
            '<tr><td><input type="checkbox" value="1"></td></tr>' +
            '<tr><td><input type="checkbox" value="2"></td></tr>' +
            '<tr><td><input type="checkbox" value="3"></td></tr>' +
            '</tbody></table>';
        const g = createGrid({ formKey: 'fk' });
        g.$root = root;

        g.toggleSelectAll(true);
        expect(g.selected).toEqual(['1', '2', '3']);

        g.toggleSelectAll(false);
        expect(g.selected).toEqual([]);
    });

    it('toggleSelectAll without a $root degrades to empty selection', () => {
        const g = createGrid({ formKey: 'fk' });
        g.toggleSelectAll(true);
        expect(g.selected).toEqual([]);
    });

    it('confirmMassAction records the action when selection is non-empty', () => {
        const g = createGrid({ formKey: 'fk' });
        g.selected = ['1'];
        g.confirmMassAction('/admin/delete', 'Delete');
        expect(g.confirmAction).toEqual({
            url: '/admin/delete',
            label: 'Delete',
            field: 'ids',
            additional: [],
            values: {},
            namespace: undefined,
        });
    });

    it('confirmMassAction seeds additional-field values and keeps field/namespace', () => {
        const g = createGrid({ formKey: 'fk' });
        g.selected = ['1'];
        g.confirmMassAction(
            '/admin/massUpdate',
            'Update Status',
            'reviews',
            [{ name: 'status', label: 'Status', type: 'select', options: { '2': 'Pending', '1': 'Approved' } }],
            undefined,
        );
        expect(g.confirmAction?.field).toBe('reviews');
        // JS orders numeric-string keys ascending, so the seeded default is '1'.
        expect(g.confirmAction?.values).toEqual({ status: '1' });
    });

    it('confirmMassAction carries a declared confirm message and drops an empty one', () => {
        const g = createGrid({ formKey: 'fk' });
        g.selected = ['1'];

        g.confirmMassAction('/admin/massDisable', 'Disable', 'selected', [], 'ns', 'The Default Source cannot be disabled.');
        expect(g.confirmAction?.confirm).toBe('The Default Source cannot be disabled.');

        // The template always passes the argument, empty when the definition
        // declares no message — that must read as absent, not as a blank line.
        g.confirmMassAction('/admin/massEnable', 'Enable', 'selected', [], 'ns', '');
        expect(g.confirmAction?.confirm).toBeUndefined();
    });

    it('confirmMassAction no-ops on empty selection', () => {
        const g = createGrid({ formKey: 'fk' });
        g.confirmMassAction('/admin/delete', 'Delete');
        expect(g.confirmAction).toBeNull();
    });

    it('executeMassAction submits a form with form_key + ids[] hidden inputs', () => {
        const g = createGrid({ formKey: 'secret-key' });
        g.selected = ['11', '22'];
        // Full shape, as confirmMassAction() builds it — `field` drives the ids[] input name.
        g.confirmAction = { url: '/admin/massDelete', label: 'Delete', field: 'ids', additional: [], values: {} };

        const submitSpy = vi
            .spyOn(HTMLFormElement.prototype, 'submit')
            .mockImplementation(() => undefined);

        g.executeMassAction();

        const form = document.body.querySelector('form');
        expect(form).not.toBeNull();
        expect(form!.method.toLowerCase()).toBe('post');
        expect(form!.action).toContain('/admin/massDelete');

        const formKey = form!.querySelector<HTMLInputElement>('input[name="form_key"]');
        expect(formKey?.value).toBe('secret-key');

        const ids = Array.from(
            form!.querySelectorAll<HTMLInputElement>('input[name="ids[]"]'),
        ).map((i) => i.value);
        expect(ids).toEqual(['11', '22']);

        expect(submitSpy).toHaveBeenCalledOnce();
        expect(g.confirmAction).toBeNull();
        submitSpy.mockRestore();
    });

    it('a namespaced mass action posts namespace and the placeholder filters param', () => {
        const g = createGrid({ formKey: 'fk' });
        g.selected = ['7'];
        g.confirmAction = {
            url: '/admin/catalog/product_action_attribute/edit',
            label: 'Update Attributes',
            field: 'selected',
            additional: [],
            values: {},
            namespace: 'product_listing',
        };

        const submitSpy = vi
            .spyOn(HTMLFormElement.prototype, 'submit')
            .mockImplementation(() => undefined);

        g.executeMassAction();

        const form = document.body.querySelector('form');
        expect(form!.querySelector<HTMLInputElement>('input[name="namespace"]')?.value)
            .toBe('product_listing');
        // Attribute\Edit copies the selection into the session only when a filters param is
        // present, so without this the action succeeds and does nothing (#311). `placeholder` is
        // what a stock unfiltered listing posts and matches no filter component.
        expect(form!.querySelector<HTMLInputElement>('input[name="filters[placeholder]"]')?.value)
            .toBe('true');
        expect(
            Array.from(form!.querySelectorAll<HTMLInputElement>('input[name="selected[]"]'))
                .map((i) => i.value),
        ).toEqual(['7']);

        submitSpy.mockRestore();
    });

    it('a mass action with no namespace posts neither namespace nor filters', () => {
        const g = createGrid({ formKey: 'fk' });
        g.selected = ['3'];
        g.confirmAction = {
            url: '/admin/newsletter/subscriber/massUnsubscribe',
            label: 'Unsubscribe',
            field: 'subscriber',
            additional: [],
            values: {},
        };

        const submitSpy = vi
            .spyOn(HTMLFormElement.prototype, 'submit')
            .mockImplementation(() => undefined);

        g.executeMassAction();

        const form = document.body.querySelector('form');
        expect(form!.querySelector('input[name="namespace"]')).toBeNull();
        // A legacy controller reads its own param and knows nothing about filters; sending one
        // would be noise on every POST that does not need it.
        expect(form!.querySelector('input[name="filters[placeholder]"]')).toBeNull();
        expect(form!.querySelector<HTMLInputElement>('input[name="subscriber[]"]')?.value).toBe('3');

        submitSpy.mockRestore();
    });

    it('select-all posts excluded=false and only the placeholder filter, dropping page ids', () => {
        // Even with a filter on the URL, matching mode never forwards it: the mode is only
        // reachable on an unfiltered grid (gated server-side), and forwarding a Nebula filter
        // key core cannot translate would silently widen the set past the counted total.
        const restoreHref = window.location.href;
        window.history.replaceState({}, '', '/admin/catalog/product/index?filters[status]=1&search=foo&page=1');

        const g = createGrid({ formKey: 'fk', totalCount: '4000' });
        g.$root = document.createElement('div');
        g.$root.innerHTML = '<table><tbody><tr><td><input type="checkbox" value="1"><input type="checkbox" value="2"></td></tr></tbody></table>';
        g.selected = ['1', '2'];
        g.selectAllMatching = true;
        g.confirmAction = {
            url: '/admin/catalog/product_action_attribute/edit',
            label: 'Update Attributes',
            field: 'selected',
            additional: [],
            values: {},
            namespace: 'product_listing',
        };

        const submitSpy = vi
            .spyOn(HTMLFormElement.prototype, 'submit')
            .mockImplementation(() => undefined);

        g.executeMassAction();

        const form = document.body.querySelector('form');
        expect(form!.querySelector<HTMLInputElement>('input[name="excluded"]')?.value).toBe('false');
        expect(form!.querySelector<HTMLInputElement>('input[name="filters[placeholder]"]')?.value)
            .toBe('true');
        // No URL filter or search is forwarded, and no page-scoped selected[] rides along.
        expect(form!.querySelector('input[name="filters[status]"]')).toBeNull();
        expect(form!.querySelector('input[name="search"]')).toBeNull();
        expect(form!.querySelectorAll('input[name="selected[]"]').length).toBe(0);
        expect(form!.querySelector<HTMLInputElement>('input[name="namespace"]')?.value)
            .toBe('product_listing');

        submitSpy.mockRestore();
        window.history.replaceState({}, '', restoreHref);
    });

    it('canSelectAllMatching needs the whole page selected and more rows in the collection', () => {
        document.body.innerHTML = `
            <div id="root">
              <table><tbody>
                <tr><td><input type="checkbox" value="1"></td></tr>
                <tr><td><input type="checkbox" value="2"></td></tr>
              </tbody></table>
            </div>`;
        const root = document.getElementById('root') as HTMLElement;

        const g = createGrid({ formKey: 'fk', totalCount: '4000' });
        g.$root = root;

        expect(g.canSelectAllMatching()).toBe(false);        // nothing selected
        g.selected = ['1'];
        expect(g.canSelectAllMatching()).toBe(false);        // page only half selected
        g.selected = ['1', '2'];
        expect(g.canSelectAllMatching()).toBe(true);         // full page, more in collection

        const small = createGrid({ formKey: 'fk', totalCount: '2' });
        small.$root = root;
        small.selected = ['1', '2'];
        expect(small.canSelectAllMatching()).toBe(false);    // page IS the whole collection
    });

    it('selectionCount is the whole collection once escalated, not the page', () => {
        // A full page and the page size are equal before escalating, which is what hid a
        // confirm modal that printed the page count over a 2047-row write.
        const g = createGrid({ formKey: 'fk', totalCount: '2047' });
        g.selected = Array.from({ length: 20 }, (_, i) => String(i + 1));
        expect(g.selectionCount()).toBe(20);

        g.selectMatching();
        expect(g.selectionCount()).toBe(2047);

        g.clearSelection();
        expect(g.selectionCount()).toBe(0);
    });

    it('toggling the header checkbox leaves select-all mode', () => {
        const g = createGrid({ formKey: 'fk', totalCount: '4000' });
        g.selectAllMatching = true;
        g.toggleSelectAll(false);
        expect(g.selectAllMatching).toBe(false);
    });

    it('executeMassAction is a no-op when no confirmAction is set', () => {
        const g = createGrid({ formKey: 'fk' });
        g.executeMassAction();
        expect(document.body.querySelector('form')).toBeNull();
    });

    it('postRowAction submits a form-key POST to the action url', async () => {
        const g = createGrid({ formKey: 'secret-key' });
        const submitSpy = vi
            .spyOn(HTMLFormElement.prototype, 'submit')
            .mockImplementation(() => undefined);

        await g.postRowAction('/admin/order_status/unassign/status/fraud/state/processing');

        const form = document.body.querySelector('form');
        expect(form).not.toBeNull();
        expect(form!.method.toLowerCase()).toBe('post');
        expect(form!.action).toContain('/admin/order_status/unassign/status/fraud/state/processing');
        expect(
            form!.querySelector<HTMLInputElement>('input[name="form_key"]')?.value,
        ).toBe('secret-key');
        expect(submitSpy).toHaveBeenCalledOnce();
        submitSpy.mockRestore();
    });

    /**
     * The admin's own dialog, not `window.confirm` — #90. It is a promise, so these
     * await; the behaviour either side of it is unchanged.
     */
    it('postRowAction does not submit when the confirm is declined', async () => {
        const g = createGrid({ formKey: 'fk' });
        const submitSpy = vi
            .spyOn(HTMLFormElement.prototype, 'submit')
            .mockImplementation(() => undefined);
        const confirmSpy = vi.fn().mockResolvedValue(false);
        window.Nebula = { ...(window.Nebula ?? {}), confirm: confirmSpy };

        await g.postRowAction('/admin/unassign', 'Are you sure?');

        expect(confirmSpy).toHaveBeenCalledOnce();
        expect(submitSpy).not.toHaveBeenCalled();
        expect(document.body.querySelector('form')).toBeNull();
        submitSpy.mockRestore();
    });

    it('postRowAction submits when the confirm is accepted', async () => {
        const g = createGrid({ formKey: 'fk' });
        const submitSpy = vi
            .spyOn(HTMLFormElement.prototype, 'submit')
            .mockImplementation(() => undefined);
        const confirmSpy = vi.fn().mockResolvedValue(true);
        window.Nebula = { ...(window.Nebula ?? {}), confirm: confirmSpy };

        await g.postRowAction('/admin/unassign', 'Are you sure?');

        expect(confirmSpy).toHaveBeenCalledOnce();
        expect(submitSpy).toHaveBeenCalledOnce();
        submitSpy.mockRestore();
    });

    /**
     * A GET row action that asks: the anchor's default is always prevented, so the
     * navigation has to happen here on resolve or not at all.
     */
    it('confirmRowAction navigates only when accepted', async () => {
        const g = createGrid({ formKey: 'fk' });
        const navSpy = vi.spyOn(g, 'navigate').mockImplementation(() => undefined);

        window.Nebula = { ...(window.Nebula ?? {}), confirm: vi.fn().mockResolvedValue(false) };
        await g.confirmRowAction('/admin/delete/1', 'Sure?');
        expect(navSpy).not.toHaveBeenCalled();

        window.Nebula = { ...(window.Nebula ?? {}), confirm: vi.fn().mockResolvedValue(true) };
        await g.confirmRowAction('/admin/delete/1', 'Sure?');
        expect(navSpy).toHaveBeenCalledWith('/admin/delete/1');
        navSpy.mockRestore();
    });

    it('row action confirms label the button with the action, not Delete', async () => {
        const g = createGrid({ formKey: 'fk' });
        const submitSpy = vi
            .spyOn(HTMLFormElement.prototype, 'submit')
            .mockImplementation(() => undefined);
        vi.spyOn(g, 'navigate').mockImplementation(() => undefined);
        const confirmSpy = vi.fn().mockResolvedValue(false);
        window.Nebula = { ...(window.Nebula ?? {}), confirm: confirmSpy };

        await g.postRowAction('/admin/cancel', 'Sure?', 'Cancel');
        await g.confirmRowAction('/admin/remove/1', 'Sure?', 'Remove');

        expect(confirmSpy.mock.calls[0]![0]).toMatchObject({ confirmText: 'Cancel' });
        expect(confirmSpy.mock.calls[0]![0]).toMatchObject({ cancelText: 'Go back' });
        expect(confirmSpy.mock.calls[1]![0]).toMatchObject({ confirmText: 'Remove' });
        expect(confirmSpy.mock.calls[1]![0]).not.toHaveProperty('cancelText');
        submitSpy.mockRestore();
    });

    it('navigateRow navigates on a plain-cell click', () => {
        const g = createGrid({ formKey: 'fk' });
        const navSpy = vi.spyOn(g, 'navigate').mockImplementation(() => undefined);
        const cell = document.createElement('td');

        g.navigateRow({ target: cell } as unknown as MouseEvent, '/admin/sales/order_create/index/customer_id/13');

        expect(navSpy).toHaveBeenCalledWith('/admin/sales/order_create/index/customer_id/13');
        navSpy.mockRestore();
    });

    it('navigateRow ignores clicks on interactive elements (button, link, checkbox)', () => {
        const g = createGrid({ formKey: 'fk' });
        const navSpy = vi.spyOn(g, 'navigate').mockImplementation(() => undefined);

        for (const tag of ['button', 'a', 'input']) {
            const el = document.createElement(tag);
            g.navigateRow({ target: el } as unknown as MouseEvent, '/admin/customer/1');
        }

        expect(navSpy).not.toHaveBeenCalled();
        navSpy.mockRestore();
    });

    it('navigateRow does nothing without a url', () => {
        const g = createGrid({ formKey: 'fk' });
        const navSpy = vi.spyOn(g, 'navigate').mockImplementation(() => undefined);

        g.navigateRow({ target: document.createElement('td') } as unknown as MouseEvent, '');

        expect(navSpy).not.toHaveBeenCalled();
        navSpy.mockRestore();
    });

    describe('selectRow', () => {
        function mount(): { g: ReturnType<typeof createGrid>; root: HTMLElement; row: HTMLElement; seen: CustomEvent[] } {
            const g = createGrid({ formKey: 'fk', gridId: 'customer_listing' });
            const root = document.createElement('div');
            root.className = 'nebula-grid';
            const row = document.createElement('tr');
            root.appendChild(row);
            document.body.appendChild(root);
            const seen: CustomEvent[] = [];
            root.addEventListener('nebula:grid-row-select', (e) => seen.push(e as CustomEvent));

            return { g, root, row, seen };
        }

        function fire(row: HTMLElement, event: Event, target: HTMLElement = row): Event {
            Object.defineProperty(event, 'currentTarget', { value: row });
            Object.defineProperty(event, 'target', { value: target });

            return event;
        }

        afterEach(() => {
            document.body.innerHTML = '';
        });

        it('dispatches nebula:grid-row-select with the grid id, the id and the row, and marks it selected', () => {
            const { g, row, seen } = mount();

            g.selectRow(fire(row, new MouseEvent('click')) as MouseEvent, '42');

            expect(seen).toHaveLength(1);
            expect(seen[0]?.detail).toEqual({ gridId: 'customer_listing', id: '42', row });
            expect(g.selectedRowId).toBe('42');
        });

        it('leaves the selection alone when a listener cancels the event', () => {
            const { g, root, row } = mount();
            root.addEventListener('nebula:grid-row-select', (e) => e.preventDefault());

            g.selectRow(fire(row, new MouseEvent('click', { cancelable: true })) as MouseEvent, '42');

            expect(g.selectedRowId).toBe('');
        });

        it('ignores modifier clicks and clicks on controls inside the row', () => {
            const { g, row, seen } = mount();
            const link = document.createElement('a');
            row.appendChild(link);

            g.selectRow(fire(row, new MouseEvent('click', { ctrlKey: true })) as MouseEvent, '1');
            g.selectRow(fire(row, new MouseEvent('click', { shiftKey: true })) as MouseEvent, '1');
            g.selectRow(fire(row, new MouseEvent('click'), link) as MouseEvent, '1');

            expect(seen).toHaveLength(0);
            expect(g.selectedRowId).toBe('');
        });

        it('selects with Enter and Space on the row itself', () => {
            const { g, row, seen } = mount();

            g.selectRow(fire(row, new KeyboardEvent('keydown', { key: 'Enter', cancelable: true })) as KeyboardEvent, '5');
            g.selectRow(fire(row, new KeyboardEvent('keydown', { key: ' ', cancelable: true })) as KeyboardEvent, '6');

            expect(seen.map((e) => e.detail.id)).toEqual(['5', '6']);
        });

        it('does not select when a key press comes from a control inside the row', () => {
            const { g, row, seen } = mount();
            const input = document.createElement('input');
            row.appendChild(input);

            g.selectRow(fire(row, new KeyboardEvent('keydown', { key: ' ' }), input) as KeyboardEvent, '5');

            expect(seen).toHaveLength(0);
        });

        it('does nothing without an id', () => {
            const { g, row, seen } = mount();

            g.selectRow(fire(row, new MouseEvent('click')) as MouseEvent, '');

            expect(seen).toHaveLength(0);
        });
    });

    it('applyAllFilters rewrites URL search params', () => {
        const originalHref = window.location.href;
        // happy-dom allows assigning `location.href` to swap URL.
        window.history.pushState({}, '', '/admin/grid?filters[existing]=x&page=4');

        const { hrefCapture, restore } = captureLocationHrefAssignments();

        const g = createGrid({ filters: '{"status":"enabled"}', formKey: 'fk' });
        g.applyAllFilters();

        expect(hrefCapture.length).toBe(1);
        const newUrl = new URL(hrefCapture[0] ?? '', 'http://localhost');
        expect(newUrl.searchParams.get('filters[status]')).toBe('enabled');
        expect(newUrl.searchParams.has('filters[existing]')).toBe(false);
        expect(newUrl.searchParams.get('page')).toBe('1');
        expect(newUrl.searchParams.get('nvViewApplied')).toBe('1');

        restore();
        window.history.replaceState({}, '', originalHref);
    });

    it('applyAllFilters stamps the marker even when clearing every filter — the escape hatch', () => {
        const originalHref = window.location.href;
        // A grid that arrived pre-filtered (e.g. seeded from a default view);
        // the user clears the field and re-applies with nothing pending.
        window.history.pushState({}, '', '/admin/grid?filters[status]=enabled&page=3');

        const { hrefCapture, restore } = captureLocationHrefAssignments();

        const g = createGrid({ formKey: 'fk' });
        g.applyAllFilters();

        expect(hrefCapture.length).toBe(1);
        const newUrl = new URL(hrefCapture[0] ?? '', 'http://localhost');
        expect(newUrl.searchParams.has('filters[status]')).toBe(false);
        expect(newUrl.searchParams.get('nvViewApplied')).toBe('1');

        restore();
        window.history.replaceState({}, '', originalHref);
    });

    // --- Saved views ---------------------------------------------------------

    it('parses saved views and defaultViewId from the config JSON', () => {
        const savedViews: SavedView[] = [
            { view_id: 1, name: 'Open orders', is_default: true, config: '{"filters":{"status":"processing"}}' },
            { view_id: 2, name: 'All', is_default: false, config: '{}' },
        ];
        const g = createGrid({
            formKey: 'fk',
            savedViews: JSON.stringify(savedViews),
            defaultViewId: '1',
        });
        expect(g.views).toEqual(savedViews);
        expect(g.defaultViewId).toBe(1);
    });

    it('defaults views to [] and defaultViewId to null when config omits them', () => {
        const g = createGrid({ formKey: 'fk' });
        expect(g.views).toEqual([]);
        expect(g.defaultViewId).toBeNull();
    });

    it('falls back to an empty views array on malformed savedViews JSON', () => {
        const g = createGrid({ formKey: 'fk', savedViews: '{not json' });
        expect(g.views).toEqual([]);
    });

    it('applyView writes hiddenColumns to localStorage and navigates with the view filters/sort/pageSize', () => {
        const g = createGrid({ formKey: 'fk', gridId: 'orders' });
        const navigateSpy = vi.spyOn(g, 'navigate').mockImplementation(() => undefined);

        const view: SavedView = {
            view_id: 7,
            name: 'My View',
            is_default: false,
            config: JSON.stringify({
                filters: { status: 'processing' },
                sort: { field: 'created_at', direction: 'desc' },
                pageSize: 50,
                hiddenColumns: ['sku', 'weight'],
            }),
        };

        g.applyView(view);

        expect(g.hiddenColumns).toEqual(['sku', 'weight']);
        expect(window.localStorage.getItem('nebula.grid.orders.hiddenCols')).toBe(
            JSON.stringify(['sku', 'weight']),
        );

        expect(navigateSpy).toHaveBeenCalledOnce();
        const calledUrl = (navigateSpy.mock.calls[0] ?? [])[0] as string | undefined;
        const url = new URL(calledUrl ?? '', 'http://localhost');
        expect(url.searchParams.get('filters[status]')).toBe('processing');
        expect(url.searchParams.get('sort')).toBe('created_at');
        // Direction rides 'dir' — the param the server's getSortDir() reads, not sortDir.
        expect(url.searchParams.get('dir')).toBe('desc');
        expect(url.searchParams.get('sortDir')).toBeNull();
        expect(url.searchParams.get('pageSize')).toBe('50');
        expect(url.searchParams.get('nvViewApplied')).toBe('1');

        navigateSpy.mockRestore();
    });

    it('applyView tolerates malformed view config JSON (empty hiddenColumns, bare navigate) and still stamps the marker', () => {
        const g = createGrid({ formKey: 'fk', gridId: 'orders' });
        const navigateSpy = vi.spyOn(g, 'navigate').mockImplementation(() => undefined);

        g.applyView({ view_id: 1, name: 'Broken', is_default: false, config: '{not json' });

        expect(g.hiddenColumns).toEqual([]);
        expect(navigateSpy).toHaveBeenCalledOnce();
        // A filter-less/config-less view is the other escape-hatch trigger:
        // the resulting URL carries no filters at all, so the marker is what
        // stops the server from re-seeding the default view.
        const calledUrl = (navigateSpy.mock.calls[0] ?? [])[0] as string | undefined;
        const url = new URL(calledUrl ?? '', 'http://localhost');
        expect(url.searchParams.get('nvViewApplied')).toBe('1');

        navigateSpy.mockRestore();
    });

    it("saveView posts form-encoded form_key/grid_id/name/config and sets views from the response", async () => {
        const originalHref = window.location.href;
        window.history.pushState({}, '', '/admin/sales/order/index/?sort=created_at&dir=desc&pageSize=25');

        const g = createGrid({
            filters: '{"status":"enabled"}',
            formKey: 'fk',
            gridId: 'orders',
        });
        g.hiddenColumns = ['sku'];

        const responseViews: SavedView[] = [{ view_id: 9, name: 'X', is_default: false, config: '{}' }];
        const fetchMock = vi.fn().mockResolvedValue({
            json: () => Promise.resolve({ ok: true, views: responseViews }),
        });
        vi.stubGlobal('fetch', fetchMock);

        await g.saveView('X');

        expect(fetchMock).toHaveBeenCalledOnce();
        const [url, init] = fetchMock.mock.calls[0] as unknown as [string, RequestInit];
        expect(url).toBe('nebula/gridView/save');
        expect(init.method).toBe('POST');

        const body = init.body as URLSearchParams;
        expect(body.get('form_key')).toBe('fk');
        expect(body.get('grid_id')).toBe('orders');
        expect(body.get('name')).toBe('X');

        const cfg: unknown = JSON.parse(body.get('config') ?? '{}');
        expect(cfg).toEqual({
            filters: { status: 'enabled' },
            sort: { field: 'created_at', direction: 'desc' },
            pageSize: 25,
            hiddenColumns: ['sku'],
        });

        expect(g.views).toEqual(responseViews);

        vi.unstubAllGlobals();
        window.history.replaceState({}, '', originalHref);
    });

    it('surfaces a toast and leaves views untouched when the server responds with ok:false', async () => {
        const g = createGrid({ formKey: 'fk', gridId: 'orders' });
        const stale: SavedView[] = [{ view_id: 3, name: 'Stale', is_default: false, config: '{}' }];
        g.views = stale;

        const fetchMock = vi.fn().mockResolvedValue({
            json: () => Promise.resolve({ ok: false, error: 'View not found.' }),
        });
        vi.stubGlobal('fetch', fetchMock);
        const toastSpy = vi.fn();
        window.nebulaToast = toastSpy;

        await g.deleteView(3);

        expect(toastSpy).toHaveBeenCalledWith('error', 'View not found.');
        expect(g.views).toEqual(stale);

        vi.unstubAllGlobals();
        delete window.nebulaToast;
    });

    it('setDefaultView posts grid_id/view_id to the setDefault endpoint and updates views', async () => {
        const g = createGrid({
            formKey: 'fk',
            gridId: 'orders',
            setDefaultViewUrl: '/admin/nebula/gridView/setDefault',
        });
        const responseViews: SavedView[] = [{ view_id: 5, name: 'A', is_default: true, config: '{}' }];
        const fetchMock = vi.fn().mockResolvedValue({
            json: () => Promise.resolve({ ok: true, views: responseViews }),
        });
        vi.stubGlobal('fetch', fetchMock);

        await g.setDefaultView(5);

        const [url, init] = fetchMock.mock.calls[0] as unknown as [string, RequestInit];
        expect(url).toBe('/admin/nebula/gridView/setDefault');
        const body = init.body as URLSearchParams;
        expect(body.get('view_id')).toBe('5');
        expect(body.get('grid_id')).toBe('orders');
        expect(g.views).toEqual(responseViews);

        vi.unstubAllGlobals();
    });

    it("renameView reuses the view's existing config and posts the new name to the save endpoint", async () => {
        const g = createGrid({ formKey: 'fk', gridId: 'orders' });
        g.views = [{ view_id: 4, name: 'Old name', is_default: false, config: '{"pageSize":10}' }];

        const fetchMock = vi.fn().mockResolvedValue({
            json: () => Promise.resolve({
                ok: true,
                views: [{ view_id: 4, name: 'New name', is_default: false, config: '{"pageSize":10}' }],
            }),
        });
        vi.stubGlobal('fetch', fetchMock);

        await g.renameView(4, 'New name');

        const [url, init] = fetchMock.mock.calls[0] as unknown as [string, RequestInit];
        expect(url).toBe('nebula/gridView/save');
        const body = init.body as URLSearchParams;
        expect(body.get('view_id')).toBe('4');
        expect(body.get('name')).toBe('New name');
        expect(body.get('config')).toBe('{"pageSize":10}');
        expect(g.views[0]?.name).toBe('New name');

        vi.unstubAllGlobals();
    });

    // A column pinned with `hideable: false` carries the only copy of its own
    // filter: filters.phtml puts the same data-col on the filter cell, and
    // applyColumnVisibility hides every element carrying it. The block keeps
    // the pin out of the picker and out of hide-all, but neither of the two
    // paths that fill hiddenColumns from stored state consulted it.
    it('refuses to hide a pinned column that stored state asks to hide', () => {
        window.localStorage.setItem(
            'nebula.grid.products.hiddenCols',
            JSON.stringify(['sku', 'category_id']),
        );
        const g = createGrid({
            formKey: 'fk',
            gridId: 'products',
            hideableColumns: JSON.stringify(['sku', 'price']),
        });
        expect(g.hiddenColumns).toEqual(['sku']);
    });

    it('refuses to hide a pinned column that a saved view asks to hide', () => {
        const g = createGrid({
            formKey: 'fk',
            gridId: 'products',
            hideableColumns: JSON.stringify(['sku', 'price']),
        });
        vi.spyOn(g, 'navigate').mockImplementation(() => undefined);

        g.applyView({
            view_id: 1,
            name: 'Everything off',
            is_default: false,
            config: JSON.stringify({ hiddenColumns: ['sku', 'category_id'] }),
        });

        expect(g.hiddenColumns).toEqual(['sku']);
        expect(window.localStorage.getItem('nebula.grid.products.hiddenCols')).toBe(
            JSON.stringify(['sku']),
        );
    });

    // Losing the pin is a visible column too many. Discarding every stored
    // choice because one attribute failed to parse is a grid the admin has to
    // set up again, so the malformed case keeps the choices.
    it('keeps stored column choices when the hideable set cannot be read', () => {
        window.localStorage.setItem('nebula.grid.products.hiddenCols', JSON.stringify(['sku']));
        const g = createGrid({ formKey: 'fk', gridId: 'products', hideableColumns: '[bad' });
        expect(g.hiddenColumns).toEqual(['sku']);
    });
});


describe('whole-collection selection changes', () => {
    it('submits only checked products after an individual row is deselected', () => {
        document.body.innerHTML = '';
        const grid = createGrid({ formKey: 'fk', totalCount: '4000' });
        grid.$root = document.createElement('div');
        grid.$root.innerHTML = '<table><tbody><tr><td><input type="checkbox" value="1"><input type="checkbox" value="2"></td></tr></tbody></table>';
        grid.selected = ['1', '2'];
        grid.selectMatching();
        grid.selected = ['1'];
        const submit = vi.spyOn(HTMLFormElement.prototype, 'submit').mockImplementation(() => undefined);
        try {
            grid.submitMassAction('/admin/catalog/product/massDelete', 'selected', {}, 'product_listing');
            const form = document.querySelector('form')!;
            expect(form.querySelector('input[name="excluded"]')).toBeNull();
            expect([...form.querySelectorAll<HTMLInputElement>('input[name="selected[]"]')].map(i => i.value))
                .toEqual(['1']);
            expect(grid.selectAllMatching).toBe(false);
        } finally {
            submit.mockRestore();
        }
    });
});

describe('mass actions that answer with a file', () => {
    let submit: ReturnType<typeof vi.spyOn>;
    let posted: Record<string, string[]>;

    beforeEach(() => {
        document.body.innerHTML = '';
        posted = {};
        submit = vi.spyOn(HTMLFormElement.prototype, 'submit').mockImplementation(function (this: HTMLFormElement) {
            this.querySelectorAll('input').forEach((input) => {
                (posted[input.name] ??= []).push(input.value);
            });
        });
    });

    afterEach(() => {
        submit.mockRestore();
    });

    it('submits at once, leaves the page usable and keeps the selection', () => {
        const grid = createGrid({ formKey: 'fk' });
        grid.selected = ['4', '5'];

        grid.confirmMassAction('/admin/print', 'Print', 'selected', [], 'sales_order_grid', '', true);

        expect(grid.confirmAction).toBeNull();
        expect(posted['selected[]']).toEqual(['4', '5']);
        expect(posted.namespace).toEqual(['sales_order_grid']);
        expect(grid.loading).toBe(false);
        expect(grid.selected).toEqual(['4', '5']);
        expect(document.querySelector('form')).toBeNull();
    });

    it('still asks when the definition declares a confirm message', () => {
        const grid = createGrid({ formKey: 'fk' });
        grid.selected = ['4'];

        grid.confirmMassAction('/admin/print', 'Print', 'selected', [], '', 'Print now?', true);
        expect(submit).not.toHaveBeenCalled();

        grid.executeMassAction();
        expect(submit).toHaveBeenCalledOnce();
        expect(grid.loading).toBe(false);
    });

    it('keeps asking and keeps the loading state for every other action', () => {
        const grid = createGrid({ formKey: 'fk' });
        grid.selected = ['4'];

        grid.confirmMassAction('/admin/massDelete', 'Delete', 'ids', [], '', '', false);
        expect(submit).not.toHaveBeenCalled();

        grid.executeMassAction();
        expect(submit).toHaveBeenCalledOnce();
        expect(grid.loading).toBe(true);
    });
});

describe('warnOnRaggedTable', () => {
    afterEach(() => vi.restoreAllMocks());

    /** Built node by node rather than from an HTML string: happy-dom's table
     *  parsing differs from a browser's, and this function's job is counting
     *  cells, not exercising a parser. */
    function table(rows: number[], colspanRows: number[] = []): HTMLElement {
        const root = document.createElement('div');
        const el = document.createElement('table');
        rows.forEach((cells, i) => {
            const tr = document.createElement('tr');
            for (let c = 0; c < cells; c += 1) {
                const td = document.createElement('td');
                if (colspanRows.includes(i)) td.setAttribute('colspan', '9');
                tr.appendChild(td);
            }
            el.appendChild(tr);
        });
        root.appendChild(el);
        return root;
    }

    it('says nothing when every row has the same cell count', () => {
        const spy = vi.spyOn(console, 'error').mockImplementation(() => {});

        warnOnRaggedTable(table([3, 3, 3]));

        expect(spy).not.toHaveBeenCalled();
    });

    /**
     * The bug this exists for: a column added to the header and body but not
     * the filter row renders fine and breaks the column widths silently.
     */
    it('names the mismatch when one row is short', () => {
        const spy = vi.spyOn(console, 'error').mockImplementation(() => {});

        warnOnRaggedTable(table([3, 3, 2]));

        expect(spy).toHaveBeenCalledOnce();
        expect(String(spy.mock.calls[0]?.[0])).toContain('rows disagree on cell count');
    });

    it('does not count a full-width empty-state row as a mismatch', () => {
        const spy = vi.spyOn(console, 'error').mockImplementation(() => {});

        warnOnRaggedTable(table([2, 2, 1], [2]));

        expect(spy).not.toHaveBeenCalled();
    });

    it('is a no-op when the grid has no table', () => {
        expect(() => warnOnRaggedTable(document.createElement('div'))).not.toThrow();
        expect(() => warnOnRaggedTable(undefined)).not.toThrow();
    });
});
