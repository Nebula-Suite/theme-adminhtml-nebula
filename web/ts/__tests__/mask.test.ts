/**
 * A new product's SKU and meta fields follow the name through `catalog/fields_masks/*`, as core's
 * import-handler does.
 */

import { afterEach, describe, expect, it } from 'vitest';
import Alpine from 'alpinejs';
import { createBaseField } from '../fields/base';
import { fillMask, followMask, maskPlaceholders, siblingName } from '../fields/mask';
import { createModelStore } from '../models';
import type { NebulaFieldConfig } from '../types';

const tick = (): Promise<void> => new Promise((resolve) => { setTimeout(resolve, 0); });

describe('mask', () => {
    it('reads its placeholders', () => {
        expect(maskPlaceholders('{{name}} {{description}}')).toEqual(['name', 'description']);
    });

    it('fills them, drops markup, and is empty while every source is', () => {
        expect(fillMask('{{name}} | Shop', { name: 'Joust' })).toBe('Joust | Shop');
        expect(fillMask('{{name}} {{description}}', { name: 'Joust', description: '<p>Bag <b>x</b></p>{{widget type="a"}}' })).toBe('Joust Bag x');
        expect(fillMask('{{name}} | Shop', { name: '' })).toBe('');
    });

    it('names the source beside the field', () => {
        expect(siblingName('product[meta_title]', 'name')).toBe('product[name]');
        expect(siblingName('sku', 'name')).toBe('name');
    });
});

describe('following a mask, on Alpine\'s own reactivity', () => {
    afterEach(() => {
        delete (window as unknown as { Alpine?: unknown }).Alpine;
    });

    /** A reactive name model and a reactive field, as the model store and the Alpine component hold them. */
    function setup(fieldName: string, refill: boolean) {
        const models = Alpine.reactive({ 'field:product[name]': { value: 'Jou' } }) as Record<string, { value: unknown }>;
        (window as unknown as { Alpine: unknown }).Alpine = {
            store: () => ({ get: (key: string) => models[key] ?? null }),
            effect: Alpine.effect,
            raw: Alpine.raw,
        };
        const field = Alpine.reactive({ value: '' as unknown, fieldName });
        followMask(field, '{{name}} | Shop', refill);
        const name = models['field:product[name]'] as { value: unknown };

        return { field, name };
    }

    it('follows the name until the admin types their own value, and again after they clear it and the name changes', async () => {
        const { field, name } = setup('product[meta_title]', false);
        expect(field.value).toBe('Jou | Shop');

        name.value = 'Joust';
        await tick();
        expect(field.value).toBe('Joust | Shop');

        field.value = 'My own title';
        name.value = 'Joust Duffle';
        await tick();
        expect(field.value).toBe('My own title');

        field.value = '';
        await tick();
        expect(field.value).toBe('');

        name.value = 'Joust Duffle Bag';
        await tick();
        expect(field.value).toBe('Joust Duffle Bag | Shop');
    });

    it('refills at once when cleared, as core\'s SKU does (autoImportIfEmpty)', async () => {
        const { field, name } = setup('product[sku]', true);
        field.value = 'MY-SKU';
        name.value = 'Joust';
        await tick();
        expect(field.value).toBe('MY-SKU');

        field.value = '';
        await tick();
        expect(field.value).toBe('Joust | Shop');
    });

    it('fills from nothing while the source field has not registered yet', () => {
        (window as unknown as { Alpine: unknown }).Alpine = { store: () => ({ get: () => null }), effect: Alpine.effect, raw: Alpine.raw };
        const field = Alpine.reactive({ value: '' as unknown, fieldName: 'product[sku]' });

        followMask(field, '{{name}}');
        expect(field.value).toBe('');
    });
});

describe('following a mask inside a mounted Alpine component', () => {
    afterEach(async () => {
        Alpine.destroyTree(document.body);
        document.body.innerHTML = '';
        await tick();
        delete (window as unknown as { Alpine?: unknown }).Alpine;
    });

    /**
     * Mount a name field and one that follows it, each bound to an input as on the product form.
     *
     * @param {string} code The following field's attribute code.
     * @param {boolean} refill
     */
    async function mountFields(code: string, refill: boolean) {
        (window as unknown as { Alpine: unknown }).Alpine = Alpine;
        Alpine.store('nebulaModels', createModelStore());
        Alpine.data('maskTestField', (config: unknown) => createBaseField(config as NebulaFieldConfig) as object);
        const configs = [
            { fieldName: 'product[name]' },
            { fieldName: `product[${code}]`, mask: '{{name}}', maskRefillsWhenCleared: refill },
        ];
        const [name, field] = configs.map((config) => {
            const root = document.createElement('div');
            root.setAttribute('x-data', `maskTestField(${JSON.stringify(config)})`);
            const input = document.createElement('input');
            input.type = 'text';
            input.setAttribute('x-model', 'value');
            root.append(input);
            document.body.append(root);

            return input;
        }) as [HTMLInputElement, HTMLInputElement];
        Alpine.initTree(document.body);
        await tick();

        const type = async (input: HTMLInputElement, value: string): Promise<void> => {
            input.value = value;
            input.dispatchEvent(new Event('input', { bubbles: true }));
            await tick();
        };

        return { name, field, type };
    }

    it('leaves a cleared field empty until the name changes', async () => {
        const { name, field, type } = await mountFields('meta_title', false);
        await type(name, 'Joust');
        expect(field.value).toBe('Joust');

        await type(field, '');
        expect(field.value).toBe('');

        await type(name, 'Joust Bag');
        expect(field.value).toBe('Joust Bag');
    });

    it('keeps the admin\'s own value, also after a clear', async () => {
        const { name, field, type } = await mountFields('meta_title', false);
        await type(name, 'Joust');
        await type(field, '');
        await type(field, 'My own title');
        await type(name, 'Joust Bag');
        expect(field.value).toBe('My own title');
    });

    it('refills a cleared SKU at once', async () => {
        const { name, field, type } = await mountFields('sku', true);
        await type(name, 'Joust');
        await type(field, '');
        expect(field.value).toBe('Joust');
    });
});
