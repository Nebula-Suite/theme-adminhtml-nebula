/**
 * `nebulaConfigurableEditor` — the configurable product's variations, edited in place.
 *
 * One editor instead of core's four-step wizard: pick attributes and values, and the table below is
 * always the product of that selection. Rows are keyed by their value combination, so a child
 * that already exists keeps its id through any reconfigure, and only combinations with no child
 * become new products.
 *
 * Posts core's own contract (`Helper\Plugin\Configurable`, `UpdateConfigurations`):
 * `attributes[]`, `product[configurable_attributes_data]`, `associated_product_ids_serialized` for
 * the children kept, and `configurable-matrix-serialized` for new rows and edited children only.
 */

import type { NebulaModelStore } from '../../models';
import type { SerializedPair } from '../../types';

/** Magento's own status values; disabled is 2, not 0. */
export const STATUS_ENABLED = 1;
export const STATUS_DISABLED = 2;

export interface AttributeOption {
    value: string;
    label: string;
}

export interface EditorAttribute {
    id: string;
    code: string;
    label: string;
    /** False when the attribute is outside the product's attribute set; core adds it on save. */
    inSet: boolean;
    options: AttributeOption[];
}

export interface SelectedAttribute {
    id: string;
    code?: string;
    label: string;
    position: number;
    values: string[];
    /** Store view only: the label follows the default scope. */
    useDefault?: boolean;
    /** Store view only: the default-scope label, posted as `label` so core sees no change. */
    defaultLabel?: string;
}

/** A file from `catalog/product_gallery/upload`, still in the tmp media folder. */
export interface UploadedImage {
    file: string;
    url: string;
}

export interface StoredChild {
    id: number;
    sku: string;
    name: string;
    price: string;
    qty: string;
    weight: string;
    status: number;
    thumbnail?: string;
    values: Record<string, string>;
}

export interface VariationRow {
    key: string;
    id: number | null;
    sku: string;
    name: string;
    price: string;
    qty: string;
    weight: string;
    status: number;
    thumbnail: string;
    /** A newly uploaded image for this row, posted through the matrix; null keeps the stored one. */
    image: UploadedImage | null;
    values: Record<string, string>;
    errors: Record<string, string>;
}

export interface ConfigurableEditorConfig {
    attributes: EditorAttribute[];
    selected: SelectedAttribute[];
    children: StoredChild[];
    attributeSetId: number;
    parentSku?: string;
    parentName?: string;
    parentPrice?: string;
    parentWeight?: string;
    canEditPrice?: boolean;
    productEditUrl?: string;
    isStoreView?: boolean;
    createOptionsUrl?: string;
    candidatesUrl?: string;
    imageUploadUrl?: string;
    suggestAttributesUrl?: string;
    newAttributeUrl?: string;
    formKey?: string;
}

type Snapshot = Pick<VariationRow, 'sku' | 'name' | 'price' | 'weight' | 'status'> & { image: string };

const SECTION_MARKER = 'configurable';

/**
 * @param {VariationRow|StoredChild} row
 * @returns {Snapshot}
 */
function snapshot(row: Omit<Snapshot, 'image'> & { image?: UploadedImage | null; qty?: string }): Snapshot {
    return {
        sku: row.sku,
        name: row.name,
        price: row.price,
        weight: row.weight,
        status: row.status,
        image: row.image?.file ?? '',
    };
}

/**
 * @param {unknown} value
 * @returns {number}
 */
function status(value: unknown): number {
    return Number(value) === STATUS_DISABLED ? STATUS_DISABLED : STATUS_ENABLED;
}

/**
 * @param {string} name Field model name, e.g. `product[sku]`.
 * @returns {string|null} The live value of that field on the page, or null when it is not there.
 */
function liveField(name: string): string | null {
    const models = window.Alpine?.store('nebulaModels') as NebulaModelStore | undefined;
    const model = models?.get('field:' + name) as { value?: unknown } | null | undefined;
    return model && model.value !== undefined && model.value !== null ? String(model.value) : null;
}

/** The price field's model, as the section drives it. */
interface PriceModel {
    value: unknown;
    disabled: boolean;
    postsWhileDisabled?: boolean;
}

/**
 * The product's own Price follows the variations, as core's `price-configurable` component does: while the
 * product has variations the children carry the price, so it is disabled, emptied and posted empty; without
 * any it is an ordinary required price. Re-evaluated live, so adding the first variation or removing the last
 * one switches it without a save.
 *
 * The price it empties is kept on the editor, because a variation added afterwards is seeded from it.
 *
 * @param {{ rows: unknown[], clearedPrice: string }} editor The editor's reactive state.
 */
export function followPrice(editor: { rows: unknown[]; clearedPrice: string }): void {
    let original: { disabled: boolean; postsWhileDisabled: boolean } | null = null;
    window.Alpine?.effect?.(() => {
        const models = window.Alpine?.store('nebulaModels') as NebulaModelStore | undefined;
        const price = models?.get('field:product[price]') as PriceModel | null | undefined;
        if (!price) return;

        // What the field rendered with (a store view's "Use Default Value" posts while disabled), restored
        // once the last variation goes.
        const raw = (window.Alpine?.raw?.(price) ?? price) as PriceModel;
        original ??= { disabled: raw.disabled, postsWhileDisabled: raw.postsWhileDisabled === true };

        const hasVariations = editor.rows.length > 0;
        price.disabled = hasVariations || original.disabled;
        price.postsWhileDisabled = hasVariations || original.postsWhileDisabled;
        if (hasVariations) {
            const current = String(raw.value ?? '');
            if (current !== '') editor.clearedPrice = current;
            price.value = '';
        }
    });
}

/**
 * @param {ConfigurableEditorConfig} config
 */
export function createConfigurableEditor(config: ConfigurableEditorConfig) {
    const t = (s: string): string => window.Nebula?.t?.(s) ?? s;
    const originals = new Map<number, Snapshot>();
    const storedIds = new Set<number>();

    const editor = {
        attributes: config.attributes,
        selected: config.selected
            .slice()
            .sort((a, b) => a.position - b.position)
            .map((s) => ({ ...s, values: s.values.slice(), useDefault: Boolean(s.useDefault) })),
        rows: [] as VariationRow[],
        /** The Price the editor emptied when variations appeared; a variation added later starts from it. */
        clearedPrice: '',
        /** Stored children whose combination is no longer selected; they are unlinked, never deleted. */
        unlinked: [] as VariationRow[],
        /** Combinations the merchant removed by hand, so a later selection change does not recreate them. */
        excluded: new Set<string>(),
        attributeToAdd: '',
        productEditUrl: config.productEditUrl ?? '',
        isStoreView: config.isStoreView ?? false,
        candidateQuery: '',
        candidates: [] as StoredChild[],
        searching: false,
        pickerOpen: false,
        bulkScope: '',

        init(): void {
            const models = window.Alpine?.store('nebulaModels') as NebulaModelStore | undefined;
            models?.register('section:configurable', this);
            followPrice(this);
        },

        destroy(): void {
            const models = window.Alpine?.store('nebulaModels') as NebulaModelStore | undefined;
            models?.unregister('section:configurable');
        },

        attribute(id: string): EditorAttribute | undefined {
            return this.attributes.find((a) => a.id === id);
        },

        optionLabel(attributeId: string, value: string): string {
            return this.attribute(attributeId)?.options.find((o) => o.value === value)?.label ?? value;
        },

        get addableAttributes(): EditorAttribute[] {
            const chosen = new Set(this.selected.map((s) => s.id));
            return this.attributes.filter((a) => !chosen.has(a.id));
        },

        /** @returns {number} Selected combinations with no row, which a Save leaves without a product. */
        get missingCombinations(): number {
            const have = new Set(this.rows.map((r) => r.key));
            return this.combinations().filter((v) => !have.has(this.keyOf(v))).length;
        },

        addMissingCombinations(): void {
            for (const values of this.combinations()) this.excluded.delete(this.keyOf(values));
            this.rebuild();
        },

        get orphanedChildren(): number {
            return this.unlinked.length;
        },

        /**
         * @param {Record<string, string>} values
         * @returns {string} Core's variationKey: the value ids in selection order, joined by '-'.
         */
        keyOf(values: Record<string, string>): string {
            return this.selected.map((s) => values[s.id] ?? '').join('-');
        },

        isSelected(attributeId: string, value: string): boolean {
            return this.selected.find((s) => s.id === attributeId)?.values.includes(value) ?? false;
        },

        addAttribute(id: string): void {
            const attribute = this.attribute(id);
            if (!attribute || this.selected.some((s) => s.id === id)) return;
            this.selected.push({
                id,
                code: attribute.code,
                label: attribute.label,
                position: this.selected.length,
                values: [],
                useDefault: false,
            });
            this.attributeToAdd = '';
            this.rebuild();
        },

        removeAttribute(id: string): void {
            this.selected = this.selected.filter((s) => s.id !== id).map((s, i) => ({ ...s, position: i }));
            this.rebuild();
        },

        toggleValue(attributeId: string, value: string): void {
            const entry = this.selected.find((s) => s.id === attributeId);
            if (!entry) return;
            const attribute = this.attribute(attributeId);
            const at = entry.values.indexOf(value);
            if (at >= 0) {
                entry.values.splice(at, 1);
            } else {
                entry.values.push(value);
                // Keep values in the attribute's own option order, which is the order core shows them.
                const order = attribute?.options.map((o) => o.value) ?? [];
                entry.values.sort((a, b) => order.indexOf(a) - order.indexOf(b));
            }
            this.rebuild();
        },

        /**
         * Recompute the table from the selection. Every row, stored or new, whose values are all still
         * selected stays as it is, edits included; a stored child that no longer fits is unlinked;
         * each combination with no row becomes a new one, unless the merchant removed it.
         */
        rebuild(): void {
            const complete = this.selected.length > 0 && this.selected.every((s) => s.values.length > 0);
            const fits = (row: VariationRow): boolean =>
                this.selected.length > 0 && this.selected.every((s) => s.values.includes(row.values[s.id] ?? ''));

            const pool = [...this.rows, ...this.unlinked];
            const kept: VariationRow[] = [];
            const unlinked: VariationRow[] = [];
            for (const row of pool) {
                if (complete && fits(row)) {
                    row.key = this.keyOf(row.values);
                    kept.push(row);
                } else if (row.id !== null) {
                    unlinked.push(row);
                }
            }

            if (complete) {
                const have = new Set(kept.map((r) => r.key));
                for (const values of this.combinations()) {
                    const key = this.keyOf(values);
                    if (have.has(key) || this.excluded.has(key)) continue;
                    kept.push(this.newRow(values));
                    have.add(key);
                }
            }

            const order = this.combinations().map((v) => this.keyOf(v));
            kept.sort((a, b) => order.indexOf(a.key) - order.indexOf(b.key));
            this.rows = kept;
            this.unlinked = unlinked;
        },

        /** @returns {Array<Record<string, string>>} Every combination of the selected values. */
        combinations(): Array<Record<string, string>> {
            let combos: Array<Record<string, string>> = [{}];
            for (const entry of this.selected) {
                combos = combos.flatMap((combo) => entry.values.map((value) => ({ ...combo, [entry.id]: value })));
            }
            return this.selected.length === 0 ? [] : combos;
        },

        /**
         * A configurable rarely carries a weight of its own, and core creates a child with no weight
         * as a virtual product, so a new row borrows the first weight its stored siblings have.
         *
         * @returns {string}
         */
        siblingWeight(): string {
            return config.children.find((c) => c.weight !== '')?.weight ?? '';
        },

        /**
         * @param {Record<string, string>} values
         * @returns {VariationRow}
         */
        newRow(values: Record<string, string>): VariationRow {
            const labels = this.selected.map((s) => this.optionLabel(s.id, values[s.id] ?? '').replace(/\s+/g, '-'));
            const sku = liveField('product[sku]') ?? config.parentSku ?? '';
            const name = liveField('product[name]') ?? config.parentName ?? '';
            return {
                key: this.keyOf(values),
                id: null,
                sku: [sku, ...labels].join('-'),
                name: [name, ...labels].join('-'),
                // `||`, not `??`: once variations empty the product's Price, the live value is '' rather than absent.
                price: liveField('product[price]') || this.clearedPrice || config.parentPrice || '',
                qty: '0',
                weight: liveField('product[weight]') || config.parentWeight || this.siblingWeight(),
                status: STATUS_ENABLED,
                thumbnail: '',
                image: null,
                values: { ...values },
                errors: {},
            };
        },

        async removeRow(index: number): Promise<void> {
            const row = this.rows[index];
            if (!row) return;
            this.excluded.add(row.key);
            this.rows.splice(index, 1);
            if (row.id !== null) this.unlinked.push(row);
        },

        restoreRow(index: number): void {
            const row = this.unlinked[index];
            if (!row) return;
            this.excluded.delete(this.keyOf(row.values));
            this.unlinked.splice(index, 1);
            this.rows.push(row);
            this.rebuild();
        },

        toggleStatus(row: VariationRow): void {
            row.status = row.status === STATUS_ENABLED ? STATUS_DISABLED : STATUS_ENABLED;
        },

        /**
         * @param {'price'|'qty'|'weight'} field
         * @param {string} value
         */
        applyToAll(field: 'price' | 'qty' | 'weight', value: string, scope = ''): void {
            if (value === '') return;
            this.rowsIn(scope)
                .filter((row) => field !== 'qty' || row.id === null)
                .forEach((row) => { row[field] = value; });
        },

        /**
         * @param {string} scope '' for every row, `<attributeId>:<value>` for the rows carrying that value,
         *        or `row:<key>` for one row.
         * @returns {VariationRow[]}
         */
        rowsIn(scope: string): VariationRow[] {
            if (scope === '') return this.rows;
            if (scope.startsWith('row:')) return this.rows.filter((r) => r.key === scope.slice(4));
            const [attributeId, value] = scope.split(':');
            return this.rows.filter((r) => r.values[attributeId ?? ''] === value);
        },

        /** @returns {Array<{value: string, label: string}>} The bulk scopes: every row, or one selected value. */
        get bulkScopes(): Array<{ value: string; label: string }> {
            const scopes = [{ value: '', label: t('All variations') }];
            for (const entry of this.selected) {
                for (const value of entry.values) {
                    scopes.push({ value: entry.id + ':' + value, label: entry.label + ': ' + this.optionLabel(entry.id, value) });
                }
            }
            return scopes;
        },

        /**
         * @param {UploadedImage} image
         * @param {string} scope See rowsIn().
         */
        setImage(image: UploadedImage, scope = ''): void {
            this.rowsIn(scope).forEach((row) => {
                row.image = { ...image };
                row.thumbnail = image.url;
            });
        },

        /**
         * Upload through core's product gallery endpoint; core copies a tmp file once per variation
         * (`VariationHandler::duplicateImagesForVariations()`), so one upload can serve many rows.
         *
         * @param {Event} event
         * @param {string} scope
         * @returns {Promise<string>} The problem in words, or ''.
         */
        async uploadImage(event: Event, scope = ''): Promise<string> {
            const input = event.target as HTMLInputElement;
            const file = input.files?.[0];
            input.value = '';
            if (!file || !config.imageUploadUrl) return '';
            const body = new FormData();
            body.append('image', file);
            body.append('form_key', config.formKey ?? '');
            try {
                const response = await fetch(config.imageUploadUrl, { method: 'POST', body, credentials: 'same-origin' });
                const result = await response.json() as { file?: string; url?: string; error?: string };
                if (!response.ok || result.error || !result.file) {
                    const message = result.error || t('The upload failed.');
                    window.nebulaToast?.('error', message);
                    return message;
                }
                this.setImage({ file: result.file, url: result.url ?? '' }, scope);
                return '';
            } catch {
                const message = t('The upload failed. Check your connection and try again.');
                window.nebulaToast?.('error', message);
                return message;
            }
        },

        /**
         * Link a product that already exists. Core allows one child per combination, so a stored
         * child holding it wins, and a value that is not selected is refused rather than selected,
         * which would add a whole column of new rows as a side effect.
         *
         * @param {StoredChild} product
         * @returns {string} Why it was refused, or ''.
         */
        linkExisting(product: StoredChild): string {
            const missing = this.selected.find((s) => !s.values.includes(product.values[s.id] ?? ''));
            if (missing) {
                return t('Its %1 is not one of the selected values.').replace('%1', missing.label);
            }
            const key = this.keyOf(product.values);
            const holder = this.rows.find((r) => r.key === key && r.id !== null);
            if (holder) {
                return t('%1 already holds this combination.').replace('%1', holder.sku);
            }
            if (this.rows.some((r) => r.id === product.id)) {
                return t('This product is already a variation.');
            }
            this.rows = this.rows.filter((r) => r.key !== key);
            this.excluded.delete(key);
            const row: VariationRow = {
                key,
                id: product.id,
                sku: product.sku,
                name: product.name,
                price: product.price,
                qty: product.qty,
                weight: product.weight,
                status: status(product.status),
                thumbnail: product.thumbnail ?? '',
                image: null,
                values: { ...product.values },
                errors: {},
            };
            originals.set(product.id, snapshot(row));
            this.rows.push(row);
            this.rebuild();
            return '';
        },

        async searchCandidates(): Promise<void> {
            if (!config.candidatesUrl || this.selected.length === 0) return;
            const params = new URLSearchParams();
            this.selected.forEach((s) => params.append('attributes[]', s.id));
            params.set('q', this.candidateQuery);
            params.set('exclude', this.rows.filter((r) => r.id !== null).map((r) => String(r.id)).join(','));
            this.searching = true;
            try {
                const glue = config.candidatesUrl.includes('?') ? '&' : '?';
                const response = await fetch(config.candidatesUrl + glue + params.toString(), { credentials: 'same-origin' });
                const result = await response.json() as { items?: StoredChild[] };
                this.candidates = result.items ?? [];
            } catch {
                this.candidates = [];
                window.nebulaToast?.('error', t('The search failed. Check your connection and try again.'));
            } finally {
                this.searching = false;
            }
        },

        /**
         * @param {StoredChild} product
         * @returns {string} Why the product cannot be linked now, or ''.
         */
        candidateProblem(product: StoredChild): string {
            const missing = this.selected.find((s) => !s.values.includes(product.values[s.id] ?? ''));
            if (missing) return t('Its %1 is not one of the selected values.').replace('%1', missing.label);
            const holder = this.rows.find((r) => r.key === this.keyOf(product.values) && r.id !== null);
            return holder ? t('%1 already holds this combination.').replace('%1', holder.sku) : '';
        },

        pickCandidate(product: StoredChild): void {
            const problem = this.linkExisting(product);
            if (problem !== '') {
                window.nebulaToast?.('error', problem);
                return;
            }
            this.candidates = this.candidates.filter((c) => c.id !== product.id);
        },

        /**
         * Pick up attributes created in another tab. Core's own suggestion endpoint returns every
         * attribute a configurable can use; the ones already listed keep their state.
         */
        async refreshAttributes(): Promise<void> {
            if (!config.suggestAttributesUrl) return;
            try {
                const glue = config.suggestAttributesUrl.includes('?') ? '&' : '?';
                const response = await fetch(config.suggestAttributesUrl + glue + 'label_part=', { credentials: 'same-origin' });
                const found = await response.json() as Record<string, { id: string | number; code: string; label: string; options: AttributeOption[] }>;
                for (const item of Object.values(found)) {
                    const id = String(item.id);
                    if (this.attribute(id)) continue;
                    this.attributes.push({
                        id,
                        code: item.code,
                        label: item.label,
                        inSet: false,
                        options: item.options
                            .filter((o) => String(o.value) !== '')
                            .map((o) => ({ value: String(o.value), label: String(o.label) })),
                    });
                }
            } catch {
                window.nebulaToast?.('error', t('The attribute list could not be refreshed.'));
            }
        },

        /**
         * Add a value to an attribute through core's own endpoint, then select it.
         *
         * @param {string} attributeId
         * @param {string} label
         * @returns {Promise<string>} The problem in words, or ''.
         */
        async createValue(attributeId: string, label: string): Promise<string> {
            const attribute = this.attribute(attributeId);
            const clean = label.trim();
            if (!attribute || clean === '') return t('Enter a value.');
            if (attribute.options.some((o) => o.label.trim().toLowerCase() === clean.toLowerCase())) {
                return t('%1 already has the value %2.').replace('%1', attribute.label).replace('%2', clean);
            }
            if (!config.createOptionsUrl) return t('Values cannot be added here.');

            const body = new FormData();
            body.append('form_key', config.formKey ?? '');
            body.append('options[0][label]', clean);
            body.append('options[0][is_new]', '1');
            body.append('options[0][attribute_id]', attributeId);
            body.append('options[0][id]', 'new-1');
            try {
                const response = await fetch(config.createOptionsUrl, { method: 'POST', body, credentials: 'same-origin' });
                const result = await response.json() as Record<string, string> & { error?: boolean; message?: string };
                const value = result['new-1'];
                if (!response.ok || result.error || !value) {
                    return result.message ?? t('The value could not be created.');
                }
                attribute.options.push({ value: String(value), label: clean });
                this.toggleValue(attributeId, String(value));
                return '';
            } catch {
                return t('The value could not be created. Check your connection and try again.');
            }
        },

        isChanged(row: VariationRow): boolean {
            if (row.id === null) return true;
            const before = originals.get(row.id);
            if (!before) return true;
            const now = snapshot(row);
            return (Object.keys(before) as Array<keyof Snapshot>).some((k) => String(before[k]) !== String(now[k]));
        },

        serialize(): SerializedPair[] {
            const pairs: SerializedPair[] = [{ name: 'nebula_sections[]', value: SECTION_MARKER }];
            const live = this.selected.filter((s) => s.values.length > 0);
            const complete = live.length === this.selected.length && live.length > 0;

            if (complete) {
                for (const entry of this.selected) {
                    const attribute = this.attribute(entry.id);
                    const p = 'product[configurable_attributes_data][' + entry.id + ']';
                    pairs.push({ name: 'attributes[]', value: entry.id });
                    pairs.push({ name: p + '[attribute_id]', value: entry.id });
                    pairs.push({ name: p + '[code]', value: attribute?.code ?? entry.code ?? '' });
                    pairs.push({ name: p + '[position]', value: entry.position });
                    if (this.isStoreView) {
                        // A label that differs makes core recreate the option and write the new label to
                        // store 0, so on a store view core gets the default back and SaveStoreLabels
                        // writes the store view's own row.
                        pairs.push({ name: p + '[label]', value: entry.defaultLabel ?? entry.label });
                        pairs.push({ name: p + '[store_label]', value: entry.label });
                        pairs.push({ name: p + '[use_default]', value: entry.useDefault ? '1' : '0' });
                    } else {
                        pairs.push({ name: p + '[label]', value: entry.label });
                    }
                    for (const value of entry.values) {
                        pairs.push({ name: p + '[values][' + value + '][value_index]', value });
                    }
                }
            }

            const rows = complete ? this.rows : [];
            const ids = rows.filter((r) => r.id !== null).map((r) => r.id as number);
            pairs.push({ name: 'associated_product_ids_serialized', value: JSON.stringify(ids) });

            const matrix = rows.filter((r) => this.isChanged(r)).map((row) => {
                const base: Record<string, unknown> = {
                    sku: row.sku,
                    name: row.name,
                    qty: row.qty,
                    weight: row.weight,
                    status: row.status,
                };
                // Left out, core keeps a variation's stored price.
                if (config.canEditPrice !== false) base['price'] = row.price;
                if (row.image) {
                    base['image'] = row.image.file;
                    base['media_gallery'] = {
                        images: { [row.image.file]: { position: 1, file: row.image.file, disabled: 0, label: '' } },
                    };
                }
                if (row.id !== null) {
                    // UpdateConfigurations turns qty into quantity_and_stock_status without is_in_stock,
                    // and on a multi-source shop that saves the child at 0, out of stock. Measured on MH01.
                    delete base['qty'];
                    return { id: row.id, newProduct: 0, was_changed: true, ...base };
                }
                const attributes: Record<string, string> = {};
                for (const entry of this.selected) {
                    attributes[this.attribute(entry.id)?.code ?? entry.code ?? entry.id] = row.values[entry.id] ?? '';
                }
                return {
                    newProduct: 1,
                    variationKey: row.key,
                    configurable_attribute: JSON.stringify(attributes),
                    ...base,
                };
            });
            pairs.push({ name: 'configurable-matrix-serialized', value: JSON.stringify(matrix) });
            pairs.push({ name: 'new-variations-attribute-set-id', value: config.attributeSetId });
            pairs.push({ name: 'affect_configurable_product_attributes', value: '1' });

            return pairs;
        },

        /**
         * Only rows that will be written are checked: new ones and edited children.
         *
         * @returns {boolean}
         */
        validate(): boolean {
            let valid = true;
            const skus = new Map<string, number>();
            for (const row of this.rows) {
                const sku = row.sku.trim().toLowerCase();
                skus.set(sku, (skus.get(sku) ?? 0) + 1);
            }

            for (const row of this.rows) {
                const errors: Record<string, string> = {};
                if (this.isChanged(row)) {
                    if (row.sku.trim() === '') errors['sku'] = t('Enter a SKU.');
                    else if ((skus.get(row.sku.trim().toLowerCase()) ?? 0) > 1) {
                        errors['sku'] = t('The SKU %1 is used by more than one variation.').replace('%1', row.sku.trim());
                    }
                    if (row.name.trim() === '') errors['name'] = t('Enter a name.');
                    const price = Number(row.price);
                    if (config.canEditPrice !== false && (row.price === '' || !Number.isFinite(price) || price < 0)) errors['price'] = t('Price must be zero or more.');
                    const qty = Number(row.qty === '' ? '0' : row.qty);
                    if (!Number.isFinite(qty)) errors['qty'] = t('Quantity must be a number.');
                    const weight = Number(row.weight === '' ? '0' : row.weight);
                    if (!Number.isFinite(weight) || weight < 0) errors['weight'] = t('Weight must be zero or more.');
                }
                row.errors = errors;
                if (Object.keys(errors).length > 0) valid = false;
            }

            const incomplete = this.selected.find((s) => s.values.length === 0);
            if (incomplete) valid = false;

            if (!valid) {
                window.nebulaToast?.('error', incomplete
                    ? t('Choose at least one value for %1, or remove the attribute.').replace('%1', incomplete.label)
                    : t('Some variations need attention.'));
            }

            return valid;
        },
    };

    for (const child of config.children) {
        storedIds.add(child.id);
        const row: VariationRow = {
            key: '',
            id: child.id,
            sku: child.sku,
            name: child.name,
            price: child.price,
            qty: child.qty,
            weight: child.weight,
            status: status(child.status),
            thumbnail: child.thumbnail ?? '',
            image: null,
            values: { ...child.values },
            errors: {},
        };
        originals.set(child.id, snapshot(row));
        editor.rows.push(row);
    }
    editor.rebuild();
    // A combination with no child at load is a gap the merchant left, not one to fill on the next
    // Save: a sparse matrix is common, and filling it would create products on an unchanged save.
    for (const row of editor.rows.filter((r) => r.id === null)) editor.excluded.add(row.key);
    editor.rows = editor.rows.filter((r) => r.id !== null);

    return editor;
}

export function registerConfigurableEditor(): void {
    const install = (): void => {
        window.Alpine?.data('nebulaConfigurableEditor', createConfigurableEditor);
    };

    if (window.Alpine) {
        install();
    } else {
        document.addEventListener('alpine:init', install);
    }
}
