/**
 * The configurable variations editor's save contract.
 *
 * Core reads `attributes[]`, `product[configurable_attributes_data]`, `associated_product_ids_serialized`
 * and `configurable-matrix-serialized`. The old wizard posted `configurable_variations`, which nothing
 * reads, and nulled every child id on apply, so a reconfigure unlinked every child and created none.
 * What is pinned here: an untouched product posts back exactly its stored children and options, a
 * reconfigure keeps every child whose values are still selected, new rows are created through the
 * matrix, and a status of "disabled" survives (Magento's disabled is 2, and `parseInt('0') || 1`
 * used to turn it into enabled).
 */

import { describe, expect, it } from 'vitest';
import { createConfigurableEditor, type ConfigurableEditorConfig } from '../components/catalog/configurable-editor';
import type { SerializedPair } from '../types';

const COLOR = '93';
const SIZE = '144';

function config(overrides: Partial<ConfigurableEditorConfig> = {}): ConfigurableEditorConfig {
    return {
        attributes: [
            { id: COLOR, code: 'color', label: 'Color', inSet: true, options: [
                { value: '49', label: 'Black' }, { value: '52', label: 'Gray' }, { value: '59', label: 'White' },
            ] },
            { id: SIZE, code: 'size', label: 'Size', inSet: true, options: [
                { value: '167', label: 'S' }, { value: '168', label: 'M' },
            ] },
            { id: '200', code: 'material', label: 'Material', inSet: false, options: [
                { value: '300', label: 'Cotton' },
            ] },
        ],
        selected: [
            { id: COLOR, label: 'Color', position: 0, values: ['49', '52'] },
            { id: SIZE, label: 'Size', position: 1, values: ['167'] },
        ],
        children: [
            { id: 101, sku: 'MH01-S-Black', name: 'Hoodie S Black', price: '52.00', qty: '100', weight: '1', status: 1,
                values: { [COLOR]: '49', [SIZE]: '167' } },
            { id: 102, sku: 'MH01-S-Gray', name: 'Hoodie S Gray', price: '52.00', qty: '100', weight: '1', status: 2,
                values: { [COLOR]: '52', [SIZE]: '167' } },
        ],
        attributeSetId: 9,
        parentSku: 'MH01',
        parentName: 'Hoodie',
        parentPrice: '52.00',
        parentWeight: '1',
        ...overrides,
    };
}

function map(pairs: SerializedPair[]): Record<string, string> {
    const out: Record<string, string> = {};
    for (const p of pairs) out[p.name] = String(p.value);
    return out;
}

function all(pairs: SerializedPair[], name: string): string[] {
    return pairs.filter((p) => p.name === name).map((p) => String(p.value));
}

interface MatrixRow {
    id?: number;
    newProduct: number;
    was_changed?: boolean;
    variationKey?: string;
    configurable_attribute?: string;
    sku: string;
    name: string;
    price: string;
    qty: string;
    weight: string;
    status: number;
}

function matrix(pairs: SerializedPair[]): MatrixRow[] {
    return JSON.parse(map(pairs)['configurable-matrix-serialized'] ?? '[]') as MatrixRow[];
}

describe('an untouched product', () => {
    it('posts its stored options, every child id and an empty matrix', () => {
        const pairs = createConfigurableEditor(config()).serialize();
        const posted = map(pairs);

        expect(all(pairs, 'attributes[]')).toEqual([COLOR, SIZE]);
        expect(posted[`product[configurable_attributes_data][${COLOR}][attribute_id]`]).toBe(COLOR);
        expect(posted[`product[configurable_attributes_data][${COLOR}][code]`]).toBe('color');
        expect(posted[`product[configurable_attributes_data][${COLOR}][position]`]).toBe('0');
        expect(posted[`product[configurable_attributes_data][${COLOR}][values][49][value_index]`]).toBe('49');
        expect(posted[`product[configurable_attributes_data][${COLOR}][values][52][value_index]`]).toBe('52');
        expect(posted[`product[configurable_attributes_data][${SIZE}][values][167][value_index]`]).toBe('167');
        expect(JSON.parse(posted['associated_product_ids_serialized'] ?? '')).toEqual([101, 102]);
        expect(matrix(pairs)).toEqual([]);
        expect(posted['new-variations-attribute-set-id']).toBe('9');
        expect(posted['affect_configurable_product_attributes']).toBe('1');
        expect(pairs).toContainEqual({ name: 'nebula_sections[]', value: 'configurable' });
    });

    it('keeps a disabled child disabled', () => {
        const editor = createConfigurableEditor(config());

        expect(editor.rows.find((r) => r.id === 102)?.status).toBe(2);
    });
});

describe('a sparse product', () => {
    // Stored: Black S and Gray S only, but M is also a stored value (Black M was unlinked or never made).
    const sparse = (): ConfigurableEditorConfig => config({
        selected: [
            { id: COLOR, label: 'Color', position: 0, values: ['49', '52'] },
            { id: SIZE, label: 'Size', position: 1, values: ['167', '168'] },
        ],
        children: [
            ...config().children,
            { id: 103, sku: 'MH01-M-Gray', name: 'Hoodie M Gray', price: '52.00', qty: '1', weight: '1', status: 1,
                values: { [COLOR]: '52', [SIZE]: '168' } },
        ],
    });

    it('does not turn a missing combination into a new product on an unchanged save', () => {
        const editor = createConfigurableEditor(sparse());

        expect(editor.rows.map((r) => r.id)).toEqual([101, 102, 103]);
        expect(matrix(editor.serialize())).toEqual([]);
        expect(editor.missingCombinations).toBe(1);
    });

    it('creates the missing combinations only when asked', () => {
        const editor = createConfigurableEditor(sparse());
        editor.addMissingCombinations();

        expect(matrix(editor.serialize()).map((r) => r.variationKey)).toEqual(['49-168']);
        expect(editor.missingCombinations).toBe(0);
    });

    it('still creates rows for a value added after load', () => {
        const editor = createConfigurableEditor(sparse());
        editor.toggleValue(COLOR, '59');

        expect(matrix(editor.serialize()).map((r) => r.variationKey).sort()).toEqual(['59-167', '59-168']);
    });
});

describe('reconfiguring', () => {
    it('keeps existing children and creates only the missing combinations', () => {
        const editor = createConfigurableEditor(config());
        editor.toggleValue(SIZE, '168');

        const pairs = editor.serialize();
        const rows = matrix(pairs);

        expect(JSON.parse(map(pairs)['associated_product_ids_serialized'] ?? '')).toEqual([101, 102]);
        expect(rows).toHaveLength(2);
        expect(rows.every((r) => r.newProduct === 1)).toBe(true);
        const blackM = rows.find((r) => r.variationKey === '49-168');
        expect(blackM).toBeDefined();
        expect(JSON.parse(blackM!.configurable_attribute ?? '')).toEqual({ color: '49', size: '168' });
        expect(blackM!.sku).toBe('MH01-Black-M');
        expect(blackM!.name).toBe('Hoodie-Black-M');
        expect(blackM!.price).toBe('52.00');
        expect(blackM!.weight).toBe('1');
        expect(blackM!.status).toBe(1);
    });

    it('gives a new row its siblings\' weight when the parent has none, so it is created simple, not virtual', () => {
        const editor = createConfigurableEditor(config({ parentWeight: '' }));
        editor.toggleValue(SIZE, '168');

        expect(matrix(editor.serialize()).map((r) => r.weight)).toEqual(['1', '1']);
    });

    it('unlinks only the children carrying a value that was deselected', () => {
        const editor = createConfigurableEditor(config());
        editor.toggleValue(COLOR, '52');

        const pairs = editor.serialize();

        expect(JSON.parse(map(pairs)['associated_product_ids_serialized'] ?? '')).toEqual([101]);
        expect(map(pairs)).not.toHaveProperty(`product[configurable_attributes_data][${COLOR}][values][52][value_index]`);
    });

    it('does not bring back a row the merchant removed when the selection changes again', () => {
        const editor = createConfigurableEditor(config());
        editor.toggleValue(SIZE, '168');
        const key = '49-168';
        editor.removeRow(editor.rows.findIndex((r) => r.key === key));
        editor.toggleValue(COLOR, '59');

        expect(editor.rows.some((r) => r.key === key)).toBe(false);
        expect(editor.rows.some((r) => r.key === '59-168')).toBe(true);
    });

    it('unlinks a child that has no value for a newly added attribute', () => {
        const editor = createConfigurableEditor(config());
        editor.addAttribute('200');
        editor.toggleValue('200', '300');

        const pairs = editor.serialize();

        expect(JSON.parse(map(pairs)['associated_product_ids_serialized'] ?? '')).toEqual([]);
        expect(all(pairs, 'attributes[]')).toEqual([COLOR, SIZE, '200']);
        expect(matrix(pairs).map((r) => r.variationKey).sort()).toEqual(['49-167-300', '52-167-300']);
        expect(editor.orphanedChildren).toBe(2);
    });

    it('never posts qty for an existing child, because core zeroes its stock on a multi-source shop', () => {
        const editor = createConfigurableEditor(config());
        editor.rows.find((r) => r.id === 101)!.price = '49.00';
        editor.toggleValue(SIZE, '168');

        const rows = matrix(editor.serialize());

        expect(rows.find((r) => r.id === 101)).not.toHaveProperty('qty');
        expect(rows.filter((r) => r.newProduct === 1).every((r) => r.qty === '0')).toBe(true);
    });

    it('posts an edited child as changed, with its id, and leaves its neighbour out', () => {
        const editor = createConfigurableEditor(config());
        const row = editor.rows.find((r) => r.id === 101)!;
        row.price = '49.00';
        row.status = 2;

        const rows = matrix(editor.serialize());

        expect(rows).toHaveLength(1);
        expect(rows[0]).toMatchObject({ id: 101, newProduct: 0, was_changed: true, price: '49.00', status: 2 });
    });

    it('posts no price for a role that may not edit it, and asks for none', () => {
        const editor = createConfigurableEditor(config({ canEditPrice: false, parentPrice: '' }));
        editor.rows.find((r) => r.id === 101)!.status = 2;
        editor.toggleValue(SIZE, '168');

        expect(editor.validate()).toBe(true);
        expect(matrix(editor.serialize()).filter((r) => 'price' in r)).toEqual([]);
    });
});

describe('a new configurable', () => {
    it('posts attributes[] so core keeps the type, and creates every child through the matrix', () => {
        const editor = createConfigurableEditor(config({ selected: [], children: [] }));
        editor.addAttribute(COLOR);
        editor.toggleValue(COLOR, '49');
        editor.toggleValue(COLOR, '52');
        editor.addAttribute(SIZE);
        editor.toggleValue(SIZE, '167');
        editor.toggleValue(SIZE, '168');

        const pairs = editor.serialize();

        expect(all(pairs, 'attributes[]')).toEqual([COLOR, SIZE]);
        expect(matrix(pairs)).toHaveLength(4);
        expect(JSON.parse(map(pairs)['associated_product_ids_serialized'] ?? '')).toEqual([]);
    });
});

describe('removing everything', () => {
    it('posts no attributes, so core turns the product back into a simple one', () => {
        const editor = createConfigurableEditor(config());
        editor.removeAttribute(COLOR);
        editor.removeAttribute(SIZE);

        const pairs = editor.serialize();

        expect(all(pairs, 'attributes[]')).toEqual([]);
        expect(pairs.some((p) => p.name.startsWith('product[configurable_attributes_data]'))).toBe(false);
        expect(JSON.parse(map(pairs)['associated_product_ids_serialized'] ?? '')).toEqual([]);
        expect(pairs).toContainEqual({ name: 'nebula_sections[]', value: 'configurable' });
    });
});

describe('validate', () => {
    it('refuses a new row without a SKU, a duplicate SKU and a negative price', () => {
        const editor = createConfigurableEditor(config());
        editor.toggleValue(SIZE, '168');
        const [a, b] = editor.rows.filter((r) => r.id === null);
        a!.sku = '';
        b!.sku = 'MH01-S-Black';
        b!.price = '-1';

        expect(editor.validate()).toBe(false);
        expect(a!.errors['sku']).toBeTruthy();
        expect(b!.errors['sku']).toContain('MH01-S-Black');
        expect(b!.errors['price']).toBeTruthy();
    });

    it('passes the stored product unchanged', () => {
        expect(createConfigurableEditor(config()).validate()).toBe(true);
    });
});

describe('linking an existing product by hand', () => {
    const candidate = { id: 205, sku: 'MH01-M-Black-old', name: 'Old M Black', price: '50.00', qty: '3', weight: '1', status: 1,
        values: { [COLOR]: '49', [SIZE]: '168' } };

    it('takes the place of the new row for its combination and posts as a kept child', () => {
        const editor = createConfigurableEditor(config());
        editor.toggleValue(SIZE, '168');

        expect(editor.linkExisting(candidate)).toBe('');
        const pairs = editor.serialize();

        expect((JSON.parse(map(pairs)['associated_product_ids_serialized'] ?? '') as number[]).sort()).toEqual([101, 102, 205]);
        expect(matrix(pairs).map((r) => r.variationKey)).toEqual(['52-168']);
    });

    it('refuses a combination a stored child already holds, and one whose value is not selected', () => {
        const editor = createConfigurableEditor(config());

        expect(editor.linkExisting({ ...candidate, id: 206, values: { [COLOR]: '49', [SIZE]: '167' } })).toContain('MH01-S-Black');
        expect(editor.linkExisting(candidate)).not.toBe('');
        expect(editor.rows.map((r) => r.id)).toEqual([101, 102]);
    });
});

describe('bulk apply', () => {
    it('can be limited to the rows carrying one value', () => {
        const editor = createConfigurableEditor(config());
        editor.toggleValue(SIZE, '168');
        editor.applyToAll('price', '60.00', `${SIZE}:168`);

        expect(editor.rows.filter((r) => r.values[SIZE] === '168').every((r) => r.price === '60.00')).toBe(true);
        expect(editor.rows.filter((r) => r.values[SIZE] === '167').every((r) => r.price === '52.00')).toBe(true);
    });
});

describe('images', () => {
    it('posts a new image as image plus a gallery entry, and only for rows that have one', () => {
        const editor = createConfigurableEditor(config());
        editor.toggleValue(SIZE, '168');
        editor.setImage({ file: '/t/e/tee.jpg.tmp', url: 'https://x/tee.jpg' }, `${COLOR}:49`);

        const rows = matrix(editor.serialize()) as Array<MatrixRow & { image?: string; media_gallery?: { images: Record<string, { file: string }> } }>;
        const black = rows.find((r) => r.variationKey === '49-168');
        const gray = rows.find((r) => r.variationKey === '52-168');
        const storedBlack = rows.find((r) => r.id === 101);

        expect(black?.image).toBe('/t/e/tee.jpg.tmp');
        expect(Object.values(black?.media_gallery?.images ?? {})[0]?.file).toBe('/t/e/tee.jpg.tmp');
        expect(gray?.image).toBeUndefined();
        expect(storedBlack, 'a new image makes a stored child a changed one').toMatchObject({ id: 101, was_changed: true });
    });
});

describe('a new value', () => {
    it('is created through core, added to the attribute and selected', async () => {
        const calls: string[] = [];
        (globalThis as unknown as { fetch: unknown }).fetch = async (_url: string, init: { body: FormData }) => {
            calls.push([...init.body.entries()].map(([k, v]) => k + '=' + String(v)).join('&'));
            return { ok: true, json: async () => ({ 'new-1': '777' }) };
        };
        const editor = createConfigurableEditor(config({ createOptionsUrl: '/admin/createOptions', formKey: 'fk' }));

        const error = await editor.createValue(SIZE, 'XXL');

        expect(error).toBe('');
        expect(calls[0]).toContain('options[0][label]=XXL');
        expect(calls[0]).toContain(`options[0][attribute_id]=${SIZE}`);
        expect(calls[0]).toContain('options[0][is_new]=1');
        expect(editor.attribute(SIZE)?.options.some((o) => o.value === '777' && o.label === 'XXL')).toBe(true);
        expect(editor.isSelected(SIZE, '777')).toBe(true);
    });

    it('refuses a label the attribute already has, without asking the server', async () => {
        const editor = createConfigurableEditor(config({ createOptionsUrl: '/admin/createOptions', formKey: 'fk' }));

        expect(await editor.createValue(SIZE, ' s ')).not.toBe('');
    });
});

describe('store view labels', () => {
    it('keeps the default label in label, so core recreates nothing, and sends the store view\'s own beside it', () => {
        const editor = createConfigurableEditor(config({
            isStoreView: true,
            selected: [
                { id: COLOR, label: 'Farbe', defaultLabel: 'Color', position: 0, values: ['49', '52'], useDefault: false },
                { id: SIZE, label: 'Size', defaultLabel: 'Size', position: 1, values: ['167'], useDefault: true },
            ],
        }));
        const posted = map(editor.serialize());

        expect(posted[`product[configurable_attributes_data][${COLOR}][label]`]).toBe('Color');
        expect(posted[`product[configurable_attributes_data][${COLOR}][store_label]`]).toBe('Farbe');
        expect(posted[`product[configurable_attributes_data][${COLOR}][use_default]`]).toBe('0');
        expect(posted[`product[configurable_attributes_data][${SIZE}][use_default]`]).toBe('1');
        expect(posted).not.toHaveProperty(`product[configurable_attributes_data][${COLOR}][store_id]`);
    });

    it('posts no store fields in the default scope', () => {
        const names = createConfigurableEditor(config()).serialize().map((p) => p.name);

        expect(names.some((n) => n.endsWith('[use_default]') || n.endsWith('[store_label]'))).toBe(false);
    });
});

describe('refreshing attributes after creating one elsewhere', () => {
    it('adds attributes core now offers, and keeps the ones already known', async () => {
        (globalThis as unknown as { fetch: unknown }).fetch = async () => ({
            ok: true,
            json: async () => ({
                [COLOR]: { id: COLOR, code: 'color', label: 'Color', options: [{ value: '49', label: 'Black' }] },
                '301': { id: '301', code: 'fit', label: 'Fit', options: [{ value: '', label: ' ' }, { value: '9', label: 'Slim' }] },
            }),
        });
        const editor = createConfigurableEditor(config({ suggestAttributesUrl: '/admin/suggest' }));

        await editor.refreshAttributes();

        const fit = editor.attribute('301');
        expect(fit).toMatchObject({ code: 'fit', inSet: false });
        expect(fit?.options).toEqual([{ value: '9', label: 'Slim' }]);
        expect(editor.attribute(COLOR)?.options).toHaveLength(3);
    });
});
