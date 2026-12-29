/**
 * Nebula Rule Editor — Alpine.js condition tree editor.
 *
 * Uses event delegation for interactions inside x-html rendered content.
 * All interactive elements use data-action attributes instead of Alpine directives.
 */

import { t } from './i18n';
import type { NebulaModelStore } from './models';
import type {
    FieldOption,
    RuleAttribute,
    RuleConditionData,
    RuleConditionTypeOption,
    RuleEditorConfig,
    RuleInputType,
    RuleNode,
    RuleType,
    SerializedPair,
} from './types';

/**
 * Above this many options a single-value condition swaps its plain <select> for the searchable
 * picker. A dropdown is the right control for Yes/No or a handful of formats; it stops being one
 * at Size (20 options) or Category (38), where finding a value means scrolling a list you cannot
 * filter. The threshold rather than an always-modal rule is the same call `nebulaMultiselectUi`
 * already makes with its `compactThreshold`.
 */
const SEARCHABLE_OPTION_THRESHOLD = 10;

const OPERATORS_BY_INPUT: Record<RuleInputType, string[]> = {
    string: ['==', '!=', '>=', '>', '<=', '<', '{}', '!{}', '()', '!()'],
    numeric: ['==', '!=', '>=', '>', '<=', '<', '()', '!()'],
    date: ['==', '>=', '<='],
    select: ['==', '!=', '<=>'],
    boolean: ['==', '!=', '<=>'],
    multiselect: ['{}', '!{}', '()', '!()'],
    category: ['==', '!=', '()', '!()', '<=>'],
    grid: ['()', '!()'],
    product: ['==', '!=', '{}', '!{}', '()', '!()'],
};

const OPERATOR_LABELS: Record<string, string> = {
    '==': 'is',
    '!=': 'is not',
    '>=': 'equals or greater than',
    '>': 'greater than',
    '<=': 'equals or less than',
    '<': 'less than',
    '{}': 'contains',
    '!{}': 'does not contain',
    '()': 'is one of',
    '!()': 'is not one of',
    '<=>': 'is undefined',
};

let _moduleIdCounter = 0;
function _moduleNextId(): string {
    return 'n' + String(++_moduleIdCounter);
}

function getInputType(code: string | null | undefined, attrs: RuleAttribute[]): RuleInputType {
    if (!code) return 'string';
    const a = attrs.find((x) => x.value === code);
    return (a?.inputType ?? 'string') as RuleInputType;
}

export function getOperatorsForType(type: RuleInputType): { value: string; label: string }[] {
    return (OPERATORS_BY_INPUT[type] ?? OPERATORS_BY_INPUT.string).map((c) => ({
        value: c,
        label: OPERATOR_LABELS[c] ?? c,
    }));
}

/** Loaded keys the editor posts itself, or that Magento works out again on every load. */
const HANDLED_KEYS = ['type', 'aggregator', 'value', 'conditions', 'is_value_processed'];

/**
 * Magento writes an aggregator on every group and on no other condition. An empty group has no
 * `conditions` key.
 *
 * @param {RuleConditionData} data a stored condition
 * @returns {boolean}
 */
function isGroup(data: RuleConditionData): boolean {
    return 'aggregator' in data || data.conditions != null || /\\Combine$/.test(data.type ?? '');
}

/**
 * A stored setting as the text a field shows and a form posts.
 *
 * @param {unknown} raw
 * @returns {string}
 */
function settingText(raw: unknown): string {
    if (raw == null || raw === false) return '';
    return raw === true ? '1' : String(raw);
}

/**
 * Magento stores "Quantity in cart (Parent Only)" as attribute and scope, and lists it as
 * `parent::quote_item_qty`.
 *
 * @param {RuleConditionData} data a stored condition
 * @returns {string | null} the attribute's code in the attribute list
 */
function listedAttribute(data: RuleConditionData): string | null {
    if (data.attribute == null) return null;
    return data.attribute_scope ? data.attribute_scope + '::' + data.attribute : data.attribute;
}

/**
 * @param {RuleConditionData} data a stored condition
 * @param {RuleAttribute[]} attrs the attributes the editor offers
 * @param {() => string} nextIdFn
 * @param {boolean} isRoot the root is a group whatever its data holds
 * @returns {RuleNode}
 */
export function buildNode(
    data: RuleConditionData,
    attrs: RuleAttribute[],
    nextIdFn: () => string = _moduleNextId,
    isRoot = false,
): RuleNode {
    const isCombine = isRoot || isGroup(data);
    const attribute = listedAttribute(data);
    const { conditions, ...loaded } = data;
    return {
        id: nextIdFn(),
        type: isCombine ? 'combine' : 'leaf',
        className: data.type ?? '',
        aggregator: data.aggregator || 'all',
        attribute,
        operator: data.operator || '==',
        value: isCombine && data.value === undefined ? '1' : settingText(data.value),
        inputType: isCombine ? 'string' : getInputType(attribute, attrs),
        children: isCombine
            ? Object.values(conditions ?? {}).map((c) => buildNode(c, attrs, nextIdFn))
            : [],
        loaded,
    };
}

/**
 * Adds a loaded setting as it was stored. A null or false one is left out, which Magento reads
 * back as the same.
 *
 * @param {SerializedPair[]} pairs
 * @param {string} name
 * @param {unknown} raw
 * @returns {void}
 */
function pushLoaded(pairs: SerializedPair[], name: string, raw: unknown): void {
    if (raw == null || raw === false) return;
    if (typeof raw === 'object') {
        Object.entries(raw).forEach(([key, entry]) => pushLoaded(pairs, name + '[' + key + ']', entry));
        return;
    }
    pairs.push({ name, value: settingText(raw) });
}

/**
 * Posts every setting a node was loaded with, also the ones the editor does not show. Only a
 * setting changed in the editor posts the editor's own value.
 *
 * @param {RuleNode} node
 * @param {string} path
 * @param {string} prefix
 * @param {SerializedPair[]} pairs receives the fields
 * @param {'conditions' | 'actions'} modelKey
 * @returns {void}
 */
export function serializeNode(
    node: RuleNode,
    path: string,
    prefix: string,
    pairs: SerializedPair[],
    modelKey: 'conditions' | 'actions' = 'conditions',
): void {
    const p = prefix + '[' + modelKey + '][' + path + ']';
    const loaded: RuleConditionData = node.loaded ?? {};
    const handled = [...HANDLED_KEYS];
    pairs.push({ name: p + '[type]', value: node.className });

    if (node.type === 'combine') {
        pairs.push({ name: p + '[aggregator]', value: node.aggregator });
        pairs.push({ name: p + '[value]', value: node.value });
        // A subselection reads both without checking that they were posted.
        for (const key of ['attribute', 'operator'] as const) {
            if (key in loaded) pairs.push({ name: p + '[' + key + ']', value: settingText(loaded[key]) });
        }
        handled.push('attribute', 'operator');
    } else {
        const [attribute, scope] = (node.attribute ?? '').split('::').reverse();
        const shown = { attribute: attribute ?? '', operator: node.operator, value: node.value };
        const unchanged = {
            attribute: node.attribute === listedAttribute(loaded),
            operator: node.operator === (loaded.operator || '=='),
            value: node.value === settingText(loaded.value),
        };
        for (const key of ['attribute', 'operator', 'value'] as const) {
            if (node.loaded && unchanged[key]) {
                pushLoaded(pairs, p + '[' + key + ']', loaded[key]);
            } else {
                pairs.push({ name: p + '[' + key + ']', value: shown[key] });
            }
        }
        if (scope) pairs.push({ name: p + '[attribute_scope]', value: scope });
        handled.push('attribute', 'operator', 'attribute_scope');
    }

    for (const [key, raw] of Object.entries(loaded)) {
        if (!handled.includes(key)) pushLoaded(pairs, p + '[' + key + ']', raw);
    }

    node.children.forEach((child, i) => {
        serializeNode(child, path + '--' + String(i + 1), prefix, pairs, modelKey);
    });
}

export function findNodeByPath(root: RuleNode, pathStr: string): RuleNode | null {
    if (pathStr === 'root') return root;
    // Paths emitted by the render functions look like `root.children[0].children[1]`.
    // The leading `root` segment is optional for legacy callers — treat both the
    // bare `children[0]` and `root.children[0]` forms as starting at `root`.
    const parts = pathStr.split('.').filter((p) => p !== 'root');
    let node: RuleNode | null = root;
    for (const part of parts) {
        const m = part.match(/^children\[(\d+)\]$/);
        if (m && node && node.children) {
            const idx = parseInt(m[1] ?? '0', 10);
            node = node.children[idx] ?? null;
        } else {
            return null;
        }
    }
    return node;
}

const _escEl = document.createElement('div');
function esc(str: unknown): string {
    _escEl.textContent = str == null ? '' : String(str);
    return _escEl.innerHTML;
}

interface RuleEditorState {
    rootNode: RuleNode | null;
    availableAttributes: RuleAttribute[];
    conditionTypes: RuleConditionTypeOption[];
    ruleType: RuleType;
    fieldPrefix: string;
    init(): void;
    serialize(): SerializedPair[];
    renderTree(): string;
        getValueMode(node: RuleNode): 'hidden' | 'select' | 'multiselect' | 'text';
    _rerender(): void;
    _handleClick(e: Event): void;
    _handleChange(e: Event): void;
    _handleInput(e: Event): void;
    _renderCombine(node: RuleNode, depth: number, path: string): string;
    _renderLeaf(node: RuleNode, index: number, parentPath: string, nodePath: string): string;
    // --- SKU product picker (for attributes with inputType 'product') ---
    productSearchUrl: string;
    productResolveUrl: string;
    formKey: string;
    skuLabels: Record<string, string>;
    pickerOpen: boolean;
    pickerTargetPath: string;
    pickerQuery: string;
    pickerResults: SelectionRow[];
    pickerSearching: boolean;
    pickerPage: number;
    pickerHasMore: boolean;
    openProductPicker(path: string): void;
    pickerSearch(): void;
    pickerLoadMore(): void;
    _pickerFetch(append: boolean): void;
    pickerAddSku(row: SelectionRow): void;
    _renderSkuChips(node: RuleNode, path: string): string;
    _renderOptionChips(node: RuleNode, path: string): string;
    _renderSingleValuePicker(node: RuleNode, path: string, opts: FieldOption[]): string;
    _hydrateSkuLabels(): void;
    optionPickerOpen: boolean;
    optionPickerPath: string;
    optionPickerQuery: string;
    optionPickerLabel: string;
    optionPickerOptions: FieldOption[];
    optionPickerSingle: boolean;
    openOptionPicker(path: string, single?: boolean): void;
    optionPickerToggle(value: string | number): void;
    optionPickerIsSelected(value: string | number): boolean;
    readonly optionPickerFiltered: FieldOption[];
    $el?: HTMLElement;
    $nextTick?: (cb: () => void) => void;
}

interface SelectionRow {
    sku?: string;
    [key: string]: unknown;
}

/**
 * @param {RuleNode} node a group
 * @returns {boolean} whether the group matches when its conditions fail
 */
function isFalseGroup(node: RuleNode): boolean {
    return !node.attribute && (node.value === '0' || node.value === '');
}

function defaultCombineClass(ruleType: RuleType): string {
    return ruleType === 'sales'
        ? 'Magento\\SalesRule\\Model\\Rule\\Condition\\Combine'
        : 'Magento\\CatalogRule\\Model\\Rule\\Condition\\Combine';
}

/**
 * Stores a value the field on screen already shows. It writes past Alpine's proxy, because a
 * reactive write redraws the tree and replaces the input under the caret.
 *
 * @param {RuleNode} node the condition the field belongs to
 * @param {string} value the field's current value
 * @returns {void}
 */
function storeShownValue(node: RuleNode, value: string): void {
    const raw = window.Alpine?.raw?.(node) ?? node;
    raw.value = value;
}

export function createRuleEditor(config: RuleEditorConfig = {}): RuleEditorState {
    let idCounter = 0;
    function nextId(): string {
        return 'n' + String(++idCounter);
    }

    const availableAttributes = config.availableAttributes ?? [];
    const conditionTypes = config.conditionTypes ?? [];
    const ruleType = config.ruleType ?? 'catalog';
    const fieldPrefix = config.fieldPrefix ?? 'rule';
    const modelKey = config.modelKey ?? 'conditions';
    const combineClass = config.combineClass ?? defaultCombineClass(ruleType);
    const productSearchUrl = config.productSearchUrl ?? '';
    const productResolveUrl = config.productResolveUrl ?? '';
    const formKey = config.formKey ?? '';

    const state: RuleEditorState = {
        rootNode: null,
        availableAttributes,
        conditionTypes,
        ruleType,
        fieldPrefix,
        productSearchUrl,
        productResolveUrl,
        formKey,
        skuLabels: {},
        pickerOpen: false,
        pickerTargetPath: '',
        pickerQuery: '',
        pickerResults: [],
        pickerSearching: false,
        pickerPage: 1,
        pickerHasMore: false,
        optionPickerOpen: false,
        optionPickerPath: '',
        optionPickerQuery: '',
        optionPickerLabel: '',
        optionPickerOptions: [],
        optionPickerSingle: false,

        init(this: RuleEditorState): void {
            if (config.conditions && config.conditions.type) {
                this.rootNode = buildNode(config.conditions, this.availableAttributes, nextId, true);
            } else {
                this.rootNode = {
                    id: nextId(),
                    type: 'combine',
                    className: combineClass,
                    aggregator: 'all',
                    attribute: null,
                    operator: '==',
                    value: '1',
                    inputType: 'string',
                    children: [],
                };
            }

            const models = window.Alpine?.store('nebulaModels') as NebulaModelStore | undefined;
            if (config.registerModel !== false && models) {
                models.register('section:' + modelKey, {
                    serialize: () => this.serialize(),
                });
            }

            const self = this;
            this.$nextTick?.(() => {
                const el = self.$el;
                if (!el) return;
                el.addEventListener('change', (e) => self._handleChange(e));
                el.addEventListener('click', (e) => self._handleClick(e));
                el.addEventListener('input', (e) => self._handleInput(e));
            });
            this._hydrateSkuLabels();
        },

        serialize(this: RuleEditorState): SerializedPair[] {
            const pairs: SerializedPair[] = [];
            if (this.rootNode) serializeNode(this.rootNode, '1', this.fieldPrefix, pairs, modelKey);
            return pairs;
        },

        _rerender(this: RuleEditorState): void {
            this.rootNode = JSON.parse(JSON.stringify(this.rootNode)) as RuleNode;
        },

        _handleClick(this: RuleEditorState, e: Event): void {
            if (!this.rootNode) return;
            const target = e.target as HTMLElement | null;
            if (!target) return;
            const btn = target.closest<HTMLElement>('[data-action]');
            if (!btn) return;
            const action = btn.dataset['action'];
            const path = btn.dataset['path'] ?? 'root';
            const parent = findNodeByPath(this.rootNode, path === 'root' ? 'root' : path);

            if (action === 'add-condition' && parent) {
                const cls = this.conditionTypes.length ? this.conditionTypes[0]!.value : '';
                parent.children.push({
                    id: nextId(),
                    type: 'leaf',
                    className: cls,
                    aggregator: 'all',
                    attribute: null,
                    operator: '==',
                    value: '',
                    inputType: 'string',
                    children: [],
                });
                this._rerender();
            } else if (action === 'add-group' && parent) {
                parent.children.push({
                    id: nextId(),
                    type: 'combine',
                    className: combineClass,
                    aggregator: 'all',
                    attribute: null,
                    operator: '==',
                    value: '1',
                    inputType: 'string',
                    children: [],
                });
                this._rerender();
            } else if (action === 'remove') {
                const parentPath = btn.dataset['parent'];
                const idx = parseInt(btn.dataset['index'] ?? 'NaN', 10);
                if (!parentPath) return;
                const parentNode = findNodeByPath(
                    this.rootNode,
                    parentPath === 'root' ? 'root' : parentPath,
                );
                if (parentNode && !isNaN(idx)) {
                    parentNode.children.splice(idx, 1);
                    this._rerender();
                }
            } else if (action === 'pick-options') {
                this.openOptionPicker(path);
            } else if (action === 'pick-single') {
                this.openOptionPicker(path, true);
            } else if (action === 'remove-option') {
                const val = btn.dataset['value'];
                const node = findNodeByPath(this.rootNode, path === 'root' ? 'root' : path);
                if (node && val !== undefined) {
                    const toks = node.value
                        ? String(node.value).split(',').map((s) => s.trim()).filter(Boolean)
                        : [];
                    node.value = toks.filter((t) => t !== val).join(',');
                    this._rerender();
                }
            } else if (action === 'pick-products') {
                this.openProductPicker(path);
            } else if (action === 'remove-sku') {
                const val = btn.dataset['value'];
                const node = findNodeByPath(this.rootNode, path === 'root' ? 'root' : path);
                if (node && val) {
                    const toks = node.value
                        ? String(node.value).split(',').map((s) => s.trim()).filter(Boolean)
                        : [];
                    node.value = toks.filter((t) => t !== val).join(', ');
                    this._rerender();
                }
            }
        },

        _handleChange(this: RuleEditorState, e: Event): void {
            if (!this.rootNode) return;
            const el = e.target as (HTMLInputElement | HTMLSelectElement) | null;
            if (!el) return;
            const role = el.dataset['role'];
            if (!role) return;
            const path = el.dataset['path'];
            if (!path) return;
            const node = findNodeByPath(this.rootNode, path === 'root' ? 'root' : path);
            if (!node) return;

            if (role === 'aggregator') {
                node.aggregator = el.value === 'any' ? 'any' : 'all';
                this._rerender();
            } else if (role === 'attribute') {
                node.attribute = el.value;
                delete node.loaded;
                node.inputType = getInputType(el.value, this.availableAttributes);
                const attrDef = this.availableAttributes.find((a) => a.value === el.value);
                if (attrDef && attrDef.conditionClass) {
                    node.className = attrDef.conditionClass;
                }
                // Category defaults to "is one of" rather than the first operator in the list.
                // A landing page targets a set of categories far more often than exactly one, and
                // "is" would otherwise hand the author a dropdown of every category on the store
                // when the picker is one operator away. Both operators still work.
                const ops = getOperatorsForType(node.inputType);
                const preferred = node.inputType === 'category' ? '()' : null;
                node.operator = preferred && ops.some((o) => o.value === preferred)
                    ? preferred
                    : (ops.length ? ops[0]!.value : '==');
                node.value = '';
                this._rerender();
            } else if (role === 'operator') {
                node.operator = el.value;
                if (el.value === '<=>') node.value = '';
                this._rerender();
            } else if (role === 'value') {
                if (el instanceof HTMLSelectElement && el.multiple) {
                    storeShownValue(node, Array.from(el.selectedOptions).map((o) => o.value).join(','));
                } else {
                    storeShownValue(node, el.value);
                }
            }
        },

        _handleInput(this: RuleEditorState, e: Event): void {
            if (!this.rootNode) return;
            const el = e.target as HTMLInputElement | null;
            if (!el) return;
            if (el.dataset['role'] === 'value') {
                const path = el.dataset['path'];
                if (!path) return;
                const node = findNodeByPath(this.rootNode, path === 'root' ? 'root' : path);
                if (node) storeShownValue(node, el.value);
            }
        },

        renderTree(this: RuleEditorState): string {
            if (!this.rootNode) {
                return '<div class="nebula-rule-editor__loading">' + t('Loading conditions...') + '</div>';
            }
            return this._renderCombine(this.rootNode, 0, 'root');
        },

        _renderCombine(this: RuleEditorState, node: RuleNode, depth: number, path: string): string {
            const indent = depth > 0 ? 'ml-6 mt-2' : '';
            const nested = depth === 0 ? '' : ' nebula-rule-group--nested';
            let h = '<div class="nebula-rule-group' + nested + ' ' + indent + ' space-y-2">';

            h += '<div class="nebula-rule-group__head">';
            h += '<span class="nebula-rule-text--label">' + t('If') + '</span>';
            h +=
                '<select data-role="aggregator" data-path="' +
                esc(path) +
                '" class="nebula-control nebula-control--sm nebula-control--inline font-semibold">' +
                '<option value="all"' +
                (node.aggregator === 'all' ? ' selected' : '') +
                '>' + t('ALL') + '</option>' +
                '<option value="any"' +
                (node.aggregator === 'any' ? ' selected' : '') +
                '>' + t('ANY') + '</option>' +
                '</select>';
            h += '<span class="nebula-rule-text">' + t('of these conditions are') + '</span>';
            h += '<span class="nebula-rule-text--strong">' + (isFalseGroup(node) ? t('FALSE') : t('TRUE')) + '</span>';
            h += '<span class="nebula-rule-text--punct">:</span>';

            if (depth > 0) {
                const parentPath = path.substring(0, path.lastIndexOf('.'));
                const idxMatch = path.match(/\[(\d+)\]$/);
                const idx = idxMatch ? idxMatch[1] : undefined;
                if (idx !== undefined) {
                    h +=
                        '<button type="button" data-action="remove" data-parent="' +
                        esc(parentPath) +
                        '" data-index="' +
                        idx +
                        '" class="nebula-link-action nebula-link-action--danger ms-auto p-1" title="' +
                        t('Remove group') +
                        '">' +
                        '<svg width="16" height="16" xmlns="http://www.w3.org/2000/svg" fill="none" viewBox="0 0 24 24" stroke-width="2" stroke="currentColor">' +
                        '<path stroke-linecap="round" stroke-linejoin="round" d="M6 18 18 6M6 6l12 12"/></svg></button>';
                }
            }
            h += '</div>';

            for (let i = 0; i < node.children.length; i++) {
                const childPath = path + '.children[' + i + ']';
                const child = node.children[i];
                if (!child) continue;
                if (child.type === 'combine') {
                    h += this._renderCombine(child, depth + 1, childPath);
                } else {
                    h += this._renderLeaf(child, i, path, childPath);
                }
            }

            h += '<div class="nebula-rule-group__foot">';
            h +=
                '<button type="button" data-action="add-condition" data-path="' +
                esc(path) +
                '" class="nebula-btn nebula-btn--ghost nebula-btn--xs">' +
                '<svg width="14" height="14" xmlns="http://www.w3.org/2000/svg" fill="none" viewBox="0 0 24 24" stroke-width="2" stroke="currentColor">' +
                '<path stroke-linecap="round" stroke-linejoin="round" d="M12 4.5v15m7.5-7.5h-15"/></svg>' +
                t('Condition') + '</button>';
            h +=
                '<button type="button" data-action="add-group" data-path="' +
                esc(path) +
                '" class="nebula-btn nebula-btn--ghost nebula-btn--dashed nebula-btn--xs">' +
                '<svg width="14" height="14" xmlns="http://www.w3.org/2000/svg" fill="none" viewBox="0 0 24 24" stroke-width="2" stroke="currentColor">' +
                '<path stroke-linecap="round" stroke-linejoin="round" d="M12 4.5v15m7.5-7.5h-15"/></svg>' +
                t('Group') + '</button>';
            h += '</div></div>';
            return h;
        },

        _renderLeaf(
            this: RuleEditorState,
            node: RuleNode,
            index: number,
            parentPath: string,
            nodePath: string,
        ): string {
            let h = '<div class="nebula-rule-leaf ms-6 mt-1">';

            h +=
                '<select data-role="attribute" data-path="' +
                esc(nodePath) +
                '" class="nebula-control nebula-control--sm nebula-control--inline">' +
                '<option value="">' + t('-- select --') + '</option>';
            this.availableAttributes.forEach((a) => {
                h +=
                    '<option value="' +
                    esc(a.value) +
                    '"' +
                    (a.value === node.attribute ? ' selected' : '') +
                    '>' +
                    esc(a.label) +
                    '</option>';
            });
            h += '</select>';

            if (node.attribute) {
                const ops = getOperatorsForType(node.inputType);
                h +=
                    '<select data-role="operator" data-path="' +
                    esc(nodePath) +
                    '" class="nebula-control nebula-control--sm nebula-control--inline">';
                ops.forEach((op) => {
                    h +=
                        '<option value="' +
                        esc(op.value) +
                        '"' +
                        (op.value === node.operator ? ' selected' : '') +
                        '>' +
                        esc(op.label) +
                        '</option>';
                });
                h += '</select>';

                if (node.operator !== '<=>') {
                    const attr = this.availableAttributes.find((a) => a.value === node.attribute);
                    const opts = attr?.options ?? [];
                    const mode = this.getValueMode(node);
                    const isProduct = attr?.inputType === 'product';
                    // "contains" operators are pattern matches, not a product list.
                    const isPattern = node.operator === '{}' || node.operator === '!{}';

                    if (isProduct && !isPattern) {
                        h += this._renderSkuChips(node, nodePath);
                    } else if (mode === 'select' && opts.length > SEARCHABLE_OPTION_THRESHOLD) {
                        h += this._renderSingleValuePicker(node, nodePath, opts);
                    } else if (mode === 'select' && opts.length) {
                        h +=
                            '<select data-role="value" data-path="' +
                            esc(nodePath) +
                            '" class="nebula-control nebula-control--sm nebula-control--inline">' +
                            '<option value="">--</option>';
                        opts.forEach((o) => {
                            h +=
                                '<option value="' +
                                esc(o.value) +
                                '"' +
                                (String(o.value) === String(node.value) ? ' selected' : '') +
                                '>' +
                                esc(o.label) +
                                '</option>';
                        });
                        h += '</select>';
                    } else if (mode === 'multiselect' && opts.length) {
                        h += this._renderOptionChips(node, nodePath);
                    } else {
                        h +=
                            '<input type="text" data-role="value" data-path="' +
                            esc(nodePath) +
                            '" value="' +
                            esc(node.value) +
                            '" class="nebula-control nebula-control--sm nebula-control--inline w-36">';
                    }
                }
            }

            h +=
                '<button type="button" data-action="remove" data-parent="' +
                esc(parentPath) +
                '" data-index="' +
                String(index) +
                '" class="nebula-link-action nebula-link-action--danger ms-auto p-1 flex-shrink-0" title="' +
                t('Remove') +
                '">' +
                '<svg width="16" height="16" xmlns="http://www.w3.org/2000/svg" fill="none" viewBox="0 0 24 24" stroke-width="2" stroke="currentColor">' +
                '<path stroke-linecap="round" stroke-linejoin="round" d="M6 18 18 6M6 6l12 12"/></svg></button>';

            h += '</div>';
            return h;
        },

        getValueMode(_node: RuleNode): 'hidden' | 'select' | 'multiselect' | 'text' {
            if (_node.operator === '<=>') return 'hidden';
            const t = _node.inputType;
            if (t === 'category') {
                return _node.operator === '()' || _node.operator === '!()' ? 'multiselect' : 'select';
            }
            if (t === 'select' || t === 'boolean') return 'select';
            if (t === 'multiselect') return 'multiselect';
            return 'text';
        },

        openProductPicker(this: RuleEditorState, path: string): void {
            this.pickerTargetPath = path;
            this.pickerQuery = '';
            this.pickerResults = [];
            this.pickerPage = 1;
            this.pickerHasMore = false;
            this.pickerOpen = true;
            this._pickerFetch(false);
        },

        pickerSearch(this: RuleEditorState): void {
            this.pickerPage = 1;
            this._pickerFetch(false);
        },

        pickerLoadMore(this: RuleEditorState): void {
            if (this.pickerSearching || !this.pickerHasMore) return;
            this.pickerPage += 1;
            this._pickerFetch(true);
        },

        _pickerFetch(this: RuleEditorState, append: boolean): void {
            if (!this.productSearchUrl) return;
            this.pickerSearching = true;
            const node = this.rootNode
                ? findNodeByPath(this.rootNode, this.pickerTargetPath === 'root' ? 'root' : this.pickerTargetPath)
                : null;
            const exclude = node && node.value ? String(node.value) : '';
            const params = new URLSearchParams({
                source: 'catalog_product',
                q: this.pickerQuery,
                page: String(this.pickerPage),
                limit: '15',
                exclude,
                form_key: this.formKey,
            });

            fetch(this.productSearchUrl + '?' + params.toString(), {
                headers: { 'X-Requested-With': 'XMLHttpRequest' },
                credentials: 'same-origin',
            })
                .then((resp) => resp.json() as Promise<{ items?: SelectionRow[]; hasMore?: boolean }>)
                .then((data) => {
                    const rows = data.items ?? [];
                    this.pickerResults = append ? this.pickerResults.concat(rows) : rows;
                    this.pickerHasMore = data.hasMore ?? false;
                    this.pickerSearching = false;
                })
                .catch(() => {
                    this.pickerSearching = false;
                });
        },

        pickerAddSku(this: RuleEditorState, row: SelectionRow): void {
            if (!this.rootNode) return;
            const sku = String(row.sku ?? '').trim();
            if (sku === '') return;
            this.skuLabels[sku] = String((row as { name?: unknown }).name ?? sku);
            const node = findNodeByPath(
                this.rootNode,
                this.pickerTargetPath === 'root' ? 'root' : this.pickerTargetPath,
            );
            if (!node) return;
            // SKU condition value is a comma list; Magento trims each entry for the
            // "is one of" operator, so a readable ", " join is safe.
            const current = node.value
                ? String(node.value).split(',').map((s) => s.trim()).filter(Boolean)
                : [];
            if (!current.includes(sku)) {
                current.push(sku);
                node.value = current.join(', ');
            }
            this.pickerResults = this.pickerResults.filter((r) => String(r.sku ?? '') !== sku);
            this._rerender();
        },

        /**
         * Values for an option-valued attribute, as removable chips plus a browse button.
         *
         * A native `<select multiple>` was the previous rendering, and on an attribute with more
         * than a handful of options it is a ~50px scrolling box: the selection is not visible
         * without scrolling, ctrl-click is the only way to add one, and a stray plain click wipes
         * every other choice. Chips make the selection readable at a glance and each removal
         * explicit, which is the same reason the SKU picker beside this renders chips.
         */
        _renderOptionChips(
            this: RuleEditorState,
            node: RuleNode,
            path: string,
        ): string {
            const attr = this.availableAttributes.find((a) => a.value === node.attribute);
            const opts = attr?.options ?? [];
            const sel = node.value
                ? String(node.value).split(',').map((s) => s.trim()).filter(Boolean)
                : [];

            let h = '<div class="nebula-chip-row">';
            sel.forEach((tok) => {
                const opt = opts.find((o) => String(o.value) === tok);
                h +=
                    '<span class="nebula-chip nebula-chip--accent" title="' +
                    esc(tok) +
                    '">' +
                    esc(opt ? opt.label : tok) +
                    '<button type="button" data-action="remove-option" data-path="' +
                    esc(path) +
                    '" data-value="' +
                    esc(tok) +
                    '" class="nebula-chip__remove" title="' +
                    t('Remove') +
                    '">' +
                    '<svg class="h-3 w-3" xmlns="http://www.w3.org/2000/svg" fill="none" viewBox="0 0 24 24" stroke-width="2.5" stroke="currentColor"><path stroke-linecap="round" stroke-linejoin="round" d="M6 18 18 6M6 6l12 12"/></svg>' +
                    '</button></span>';
            });
            h +=
                '<button type="button" data-action="pick-options" data-path="' +
                esc(path) +
                '" class="nebula-btn nebula-btn--primary nebula-btn--xs">' +
                '<svg class="h-3.5 w-3.5" xmlns="http://www.w3.org/2000/svg" fill="none" viewBox="0 0 24 24" stroke-width="2" stroke="currentColor"><path stroke-linecap="round" stroke-linejoin="round" d="M12 4.5v15m7.5-7.5h-15"/></svg>' +
                t('Choose') + '</button>';
            h += '</div>';
            return h;
        },

        /**
         * One value, shown as its label, with a button to change it through the same searchable
         * picker the multi-value rows use. No remove button: a single-value condition with no value
         * is what "--" already means, and clearing it is choosing a different one.
         */
        _renderSingleValuePicker(
            this: RuleEditorState,
            node: RuleNode,
            path: string,
            opts: FieldOption[],
        ): string {
            const current = node.value !== '' && node.value !== null && node.value !== undefined
                ? opts.find((o) => String(o.value) === String(node.value))
                : undefined;

            return '<div class="nebula-chip-row">'
                + (current
                    ? '<span class="nebula-chip nebula-chip--accent">' + esc(current.label) + '</span>'
                    : '<span class="nebula-chip">' + t('Not set') + '</span>')
                + '<button type="button" data-action="pick-single" data-path="'
                + esc(path)
                + '" class="nebula-btn nebula-btn--primary nebula-btn--xs">'
                + '<svg class="h-3.5 w-3.5" xmlns="http://www.w3.org/2000/svg" fill="none" viewBox="0 0 24 24" stroke-width="2" stroke="currentColor"><path stroke-linecap="round" stroke-linejoin="round" d="m21 21-5.2-5.2M17 11a6 6 0 1 1-12 0 6 6 0 0 1 12 0Z"/></svg>'
                + t('Choose') + '</button>'
                + '</div>';
        },

        openOptionPicker(this: RuleEditorState, path: string, single = false): void {
            const node = findNodeByPath(this.rootNode!, path === 'root' ? 'root' : path);
            const attr = node
                ? this.availableAttributes.find((a) => a.value === node.attribute)
                : undefined;
            this.optionPickerPath = path;
            this.optionPickerQuery = '';
            this.optionPickerLabel = attr?.label ?? '';
            this.optionPickerOptions = attr?.options ?? [];
            this.optionPickerSingle = single;
            this.optionPickerOpen = true;
        },

        get optionPickerFiltered(): FieldOption[] {
            const term = this.optionPickerQuery.trim().toLowerCase();
            if (!term) return this.optionPickerOptions;
            return this.optionPickerOptions.filter(
                (o) => String(o.label ?? '').toLowerCase().includes(term),
            );
        },

        optionPickerIsSelected(this: RuleEditorState, value: string | number): boolean {
            const node = this.rootNode
                ? findNodeByPath(
                    this.rootNode,
                    this.optionPickerPath === 'root' ? 'root' : this.optionPickerPath,
                )
                : null;
            if (!node || !node.value) return false;
            return String(node.value)
                .split(',')
                .map((s) => s.trim())
                .includes(String(value));
        },

        /** Toggle one option on the node the picker was opened for. */
        optionPickerToggle(this: RuleEditorState, value: string | number): void {
            if (!this.rootNode) return;
            const node = findNodeByPath(
                this.rootNode,
                this.optionPickerPath === 'root' ? 'root' : this.optionPickerPath,
            );
            if (!node) return;

            const key = String(value);

            // A single-value condition replaces rather than accumulates, and closes: there is
            // nothing further to pick, so leaving the modal open would be a second click for
            // nothing.
            if (this.optionPickerSingle) {
                node.value = key;
                this.optionPickerOpen = false;
                this._rerender();
                return;
            }

            const toks = node.value
                ? String(node.value).split(',').map((s) => s.trim()).filter(Boolean)
                : [];
            node.value = toks.includes(key)
                ? toks.filter((tok) => tok !== key).join(',')
                : [...toks, key].join(',');

            this._rerender();
        },

        _renderSkuChips(this: RuleEditorState, node: RuleNode, path: string): string {
            const tokens = node.value
                ? String(node.value).split(',').map((s) => s.trim()).filter(Boolean)
                : [];
            let h = '<div class="nebula-chip-row">';
            tokens.forEach((tok) => {
                const label = this.skuLabels[tok] ?? tok;
                h +=
                    '<span class="nebula-chip nebula-chip--accent" title="' +
                    esc(tok) +
                    '">' +
                    esc(label) +
                    '<button type="button" data-action="remove-sku" data-path="' +
                    esc(path) +
                    '" data-value="' +
                    esc(tok) +
                    '" class="nebula-chip__remove" title="' +
                    t('Remove') +
                    '">' +
                    '<svg width="12" height="12" xmlns="http://www.w3.org/2000/svg" fill="none" viewBox="0 0 24 24" stroke-width="2.5" stroke="currentColor"><path stroke-linecap="round" stroke-linejoin="round" d="M6 18 18 6M6 6l12 12"/></svg>' +
                    '</button></span>';
            });
            h +=
                '<button type="button" data-action="pick-products" data-path="' +
                esc(path) +
                '" class="nebula-btn nebula-btn--primary nebula-btn--xs">' +
                '<svg width="14" height="14" xmlns="http://www.w3.org/2000/svg" fill="none" viewBox="0 0 24 24" stroke-width="2" stroke="currentColor"><path stroke-linecap="round" stroke-linejoin="round" d="M12 4.5v15m7.5-7.5h-15"/></svg>' +
                t('Products') + '</button>';
            h += '</div>';
            return h;
        },

        _hydrateSkuLabels(this: RuleEditorState): void {
            if (!this.rootNode || !this.productResolveUrl) return;
            const skus = new Set<string>();
            const walk = (n: RuleNode): void => {
                if (n.type === 'leaf' && n.attribute === 'sku' && n.value) {
                    String(n.value).split(',').map((s) => s.trim()).filter(Boolean).forEach((s) => skus.add(s));
                }
                n.children.forEach(walk);
            };
            walk(this.rootNode);
            if (skus.size === 0) return;

            const params = new URLSearchParams({
                source: 'catalog_product',
                values: Array.from(skus).join(','),
                form_key: this.formKey,
            });
            fetch(this.productResolveUrl + '?' + params.toString(), {
                headers: { 'X-Requested-With': 'XMLHttpRequest' },
                credentials: 'same-origin',
            })
                .then((resp) => resp.json() as Promise<{ items?: SelectionRow[] }>)
                .then((data) => {
                    (data.items ?? []).forEach((row) => {
                        const sku = String(row.sku ?? '');
                        if (sku) this.skuLabels[sku] = String((row as { name?: unknown }).name ?? sku);
                    });
                    this._rerender();
                })
                .catch(() => {
                    // labels just fall back to the raw SKU
                });
        },
    };

    return state;
}

export function registerRuleEditor(): void {
    document.addEventListener('alpine:init', () => {
        window.Alpine.data('nebulaRuleEditor', (config: RuleEditorConfig = {}) =>
            createRuleEditor(config),
        );
    });
}
