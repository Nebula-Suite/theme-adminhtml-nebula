import { beforeEach, describe, expect, it, vi } from 'vitest';
import {
    createMerchandiser,
    redistribute,
    type MerchandiserConfig,
    type MerchandiserRow,
} from '../components/catalog/merchandiser';

/**
 * The merchandiser grid, client half.
 *
 * The cases that carry weight are all about the same rule: a product is removed
 * only when the person removed it. Everything else here exists to stop a drag
 * on page 3 from silently rewriting pages 1 and 2.
 */

function row(id: number, position: number, overrides: Partial<MerchandiserRow> = {}): MerchandiserRow {
    return {
        id,
        sku: `SKU-${id}`,
        name: `Product ${id}`,
        price: 10,
        thumbnail: '',
        position,
        status: 1,
        visibility: 4,
        qty: 5,
        in_stock: true,
        ...overrides,
    };
}

function config(items: MerchandiserRow[], overrides: Partial<MerchandiserConfig> = {}): MerchandiserConfig {
    return {
        categoryId: 8,
        storeId: 0,
        formKey: 'fk',
        urls: {
            page: '/admin/nebula/merchandiser/page',
            search: '/admin/nebula/merchandiser/search',
            save: '/admin/nebula/merchandiser/save',
            bulk: '/admin/nebula/merchandiser/bulk',
            preferences: '/admin/nebula/merchandiser/preferences',
        },
        items,
        total: items.length,
        page: 1,
        preferences: {
            grid_columns: 4,
            page_size: 24,
            search_min_query_length: 3,
            add_to_top: true,
            search_include_assigned: true,
            search_include_disabled: false,
            search_include_invisible: false,
        },
        limits: {
            search_min_query_length: 3,
            search_include_assigned: true,
            search_include_disabled: false,
            search_include_invisible: false,
        },
        strategies: { manual: 'Manual' },
        ...overrides,
    };
}

function merchandiser(items: MerchandiserRow[], overrides: Partial<MerchandiserConfig> = {}) {
    const m = createMerchandiser(config(items, overrides));
    m.snapshotBaseline();

    return m;
}

beforeEach(() => {
    vi.restoreAllMocks();
});

describe('redistribute', () => {
    it('hands the page its own positions back in the new order', () => {
        const result = redistribute([row(3, 30), row(1, 10), row(2, 20)], [10, 20, 30]);

        expect(result.map((r) => [r.id, r.position])).toEqual([
            [3, 10],
            [1, 20],
            [2, 30],
        ]);
    });

    it('keeps a negative band where it is rather than tidying it', () => {
        const result = redistribute([row(2, 0), row(1, -339)], [-339, 0]);

        expect(result.map((r) => r.position)).toEqual([-339, 0]);
    });

    /**
     * The bug the end-to-end suite found. Magento lets products share a
     * position — category 8 of the Luma sample data has twelve products on
     * position 0 — and a band with ties cannot express an order: the server
     * re-reads by `(position, product_id)` and the dropped card moves.
     */
    it('pushes tied positions apart, because ties cannot express an order', () => {
        const result = redistribute([row(3, 0), row(1, 0), row(2, 0)], [0, 0, 0]);

        expect(result.map((r) => r.position)).toEqual([0, 1, 2]);
        expect(result.map((r) => r.id)).toEqual([3, 1, 2]);
    });

    it('separates ties by the minimum that makes the sequence strict', () => {
        const result = redistribute(
            [row(1, 0), row(2, 0), row(3, 0), row(4, 5)],
            [0, 0, 0, 5],
        );

        // The band still starts at 0 and still ends at 5: only the ties moved.
        expect(result.map((r) => r.position)).toEqual([0, 1, 2, 5]);
    });
});

describe('reordering', () => {
    it('a drag rewrites only the positions this page already owned', () => {
        const m = merchandiser([row(1, 10), row(2, 20), row(3, 30)]);

        m.onDragEnd(2, 0);

        expect(m.items.map((i) => i.id)).toEqual([3, 1, 2]);
        expect(m.items.map((i) => i.position)).toEqual([10, 20, 30]);
        expect(m.diff().removed).toEqual([]);
    });

    it('only the products that actually moved are in the diff', () => {
        const m = merchandiser([row(1, 10), row(2, 20), row(3, 30)]);

        m.onDragEnd(0, 1);

        // 1 and 2 swap; 3 keeps position 30 and must not be posted.
        expect(Object.keys(m.diff().moved).sort()).toEqual(['1', '2']);
    });

    it('a drag that lands where it started changes nothing', () => {
        const m = merchandiser([row(1, 10), row(2, 20)]);

        m.onDragEnd(1, 1);

        expect(m.dirty).toBe(false);
        expect(m.undoStack).toHaveLength(0);
    });

    it('nudging past either end is refused rather than wrapping', () => {
        const m = merchandiser([row(1, 10), row(2, 20)]);

        m.nudge(0, -1);
        m.nudge(1, 1);

        expect(m.items.map((i) => i.id)).toEqual([1, 2]);
        expect(m.dirty).toBe(false);
    });

    it('typing a rank moves the card to that rank, clamped to the page', () => {
        const m = merchandiser([row(1, 10), row(2, 20), row(3, 30)]);

        m.setRank(0, 3);
        expect(m.items.map((i) => i.id)).toEqual([2, 3, 1]);

        m.setRank(2, 999);
        expect(m.items.map((i) => i.id)).toEqual([2, 3, 1]);

        m.setRank(2, 'nonsense');
        expect(m.items.map((i) => i.id)).toEqual([1, 2, 3]);
    });
});

describe('membership', () => {
    it('removing a product names it in removed and nothing else', () => {
        const m = merchandiser([row(1, 10), row(2, 20), row(3, 30)]);

        m.removeProduct(2);

        const diff = m.diff();
        expect(diff.removed).toEqual([2]);
        expect(m.items.map((i) => i.id)).toEqual([1, 3]);
    });

    /**
     * The whole reason this component exists: leaving the page, filtering, or
     * paging must never turn an absent product into a deleted one.
     */
    it('products that are simply not on this page are never in the diff', () => {
        const m = merchandiser([row(1, 10), row(2, 20)], { total: 347 });

        m.onDragEnd(0, 1);
        m.removeProduct(2);

        const diff = m.diff();
        expect(diff.removed).toEqual([2]);
        expect(Object.keys(diff.moved).concat(Object.keys(diff.added))).not.toContain('3');
    });

    it('adding then removing a product asks the server for neither', () => {
        const m = merchandiser([row(1, 10)]);

        m.addProduct(row(9, 0));
        m.removeProduct(9);

        const diff = m.diff();
        expect(diff.added).toEqual({});
        expect(diff.removed).toEqual([]);
        expect(m.dirty).toBe(false);
    });

    it('re-adding a removed product cancels the removal', () => {
        const m = merchandiser([row(1, 10), row(2, 20)]);

        m.removeProduct(2);
        m.addProduct(row(2, 20));

        expect(m.diff().removed).toEqual([]);
    });

    it('adding to the top places the product before everything on the page', () => {
        const m = merchandiser([row(1, 10), row(2, 20)]);

        m.addProduct(row(9, 0));

        expect(m.items[0]?.id).toBe(9);
        expect(m.items[0]!.position).toBeLessThan(10);
        expect(m.total).toBe(3);
    });

    it('adding to the bottom places the product after everything on the page', () => {
        const m = merchandiser([row(1, 10), row(2, 20)], {
            preferences: { ...config([]).preferences, add_to_top: false },
        });

        m.addProduct(row(9, 0));

        expect(m.items[m.items.length - 1]?.id).toBe(9);
    });

    it('adding a product that is already here is refused and announced', () => {
        const m = merchandiser([row(1, 10)]);

        m.addProduct(row(1, 10));

        expect(m.items).toHaveLength(1);
        expect(m.announcement).toContain('already');
    });
});

describe('undo', () => {
    it('undo and redo walk back and forward through the order', () => {
        const m = merchandiser([row(1, 10), row(2, 20), row(3, 30)]);

        m.onDragEnd(0, 2);
        expect(m.items.map((i) => i.id)).toEqual([2, 3, 1]);

        m.undo();
        expect(m.items.map((i) => i.id)).toEqual([1, 2, 3]);

        m.redo();
        expect(m.items.map((i) => i.id)).toEqual([2, 3, 1]);
    });

    it('undo restores a removal, so a mis-click is recoverable', () => {
        const m = merchandiser([row(1, 10), row(2, 20)]);

        m.removeProduct(2);
        m.undo();

        expect(m.items.map((i) => i.id)).toEqual([1, 2]);
        expect(m.diff().removed).toEqual([]);
    });

    it('a new change clears the redo branch', () => {
        const m = merchandiser([row(1, 10), row(2, 20), row(3, 30)]);

        m.onDragEnd(0, 1);
        m.undo();
        m.onDragEnd(1, 2);

        expect(m.redoStack).toHaveLength(0);
    });
});

describe('saving', () => {
    it('re-renders from the rows the server read back, not from local state', async () => {
        const m = merchandiser([row(1, 10), row(2, 20)]);
        m.onDragEnd(0, 1);

        vi.spyOn(globalThis, 'fetch').mockResolvedValue({
            ok: true,
            json: async () => ({
                success: true,
                written: { written: 2, removed: 0, total: 2 },
                // The database says something different from what we posted.
                rows: { items: [row(2, 1), row(1, 2)], total: 2, page: 1, pageSize: 24 },
            }),
        } as unknown as Response);

        await m.save();

        expect(m.items.map((i) => i.position)).toEqual([1, 2]);
        expect(m.dirty).toBe(false);
    });

    it('a rejected save keeps the changes and shows the reason', async () => {
        const m = merchandiser([row(1, 10), row(2, 20)]);
        m.onDragEnd(0, 1);

        vi.spyOn(globalThis, 'fetch').mockResolvedValue({
            ok: true,
            json: async () => ({ success: false, message: 'Nope.' }),
        } as unknown as Response);

        await m.save();

        expect(m.message).toBe('Nope.');
        expect(m.dirty).toBe(true);
    });

    it('a clean grid does not post at all', async () => {
        const m = merchandiser([row(1, 10)]);
        const fetchSpy = vi.spyOn(globalThis, 'fetch');

        await m.save();

        expect(fetchSpy).not.toHaveBeenCalled();
    });

    /**
     * Magento reads the form key with `getParam`, which cannot see a JSON body.
     * A form key in the payload is a form key Magento never finds, and every
     * write is CSRF-rejected before the controller runs. Found by the E2E run,
     * pinned here so it cannot come back.
     */
    it('every write carries the form key where Magento can actually see it', async () => {
        const m = merchandiser([row(1, 10), row(2, 20)]);
        m.onDragEnd(0, 1);

        const fetchSpy = vi.spyOn(globalThis, 'fetch').mockResolvedValue({
            ok: true,
            json: async () => ({ success: true, rows: { items: [], total: 2, page: 1 } }),
        } as unknown as Response);

        await m.save();

        const url = new URL(String(fetchSpy.mock.calls[0]?.[0]), 'https://example.test');
        expect(url.searchParams.get('form_key')).toBe('fk');
    });

    it('the posted body carries the diff and nothing resembling a full list', async () => {
        const m = merchandiser([row(1, 10), row(2, 20), row(3, 30)]);
        m.removeProduct(3);

        const fetchSpy = vi.spyOn(globalThis, 'fetch').mockResolvedValue({
            ok: true,
            json: async () => ({ success: true, rows: { items: [], total: 2, page: 1 } }),
        } as unknown as Response);

        await m.save();

        const body = JSON.parse((fetchSpy.mock.calls[0]?.[1] as RequestInit).body as string);
        expect(body.removed).toEqual([3]);
        expect(body.moved).toEqual({});
        expect(body).not.toHaveProperty('items');
        expect(body).not.toHaveProperty('category_products');
    });
});

describe('move to position', () => {
    function post() {
        return vi.spyOn(globalThis, 'fetch').mockResolvedValue({
            ok: true,
            json: async () => ({ success: true, rows: { items: [row(2, 5)], total: 60, page: 2 } }),
        } as unknown as Response);
    }

    it('sends a rank in the whole category, not a position or a list', async () => {
        const m = merchandiser([row(1, 25), row(2, 26)], { total: 60, page: 2 });
        const fetchSpy = post();

        m.moveTarget = m.items[1] ?? null;
        m.moveRank = '3';
        await m.confirmMove();

        const body = JSON.parse((fetchSpy.mock.calls[0]?.[1] as RequestInit).body as string);
        expect(body.move).toEqual({ 2: 3 });
        expect(body).not.toHaveProperty('moved');
        expect(body.removed).toBeUndefined();
        expect(m.page).toBe(2);
        expect(m.items.map((i) => i.id)).toEqual([2]);
    });

    it('treats a rank beyond the category as the last place', async () => {
        const m = merchandiser([row(1, 1)], { total: 60 });
        const fetchSpy = post();

        m.moveTarget = m.items[0] ?? null;
        m.moveRank = '500';
        await m.confirmMove();

        const body = JSON.parse((fetchSpy.mock.calls[0]?.[1] as RequestInit).body as string);
        expect(body.move).toEqual({ 1: 60 });
    });

    it('does not call the server when the rank is where the card already is', async () => {
        const m = merchandiser([row(1, 1), row(2, 2)]);
        const fetchSpy = post();

        m.moveTarget = m.items[1] ?? null;
        m.moveRank = '2';
        await m.confirmMove();

        expect(fetchSpy).not.toHaveBeenCalled();
    });

    it('saves a pending reorder first, so the move lands on what is on screen', async () => {
        const m = merchandiser([row(1, 1), row(2, 2), row(3, 3)], { total: 60 });
        m.onDragEnd(0, 1);
        const fetchSpy = post();

        m.moveTarget = m.items[2] ?? null;
        m.moveRank = '40';
        await m.confirmMove();

        const bodies = fetchSpy.mock.calls.map((c) => JSON.parse((c[1] as RequestInit).body as string));
        expect(bodies).toHaveLength(2);
        expect(bodies[0].moved).toBeDefined();
        expect(bodies[1].move).toEqual({ 3: 40 });
    });
});

describe('bulk operations', () => {
    /**
     * The bug a person found by dragging a card and pressing Renumber: the card
     * went back where it started, because the operation reloaded from the
     * database and the drag had never been saved.
     */
    it('Renumber commits the pending drag instead of discarding it', async () => {
        const m = merchandiser([row(1, 10), row(2, 20), row(3, 30)]);
        m.onDragEnd(0, 2);
        const dropped = m.items.map((i) => i.id);

        const calls: string[] = [];
        vi.spyOn(globalThis, 'fetch').mockImplementation((input) => {
            const url = String(input);
            calls.push(url.includes('/save') ? 'save' : 'bulk');

            return Promise.resolve({
                ok: true,
                json: async () => ({
                    success: true,
                    rows: { items: [row(2, 1), row(3, 2), row(1, 3)], total: 3, page: 1 },
                    items: [row(2, 1), row(3, 2), row(1, 3)],
                    total: 3,
                    page: 1,
                }),
            } as unknown as Response);
        });

        await m.bulk('normalise');

        expect(calls[0]).toBe('save');
        expect(m.items.map((i) => i.id)).toEqual(dropped);
    });

    it('Apply with Manual also keeps the arrangement, since Manual means "as shown"', async () => {
        const m = merchandiser([row(1, 10), row(2, 20)]);
        m.onDragEnd(0, 1);

        const confirmSpy = vi.spyOn(window, 'confirm').mockReturnValue(true);
        const calls: string[] = [];
        vi.spyOn(globalThis, 'fetch').mockImplementation((input) => {
            calls.push(String(input).includes('/save') ? 'save' : 'bulk');

            return Promise.resolve({
                ok: true,
                json: async () => ({ success: true, rows: { items: [], total: 2, page: 1 }, items: [], total: 2, page: 1 }),
            } as unknown as Response);
        });

        await m.bulk('strategy', 'manual');

        expect(confirmSpy).not.toHaveBeenCalled();
        expect(calls[0]).toBe('save');
    });

    /**
     * An automatic strategy genuinely replaces a manual order, so here throwing
     * pending work away is the point — but it has to be asked first.
     */
    it('an automatic strategy asks before replacing the arrangement, and obeys a no', async () => {
        const m = merchandiser([row(1, 10), row(2, 20)]);
        m.onDragEnd(0, 1);

        vi.spyOn(window, 'confirm').mockReturnValue(false);
        const fetchSpy = vi.spyOn(globalThis, 'fetch');

        await m.bulk('strategy', 'bestsellers_30d');

        expect(fetchSpy).not.toHaveBeenCalled();
        expect(m.dirty).toBe(true);
    });

    it('Cancel on the replace dialog leaves a clean grid untouched', async () => {
        const m = merchandiser([row(1, 10), row(2, 20)]);
        const confirm = vi.fn().mockResolvedValue(false);
        window.Nebula = { ...window.Nebula, confirm };
        const fetchSpy = vi.spyOn(globalThis, 'fetch');

        await m.bulk('strategy', 'price_asc');

        expect(confirm).toHaveBeenCalledOnce();
        expect(fetchSpy).not.toHaveBeenCalled();
    });
});

describe('preferences', () => {
    it('the server clamp wins over what was asked for', async () => {
        const m = merchandiser([row(1, 10)]);

        vi.spyOn(globalThis, 'fetch').mockResolvedValue({
            ok: true,
            json: async () => ({
                success: true,
                preferences: { ...config([]).preferences, page_size: 100 },
                items: [],
                total: 1,
                page: 1,
            }),
        } as unknown as Response);

        await m.savePreferences({ page_size: 4000 });

        expect(m.prefs.page_size).toBe(100);
    });

    it('a preference that fails to store still applies for this session', async () => {
        const m = merchandiser([row(1, 10)]);
        vi.spyOn(globalThis, 'fetch').mockRejectedValue(new Error('offline'));

        await m.savePreferences({ grid_columns: 6 });

        expect(m.prefs.grid_columns).toBe(6);
        expect(m.message).toBe('');
    });
});

describe('badges', () => {
    const labels = (m: ReturnType<typeof merchandiser>, r: MerchandiserRow) =>
        m.badges(r).map((b) => b.label);

    it('names why a product a shopper cannot see is here', () => {
        const m = merchandiser([]);

        expect(labels(m, row(1, 1, { status: 2 }))).toContain('Disabled');
        expect(labels(m, row(1, 1, { visibility: 1 }))).toContain('Not visible');
        expect(labels(m, row(1, 1, { in_stock: false }))).toContain('Out of stock');
    });

    /**
     * The card that prompted this: a plain configurable showed no badge at all,
     * which reads as "nothing to know" rather than "this is a parent product".
     */
    it('a configurable says so instead of showing nothing', () => {
        const m = merchandiser([]);

        expect(labels(m, row(1, 1, { type_id: 'configurable' }))).toEqual(['Configurable']);
    });

    it('independent facts stack rather than hiding each other', () => {
        const m = merchandiser([]);

        expect(labels(m, row(1, 1, { type_id: 'configurable', in_stock: false })))
            .toEqual(['Out of stock', 'Configurable']);
    });

    it('a simple, visible, in-stock product stays quiet', () => {
        const m = merchandiser([]);

        expect(m.badges(row(1, 1, { type_id: 'simple' }))).toEqual([]);
        expect(m.badges(row(1, 1))).toEqual([]);
    });

    /** A product added with Add products carries the picker row, so its badge follows the stock the picker sent. */
    describe('a card added from the picker', () => {
        const added = (overrides: Partial<MerchandiserRow>) => {
            const m = merchandiser([row(1, 1)]);
            m.addProduct(row(9, 0, overrides));
            return labels(m, m.items.find((i) => i.id === 9)!);
        };

        it('has no badge when the picker said in stock', () => {
            expect(added({ in_stock: true })).toEqual([]);
        });

        it('says out of stock when the picker said so', () => {
            expect(added({ in_stock: false })).toEqual(['Out of stock']);
        });

        it('says out of stock when the picker sent no stock at all', () => {
            const m = merchandiser([row(1, 1)]);
            const { in_stock: _omitted, ...withoutStock } = row(9, 0);
            m.addProduct(withoutStock as MerchandiserRow);

            expect(labels(m, m.items.find((i) => i.id === 9)!)).toEqual(['Out of stock']);
        });
    });

    /** The seam Pro fills: a server-side provider's badge lands on the card as a chip. */
    it('shows badges the server sent after its own', () => {
        const m = merchandiser([]);

        expect(m.badges(row(1, 1, { in_stock: false, badges: [{ label: 'Pinned', tone: 'accent' }] })))
            .toEqual([
                { label: 'Out of stock', tone: 'nebula-chip--warning' },
                { label: 'Pinned', tone: 'nebula-chip--accent' },
            ]);
    });
});

describe('filter box', () => {
    function page(items: MerchandiserRow[], total: number) {
        return vi.spyOn(globalThis, 'fetch').mockResolvedValue({
            ok: true,
            json: async () => ({ success: true, items, total, page: 1 }),
        } as unknown as Response);
    }

    beforeEach(() => {
        vi.restoreAllMocks();
    });

    it('sends q and goes back to page 1', async () => {
        const m = merchandiser([row(1, 1)], { total: 60, page: 3 });
        const fetchSpy = page([row(7, 7, { rank: 40 })], 1);

        m.query = ' shirt ';
        await m.applyFilter();

        const url = new URL(String(fetchSpy.mock.calls[0]?.[0]), 'http://x');
        expect(url.searchParams.get('q')).toBe('shirt');
        expect(url.searchParams.get('page')).toBe('1');
        expect(m.total).toBe(1);
    });

    it('omits q once the box is cleared', async () => {
        const m = merchandiser([row(1, 1)]);
        const fetchSpy = page([row(1, 1)], 60);

        m.query = 'shirt';
        await m.applyFilter();
        m.query = '';
        await m.applyFilter();

        const url = new URL(String(fetchSpy.mock.calls[1]?.[0]), 'http://x');
        expect(url.searchParams.has('q')).toBe(false);
        expect(m.appliedQuery).toBe('');
    });

    it('debounces typing into one request', async () => {
        vi.useFakeTimers();
        const m = merchandiser([row(1, 1)]);
        const fetchSpy = page([], 0);

        m.query = 'sh';
        m.onFilterInput();
        m.query = 'shi';
        m.onFilterInput();
        await vi.advanceTimersByTimeAsync(300);
        vi.useRealTimers();

        expect(fetchSpy).toHaveBeenCalledTimes(1);
    });

    it('uses the row rank rather than the page index while filtered', async () => {
        const m = merchandiser([row(1, 1)]);
        page([row(7, 7, { rank: 40 }), row(9, 9, { rank: 52 })], 2);

        m.query = 'shirt';
        await m.applyFilter();

        expect(m.rankOf(m.items[1] as MerchandiserRow)).toBe(52);
    });

    it('re-reads the filtered page after a save instead of showing the unfiltered rows', async () => {
        const m = merchandiser([row(1, 1)]);
        const fetchSpy = page([row(7, 7, { rank: 40 })], 1);

        m.query = 'shirt';
        await m.applyFilter();
        fetchSpy.mockClear();
        await m.showRows({ items: [row(1, 1), row(2, 2)], total: 60, page: 1 } as never);

        expect(String(fetchSpy.mock.calls[0]?.[0])).toContain('q=shirt');
        expect(m.items.map((i) => i.id)).toEqual([7]);
    });
});

describe('multi select', () => {
    const grid = () => merchandiser([row(1, 10), row(2, 20), row(3, 30), row(4, 40), row(5, 50)]);

    it('toggles a card and shift-click ranges from the last clicked one', () => {
        const m = grid();
        m.toggleSelect(2);
        m.toggleSelect(4, true);

        expect([...m.selected].sort()).toEqual([2, 3, 4]);
        m.toggleSelect(3);
        expect([...m.selected].sort()).toEqual([2, 4]);
    });

    it('selects all on the page and clears again', () => {
        const m = grid();
        m.toggleSelectAll();
        expect(m.allSelected).toBe(true);
        m.toggleSelectAll();
        expect(m.selected).toEqual([]);
    });

    it('moves the selection as one block in one undo step, keeping its relative order', () => {
        const m = grid();
        m.toggleSelect(4);
        m.toggleSelect(2);
        m.moveSelected(1);

        expect(m.items.map((i) => i.id)).toEqual([2, 4, 1, 3, 5]);
        expect(m.items.map((i) => i.position)).toEqual([10, 20, 30, 40, 50]);
        expect(m.dirty).toBe(true);
        expect(m.undoStack).toHaveLength(1);

        m.undo();
        expect(m.items.map((i) => i.id)).toEqual([1, 2, 3, 4, 5]);
        expect(m.dirty).toBe(false);
    });

    it('clamps the target rank to what the rest of the page leaves room for', () => {
        const m = grid();
        m.toggleSelect(1);
        m.moveSelected(99);

        expect(m.items.map((i) => i.id)).toEqual([2, 3, 4, 5, 1]);
    });

    it('does not push history when nothing would move', () => {
        const m = grid();
        m.toggleSelect(1);
        m.moveSelected(1);

        expect(m.undoStack).toHaveLength(0);
    });

    it('removes the selection in one undo step and diffs only those ids', () => {
        const m = grid();
        m.toggleSelect(2);
        m.toggleSelect(3);
        m.removeSelected();

        expect(m.items.map((i) => i.id)).toEqual([1, 4, 5]);
        expect([...m.diff().removed].sort()).toEqual([2, 3]);
        expect(m.selected).toEqual([]);
        expect(m.undoStack).toHaveLength(1);

        m.undo();
        expect(m.items).toHaveLength(5);
        expect(m.diff().removed).toEqual([]);
    });

    it('drops a card removed one by one from the selection', () => {
        const m = grid();
        m.toggleSelect(1);
        m.toggleSelect(2);
        m.removeProduct(1);

        expect(m.selected).toEqual([2]);
    });

    it('clears the selection when a fresh page arrives', () => {
        const m = grid();
        m.toggleSelect(1);
        m.hydrate({ items: [row(6, 60)], total: 6, page: 2 });

        expect(m.selected).toEqual([]);
    });
});
