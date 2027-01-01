/**
 * A field that fills itself from other fields through a mask such as `{{name}} | Shop`, as core's
 * `Magento_Catalog/js/components/import-handler` does for a new product's SKU and meta fields
 * (masks from `catalog/fields_masks/*`).
 *
 * Core stops importing once the admin types into the field, and imports again after the field is
 * cleared: at the next source change, or at once for the SKU (`autoImportIfEmpty`). A value that is
 * neither empty nor the last one written counts as the admin's.
 */

import type { NebulaModelStore } from '../models';

interface MaskedField {
    value: unknown;
    fieldName: string;
}

/**
 * The placeholders a mask reads, e.g. `['name', 'description']` for `{{name}} {{description}}`.
 *
 * @param {string} mask
 * @returns {string[]}
 */
export function maskPlaceholders(mask: string): string[] {
    return [...mask.matchAll(/{{(.*?)}}/g)].map((m) => (m[1] ?? '').trim()).filter(Boolean);
}

/**
 * Fill a mask from source values, as core's `updateValue()` does: empty when every source is empty,
 * and without style tags, widget directives or HTML tags.
 *
 * @param {string} mask
 * @param {Record<string, string>} values Source values by placeholder.
 * @returns {string}
 */
export function fillMask(mask: string, values: Record<string, string>): string {
    let result = mask;
    let anyValue = false;
    for (const [placeholder, value] of Object.entries(values)) {
        result = result.split('{{' + placeholder + '}}').join(value);
        anyValue = anyValue || value !== '';
    }
    if (!anyValue) return '';

    return result
        .replace(/<style.*?>.*?<\/style>/gis, '')
        .replace(/{{widget.*?}}/gis, '')
        .replace(/(<([^>]+)>)/gi, '');
}

/**
 * The post name of a sibling field: `product[name]` for placeholder `name` beside `product[sku]`.
 *
 * @param {string} fieldName This field's post name.
 * @param {string} code The placeholder's attribute code.
 * @returns {string}
 */
export function siblingName(fieldName: string, code: string): string {
    const bracket = fieldName.lastIndexOf('[');

    return bracket === -1 ? code : fieldName.slice(0, bracket) + '[' + code + ']';
}

/**
 * Keep `field` filled from its mask until the admin types their own value.
 *
 * @param {MaskedField} field The field's reactive state.
 * @param {string} mask
 * @param {boolean} refillWhenCleared Refill as soon as the admin empties the field.
 */
export function followMask(field: MaskedField, mask: string, refillWhenCleared = false): void {
    const placeholders = maskPlaceholders(mask);
    if (placeholders.length === 0 || !window.Alpine?.effect) return;

    let written = '';
    let lastFilled: string | null = null;
    window.Alpine.effect(() => {
        const store = window.Alpine.store('nebulaModels') as NebulaModelStore | undefined;
        const values: Record<string, string> = {};
        for (const code of placeholders) {
            const source = store?.get('field:' + siblingName(field.fieldName, code)) as { value?: unknown } | null | undefined;
            values[code] = source?.value === undefined || source.value === null ? '' : String(source.value);
        }

        // Returning before the value is read keeps clearing the field from counting as a source change.
        // `Alpine.raw()` cannot do that here: a component's `this` is a merged proxy it does not unwrap.
        const filled = fillMask(mask, values);
        if (!refillWhenCleared && filled === lastFilled) return;
        lastFilled = filled;

        const current = String(field.value ?? '');
        if (current !== '' && current !== written) return;

        written = filled;
        field.value = written;
    });
}
