/**
 * First unit coverage of the media browser. There was none of any of it.
 *
 * `picker.ts` (475 lines) and the `library.ts` it absorbed (778 lines) were both completely
 * untested, which is a large part of why the merge needed a plan: the only way to know whether a
 * behaviour survived was to click it. These tests pin the four things the merge could break
 * silently, chosen because each one fails invisibly rather than loudly:
 *
 *   1. `currentAsset()` exists and returns the inspected file. It is the cross-package contract
 *      for Nebula Pro's slots, and a rename here breaks another repository with no error here.
 *   2. The three selection concepts do not alias. Conflating "inspected" with "bulk selected"
 *      makes the delete button operate on the wrong thing.
 *   3. A rehydrated (virtual) selection survives a folder load. This is the WYSIWYG insert flow:
 *      the editor asks the picker to reopen showing the image it already has, and the old
 *      "clear the selection when the folder no longer contains it" rule threw exactly that away.
 *   4. Mutations carry the current page, limit and search. Without it a rename on page 4 of a
 *      filtered view silently answers with page 1 of an unfiltered one.
 */

import { beforeEach, describe, expect, it, vi } from 'vitest';
import { registerMediaPicker } from '../components/media/picker';

interface AlpineDataFactory {
    (config: Record<string, unknown>): Record<string, unknown>;
}

const CONFIG = {
    treeUrl: '/admin/nebulamedia/browser/tree',
    contentsUrl: '/admin/nebulamedia/browser/contents',
    uploadUrl: '/admin/nebulamedia/browser/upload',
    createDirectoryUrl: '/admin/nebulamedia/browser/createDirectory',
    deleteDirectoryUrl: '/admin/nebulamedia/browser/deleteDirectory',
    renameDirectoryUrl: '/admin/nebulamedia/browser/renameDirectory',
    deleteFileUrl: '/admin/nebulamedia/browser/deleteFile',
    renameUrl: '/admin/nebulamedia/browser/rename',
    formKey: 'test-form-key',
    defaultPathId: 'd3lzaXd5Zw--',
};

function file(id: string, name = `${id}.jpg`) {
    return {
        id,
        name,
        shortName: name,
        relativePath: `wysiwyg/${name}`,
        url: `https://shop.test/media/wysiwyg/${name}`,
        thumbUrl: `https://shop.test/thumb/${name}`,
        width: 800,
        height: 600,
        size: 2048,
        mimeType: 'image/jpeg',
    };
}

function contents(files: ReturnType<typeof file>[], page = 1, total = files.length) {
    return {
        currentPath: { id: 'folder-1', name: 'wysiwyg', relativePath: '/wysiwyg' },
        breadcrumbs: [{ id: '__root__', name: 'Media', relativePath: '/' }],
        directories: [],
        files,
        pagination: { page, limit: 12, total, search: '' },
    };
}

/**
 * Build a component instance the way Alpine would, without Alpine.
 *
 * `registerMediaPicker()` hands its factory to `Alpine.data`, so a stub Alpine captures it. The
 * returned object is a plain object with getters, which is enough for everything under test:
 * none of these behaviours depend on reactivity.
 */
function mount(config: Record<string, unknown> = {}): Record<string, any> {
    let factory: AlpineDataFactory | null = null;

    (window as any).Alpine = {
        data: (_name: string, fn: AlpineDataFactory) => {
            factory = fn;
        },
    };

    registerMediaPicker();

    if (!factory) {
        throw new Error('registerMediaPicker did not register a component.');
    }

    return (factory as AlpineDataFactory)({ ...CONFIG, standalone: true, ...config });
}

function jsonResponse(data: unknown): Response {
    return {
        ok: true,
        json: async () => ({ success: true, data }),
    } as unknown as Response;
}

describe('the media browser publishes its cross-package contract', () => {
    beforeEach(() => {
        vi.restoreAllMocks();
    });

    it('exposes currentAsset() and it returns the inspected file', () => {
        const component = mount();

        expect(typeof component.currentAsset).toBe('function');
        expect(component.currentAsset()).toBeNull();

        component.inspect(file('a'));

        expect(component.currentAsset()?.id).toBe('a');
    });

    it('reports a capability as absent rather than throwing when nothing registered it', () => {
        const component = mount();

        expect(component.capability('focal')).toBeUndefined();
    });

    it('reads a registered capability config', () => {
        const component = mount({ capabilities: { focal: { saveUrl: '/focal/save' } } });

        expect(component.capability('focal')).toEqual({ saveUrl: '/focal/save' });
    });
});

describe('the three selection concepts stay separate', () => {
    it('inspecting a file does not put it in the bulk selection', () => {
        const component = mount();

        component.inspect(file('a'));

        expect(component.currentAsset()?.id).toBe('a');
        expect(component.bulkSelectedCount).toBe(0);
        expect(component.isBulkSelected(file('a'))).toBe(false);
    });

    it('bulk selecting a file does not change what is inspected', () => {
        const component = mount();

        component.inspect(file('a'));
        component.toggleBulkSelect(file('b'));

        expect(component.currentAsset()?.id).toBe('a');
        expect(component.bulkSelectedCount).toBe(1);
        expect(component.isBulkSelected(file('b'))).toBe(true);
    });

    it('clearing the bulk selection leaves the inspected file alone', () => {
        const component = mount();

        component.inspect(file('a'));
        component.toggleBulkSelect(file('b'));
        component.clearBulkSelection();

        expect(component.bulkSelectedCount).toBe(0);
        expect(component.currentAsset()?.id).toBe('a');
    });
});

describe('a rehydrated selection survives a folder load', () => {
    it('keeps a virtual selection the reloaded folder does not contain', () => {
        const component = mount();

        // What `open({selection})` does when the WYSIWYG reopens the picker on an image it
        // already has. That image is described by the caller and need not be in this folder.
        component.inspectVirtual({
            src: 'https://shop.test/media/wysiwyg/elsewhere.jpg',
            alt: 'A picture',
            width: 300,
            height: 200,
            alignment: 'center',
        });

        component.applyContents(contents([file('a'), file('b')]));

        expect(component.currentAsset()?.url).toBe('https://shop.test/media/wysiwyg/elsewhere.jpg');
        expect(component.selectedAlt).toBe('A picture');
        expect(component.selectedAlignment).toBe('center');
    });

    it('still clears a real selection the reloaded folder no longer contains', () => {
        const component = mount();

        component.inspect(file('gone'));
        component.applyContents(contents([file('a')]));

        expect(component.currentAsset()).toBeNull();
    });

    it('keeps a real selection the reloaded folder still contains', () => {
        const component = mount();

        component.inspect(file('a'));
        component.applyContents(contents([file('a'), file('b')]));

        expect(component.currentAsset()?.id).toBe('a');
    });
});

describe('the view travels with a request', () => {
    it('sends page, limit and search when loading', async () => {
        const component = mount();
        // Typed explicitly: an untyped `vi.fn(async () => …)` infers its call tuple as `[]`, so
        // reading an argument off it is a type error rather than the assertion it looks like.
        const fetchMock = vi.fn(async (_input: string, _init?: RequestInit) => jsonResponse(contents([file('a')])));
        vi.stubGlobal('fetch', fetchMock);

        component.query = 'hero';
        await component.load('folder-1', 3);

        const url = new URL(fetchMock.mock.calls[0]![0], 'https://shop.test');
        expect(url.searchParams.get('page')).toBe('3');
        expect(url.searchParams.get('limit')).toBe('12');
        expect(url.searchParams.get('search')).toBe('hero');
    });

    it('sends the current view with a delete, so the response describes the page the user is on', async () => {
        const component = mount();
        const fetchMock = vi.fn(async (_input: string, _init?: RequestInit) => jsonResponse(contents([file('a')], 4, 50)));
        vi.stubGlobal('fetch', fetchMock);

        component.applyContents(contents([file('a')], 4, 50));
        component.query = 'hero';

        await component.sendDelete('a');

        const body = fetchMock.mock.calls[0]![1]!.body as FormData;
        expect(body.get('page')).toBe('4');
        expect(body.get('limit')).toBe('12');
        expect(body.get('search')).toBe('hero');
    });

    it('takes the served page from the response rather than the requested one', () => {
        const component = mount();

        // The server clamps a page past the end and says which page it actually served. Trusting
        // the request instead would leave the pager showing a page that does not exist.
        component.applyContents(contents([file('a')], 2, 13));

        expect(component.page).toBe(2);
        expect(component.total).toBe(13);
        expect(component.totalPages).toBe(2);
    });
});

describe('two loads in flight', () => {
    /**
     * The search box is debounced, so a user typing has two requests outstanding routinely. If the
     * slower earlier one lands second it overwrites the newer results, and what the user sees is
     * their query working and then silently reverting to the previous one.
     */
    it('ignores a stale response that lands after a newer one', async () => {
        const component = mount();

        let releaseFirst: (() => void) | null = null;
        const firstLanded = new Promise<void>((resolve) => {
            releaseFirst = resolve;
        });

        let call = 0;
        vi.stubGlobal('fetch', vi.fn(async () => {
            call += 1;

            if (call === 1) {
                await firstLanded;
                return jsonResponse(contents([file('stale-a'), file('stale-b')]));
            }

            return jsonResponse(contents([file('fresh')]));
        }));

        const first = component.load('folder-1', 1);
        const second = component.load('folder-1', 1);

        await second;
        expect(component.files.map((f: { id: string }) => f.id)).toEqual(['fresh']);

        // Now let the older request finish. It must not touch anything.
        releaseFirst!();
        await first;

        expect(
            component.files.map((f: { id: string }) => f.id),
            'a superseded response overwrote the newer one',
        ).toEqual(['fresh']);
        expect(component.loading, 'a superseded response cleared the loading flag').toBe(false);
    });
});

describe('upload', () => {
    it('auto-inspects a single upload, because that is the insert flow', async () => {
        const component = mount();
        const uploaded = file('new');
        const fetchMock = vi.fn(async () => jsonResponse({ file: uploaded, contents: contents([uploaded]) }));
        vi.stubGlobal('fetch', fetchMock);

        component.currentPath = { id: 'folder-1', name: 'wysiwyg', relativePath: '/wysiwyg' };
        await component.uploadFiles([new File(['x'], 'new.jpg', { type: 'image/jpeg' })]);

        expect(component.currentAsset()?.id).toBe('new');
    });

    it('does not auto-inspect a batch, because picking one of thirty is a guess', async () => {
        const component = mount();
        const fetchMock = vi.fn(async () => jsonResponse({ file: file('any'), contents: contents([]) }));
        vi.stubGlobal('fetch', fetchMock);

        component.currentPath = { id: 'folder-1', name: 'wysiwyg', relativePath: '/wysiwyg' };
        await component.uploadFiles([
            new File(['x'], 'a.jpg', { type: 'image/jpeg' }),
            new File(['y'], 'b.jpg', { type: 'image/jpeg' }),
        ]);

        expect(component.currentAsset()).toBeNull();
    });

    it('refuses to upload into the storage root', async () => {
        const component = mount();
        const fetchMock = vi.fn();
        vi.stubGlobal('fetch', fetchMock);

        await component.uploadFiles([new File(['x'], 'a.jpg', { type: 'image/jpeg' })]);

        expect(fetchMock).not.toHaveBeenCalled();
        expect(component.errorMessage).not.toBe('');
    });
});

describe('the response envelope', () => {
    it('surfaces the server message rather than a generic failure', async () => {
        const component = mount();
        vi.stubGlobal('fetch', vi.fn(async () => ({
            ok: false,
            json: async () => ({ success: false, message: 'The requested media path is invalid.' }),
        } as unknown as Response)));

        await component.load('folder-1', 1);

        expect(component.errorMessage).toBe('The requested media path is invalid.');
    });
});

describe('a refused delete', () => {
    const refusal = 'Cannot delete: still used in CMS content.';

    function refuse(ids: string[]) {
        return vi.fn(async (input: string, init?: RequestInit) => {
            const id = (init?.body as FormData | undefined)?.get('file');

            if (input === CONFIG.deleteFileUrl && ids.includes(String(id))) {
                return { ok: true, json: async () => ({ success: false, message: refusal }) } as unknown as Response;
            }

            return jsonResponse(contents([file('a')]));
        });
    }

    it('closes the dialog and keeps the reason on screen', async () => {
        const component = mount();
        vi.stubGlobal('fetch', refuse(['a']));

        component.openDeleteDialog(file('a'));
        await component.confirmDeleteFile();

        expect(component.deleteDialogOpen).toBe(false);
        expect(component.errorMessage).toBe(refusal);
        expect(component.busy).toBe(false);
    });

    it('reloads the listing, so files a bulk delete already removed disappear', async () => {
        const component = mount();
        const fetchMock = refuse(['b']);
        vi.stubGlobal('fetch', fetchMock);

        component.applyContents(contents([file('a'), file('b')]));
        component.bulkSelected = { a: true, b: true };
        component.openBulkDeleteDialog();
        await component.confirmDeleteFile();

        expect(component.files.map((f: { id: string }) => f.id)).toEqual(['a']);
        expect(component.errorMessage).toBe(refusal);
    });

    it('returns focus to the refused file', async () => {
        const component = mount();
        vi.stubGlobal('fetch', refuse(['b']));
        const root = document.createElement('div');
        root.innerHTML = '<button data-file-id="a"></button><button data-file-id="b"></button>';
        document.body.append(root);
        component.$root = root;
        component.$nextTick = (callback: () => void) => callback();

        component.bulkSelected = { a: true, b: true };
        component.openBulkDeleteDialog();
        await component.confirmDeleteFile();

        expect(document.activeElement?.getAttribute('data-file-id')).toBe('b');
        root.remove();
    });
});

describe('the delete confirmation', () => {
    it('deletes the files it asked about, not a selection changed behind it', async () => {
        const component = mount();
        const deleted: unknown[] = [];
        vi.stubGlobal('fetch', vi.fn(async (input: string, init?: RequestInit) => {
            if (input === CONFIG.deleteFileUrl) {
                deleted.push((init?.body as FormData).get('file'));
            }

            return jsonResponse(contents([]));
        }));
        component.bulkSelected = { a: true, b: true };
        component.openBulkDeleteDialog();

        component.bulkSelected = { b: true, c: true, d: true };
        await component.confirmDeleteFile();

        expect(deleted).toEqual(['a', 'b']);
        expect(component.bulkSelected).toEqual({ c: true, d: true });
    });
});

describe('focus after a delete or a closed preview', () => {
    /**
     * Mounts a component whose page shows the given tiles, all of them visible.
     *
     * @param ids
     * @returns The component and the page it stands on.
     */
    function mountWithTiles(ids: string[]) {
        const component = mount();
        const root = document.createElement('div');
        root.innerHTML = '<div class="nebula-media-grid-wrap" tabindex="-1">'
            + ids.map((id) => `<button data-file-id="${id}"></button>`).join('') + '</div>';
        root.querySelectorAll('button').forEach((tile) => {
            tile.getClientRects = () => [{}] as unknown as DOMRectList;
        });
        document.body.append(root);
        component.$root = root;
        component.$nextTick = (callback: () => void) => callback();

        return { component, root };
    }

    /**
     * @param before  Files listed when the delete starts.
     * @param remove  Files to delete.
     * @returns The file whose tile has focus afterwards, or null.
     */
    async function focusAfterDelete(before: string[], remove: string[]): Promise<string | null | undefined> {
        const left = before.filter((id) => !remove.includes(id));
        const { component, root } = mountWithTiles(left);
        vi.stubGlobal('fetch', vi.fn(async () => jsonResponse(contents(left.map((id) => file(id))))));
        component.applyContents(contents(before.map((id) => file(id))));
        component.bulkSelected = Object.fromEntries(remove.map((id) => [id, true]));
        component.openBulkDeleteDialog();
        await component.confirmDeleteFile();
        const focused = document.activeElement;
        root.remove();

        return focused?.matches('.nebula-media-grid-wrap') ? 'list' : focused?.getAttribute('data-file-id');
    }

    it('goes to the file that took the place of the first deleted one', async () => {
        expect(await focusAfterDelete(['a', 'b', 'c', 'd'], ['b', 'c'])).toBe('d');
    });

    it('goes to the new last file when the last one is deleted', async () => {
        expect(await focusAfterDelete(['a', 'b'], ['b'])).toBe('a');
    });

    it('goes to the list when no file is left', async () => {
        expect(await focusAfterDelete(['a'], ['a'])).toBe('list');
    });

    it('goes to the last file of the page before when the only file on a page is deleted', async () => {
        const { component, root } = mountWithTiles(['a', 'b']);
        const earlier = contents([file('a'), file('b')]);
        vi.stubGlobal('fetch', vi.fn(async () => jsonResponse(earlier)));
        component.applyContents(contents([file('c')]));
        component.page = 2;

        component.openDeleteDialog(file('c'));
        await component.confirmDeleteFile();

        expect(document.activeElement?.getAttribute('data-file-id')).toBe('b');
        root.remove();
    });

    it('returns to the pressed button on cancel, also when that button never had focus', () => {
        const { component, root } = mountWithTiles(['a', 'b']);
        const opener = root.querySelectorAll('button')[1] as HTMLElement;

        component.openDeleteDialog(file('a'), opener);
        component.closeDeleteDialog();

        expect(document.activeElement).toBe(opener);
        root.remove();
    });

    it('returns to the file when its preview is closed', () => {
        const { component, root } = mountWithTiles(['a', 'b']);

        component.inspect(file('b'));
        component.closePreview();

        expect(component.inspected).toBeNull();
        expect(document.activeElement?.getAttribute('data-file-id')).toBe('b');
        root.remove();
    });
});
