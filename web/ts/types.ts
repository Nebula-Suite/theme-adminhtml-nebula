/**
 * Nebula public contracts. Mirrors the JSON schemas under
 * app/code/Nebula/Component/schemas/ and adds the runtime-only types
 * (models, validation context) that never appear in JSON.
 */

// ─── Alpine global surface ────────────────────────────────────────────────

import type { Alpine as AlpineModule } from 'alpinejs';

declare global {
    // eslint-disable-next-line no-var -- Alpine binds this global at bundle-init time.
    var Alpine: AlpineModule;

    interface Window {
        Alpine: AlpineModule;
        Nebula?: NebulaGlobal;
        NebulaField?: NebulaFieldFactory;
        /**
         * Legacy admin calls the root template's shims swallowed on this page
         * (`require()`, `define()`, `Fieldset.*`, `fireEvent()`, …), recorded by
         * root.phtml, shown by `components/inert-notice.ts` in developer mode.
         */
        NebulaInertCalls?: Array<{ shim: string; caller: string }>;
        nebulaToast?: (type: ToastType, message: string) => void;
        NebulaDirective?: NebulaDirectiveApi;
        /**
         * Translated strings for the bundles, emitted by
         * Nebula\Component\ViewModel\Translations before nebula-core.js.
         * Keyed by the English source string; absent or empty on en_US, which
         * is why `t()` falls back to its argument rather than to a key.
         */
        NebulaI18n?: Record<string, string>;
    }
}

// ─── Core contracts ────────────────────────────────────────────────────────

export type Primitive = string | number | boolean | null;

export interface SerializedPair {
    name: string;
    value: Primitive;
}

export interface NebulaModel {
    serialize(): SerializedPair[];
    validate?(): boolean;
    destroy?(): void;
    /**
     * A field model's current value. Optional because a composite model (a
     * section, a repeater) serializes from its own state and has none — those
     * are the models `snapshotAll` skips rather than inventing a value for.
     */
    value?: unknown;
}

// ─── Validation ───────────────────────────────────────────────────────────

export type ValidationRuleFn = (value: unknown, param: unknown) => boolean;

export interface ValidationRulesObject {
    label?: string;
    required?: boolean;
    number?: boolean;
    email?: boolean;
    min?: number | string;
    max?: number | string;
    minLength?: number | string;
    maxLength?: number | string;
    pattern?: string;
    [custom: string]: unknown;
}

export type SnippetValidator = (form: HTMLFormElement) => HTMLElement[] | void;

export interface NebulaGlobal {
    /**
     * Translate a string the way Nebula's own bundles do: looked up in
     * `window.NebulaI18n` (emitted server-side), the source string is the key,
     * `%1`…`%n` are Magento placeholders. A module adds its own strings through
     * `Nebula\Component\Api\V1\JsPhrasesProviderInterface`.
     */
    t?: (text: string, ...args: Array<string | number>) => string;
    validateField?: (input: HTMLElement) => boolean;
    validateForm?: (form: HTMLFormElement) => boolean;
    validateValue?: (value: unknown, rules: ValidationRulesObject | null | undefined) => string | null;
    registerValidator?: (fn: SnippetValidator) => void;
    clearFieldError?: (field: HTMLElement) => void;
    setFieldError?: (field: HTMLElement, message: string) => void;
    rule?: (name: string, fn: ValidationRuleFn, msg?: string) => void;
    modal?: (config?: ModalConfig) => Record<string, unknown>;
    confirm?: (options: ConfirmOptions) => Promise<boolean>;
    /** Ask for a string in the admin's own dialog. Resolves null on cancel. */
    prompt?: (options: PromptOptions) => Promise<string | null>;
    /** POST a state-changing admin action with the form_key (POST-only controllers). */
    postAction?: (url: string) => void;
    upsell?: (options: UpsellOptions) => void;
    showSaveLoader?: () => void;
    hideSaveLoader?: () => void;
    /** True while the category tree has an unsaved drag reorder / re-parent pending. */
    categoryReorderDirty?: boolean;
    /**
     * Whether this install is in developer mode, set by `root.phtml` before the bundle loads.
     *
     * The one thing it is for: letting a shim that swallowed something say so. A merchant cannot
     * act on any of it, and a compatibility shim that goes quiet is how nine features shipped
     * absent rather than broken. Never gate BEHAVIOUR on this — only diagnostics, or developer
     * mode stops being the same product.
     */
    developerMode?: boolean;

    /**
     * Whether this administrator sees the inert-call notice pill (#325).
     *
     * Their own choice, defaulting to developer mode when they have never made one.
     * Absent on a page rendered by a theme that does not emit it, which is why every
     * read falls back rather than treating undefined as false.
     *
     * The pill only. The console warnings the shims emit ignore this, deliberately.
     */
    inertNotice?: boolean;
}

export interface NebulaDirectiveOpenOptions {
    directive?: string;
}

export interface NebulaDirectiveVariableMeta {
    label: string;
    group: string;
    directive: string;
}

export interface NebulaDirectiveWidgetMeta {
    name: string;
    description: string;
    placeholderUrl: string;
}

export interface NebulaDirectiveMeta {
    variables?: Record<string, NebulaDirectiveVariableMeta>;
    widgets?: Record<string, NebulaDirectiveWidgetMeta>;
}

export interface NebulaDirectiveApi {
    openVariable?(options?: NebulaDirectiveOpenOptions): Promise<string | null>;
    openWidget?(options?: NebulaDirectiveOpenOptions): Promise<string | null>;
    meta?: NebulaDirectiveMeta;
}

// ─── Field factories ──────────────────────────────────────────────────────

export interface NebulaFieldConfig {
    fieldName?: string;
    value?: unknown;
    default?: unknown;
    disabled?: boolean;
    required?: boolean;
    validation?: ValidationRulesObject;
    options?: FieldOption[];
    [extra: string]: unknown;
}

export interface NebulaFieldBase extends NebulaModel {
    value: unknown;
    fieldName: string;
    disabled: boolean;
    /** Posts its value while disabled: a field with "Use Default Value" at store view, as core's form does. */
    postsWhileDisabled?: boolean;
    required: boolean;
    validation: ValidationRulesObject;
    error: string | null;
    _modelKey: string | null;
    init(): void;
}

export interface NebulaFieldFactory {
    base(config?: NebulaFieldConfig): NebulaFieldBase;
}

// ─── Modal mixin ──────────────────────────────────────────────────────────

export type ModalSize = 'sm' | 'md' | 'lg' | 'xl' | 'full';

export interface ModalConfig {
    title?: string;
    size?: ModalSize;
    steps?: string[];
    onOpen?: (this: ModalState) => void;
    onClose?: (this: ModalState) => void;
}

export interface ModalState {
    modalOpen: boolean;
    modalStep: number;
    modalSteps: string[];
    modalSize: ModalSize;
    modalTitle: string;
    openModal(): void;
    closeModal(): void;
    nextModalStep(canProceed?: (this: ModalState) => boolean): void;
    prevModalStep(): void;
    goToModalStep(index: number): void;
    readonly modalSizeClass: string;
    readonly isFirstModalStep: boolean;
    readonly isLastModalStep: boolean;
    readonly hasModalSteps: boolean;
    readonly currentModalStepLabel: string;
    readonly modalStepCount: number;
    // Alpine magics; only present when mixed into a component:
    $el?: HTMLElement;
    $nextTick?: (cb: () => void) => void;
    $refs?: Record<string, HTMLElement>;
}

// ─── Toast ────────────────────────────────────────────────────────────────

export type ToastType = 'success' | 'error' | 'warning' | 'notice';

// ─── Confirm dialog ───────────────────────────────────────────────────────

export interface PromptOptions {
    title: string;
    /** Optional sentence above the field. */
    message?: string;
    /** Label on the field itself. Defaults to the title. */
    label?: string;
    /** Starting value. A rename passes the current name; a new name passes nothing. */
    value?: string;
    placeholder?: string;
    /**
     * 'password' masks the field and tells the password manager it is a new
     * secret rather than a username. Default 'text'.
     */
    inputType?: 'text' | 'password';
    confirmText?: string;
    cancelText?: string;
    /**
     * Return a message to refuse the value and keep the dialog open, or null to accept.
     * Runs against the trimmed string. This is what replaces "prompt, then alert why not".
     */
    validate?: (value: string) => string | null;
}

export interface ConfirmOptions {
    title: string;
    message: string;
    confirmText?: string;
    cancelText?: string;
    danger?: boolean;
    /**
     * One button instead of two: a refusal the admin has to read and acknowledge, with
     * nothing to decide. Replaces the `alert()` calls that were not just messages.
     */
    acknowledge?: boolean;
}

// ─── Pro upsell dialog ──────────────────────────────────────────────────────

export interface UpsellOptions {
    title: string;
    message: string;
    /** CTA button label; defaults to "Upgrade to Nebula Pro". */
    ctaLabel?: string;
    /** Where the CTA links to (opens in a new tab). */
    ctaUrl: string;
    /** Badge text in the header; defaults to "PRO". */
    badge?: string;
}

// ─── Grid ─────────────────────────────────────────────────────────────────

export interface GridConfig {
    filters?: string;
    formKey: string;
    /** Total rows matching the current filters across all pages (stringified int). Enables "select all matching" for mass actions that resolve their selection server-side. */
    totalCount?: string;
    /** Grid definition id; namespaces the per-user column-visibility store. */
    gridId?: string;
    /** JSON array of the user-hideable column keys (for the show/hide-all actions). */
    hideableColumns?: string;
    /** JSON array of column keys that start hidden until the user shows them (`hiddenByDefault` in the definition). Only used when this grid has no stored choice yet. */
    defaultHiddenColumns?: string;
    /** JSON array of the current admin user's saved views for this grid, each `{view_id,name,is_default,config}`. */
    savedViews?: string;
    /** The current admin user's default saved-view id for this grid (stringified int). */
    defaultViewId?: string;
    /** Endpoint that creates/updates a saved view (also used to rename one). Falls back to a relative `nebula/gridView/save` when omitted. */
    /**
     * This grid's URL with no state on it: route plus scope params only.
     *
     * Supplied by the block, because reconstructing it on the client is not safe: `page` is both a
     * grid state key and, on `cms/page/index`, a route segment.
     */
    gridBaseUrl?: string;
    saveViewUrl?: string;
    /** Endpoint that deletes a saved view. Falls back to a relative `nebula/gridView/delete` when omitted. */
    deleteViewUrl?: string;
    /** Endpoint that marks a saved view as the default. Falls back to a relative `nebula/gridView/setDefault` when omitted. */
    setDefaultViewUrl?: string;
}

export type ColumnType = 'text' | 'date' | 'price' | 'thumbnail' | 'badge' | 'actions';

export interface BadgeOption {
    label: string;
    class: 'success' | 'error' | 'warning' | 'info' | 'neutral';
}

export interface RowAction {
    label: string;
    url: string;
}

export interface ColumnDefinition {
    label: string;
    type?: ColumnType;
    renderer?: string;
    position: number;
    sortable?: boolean;
    searchable?: boolean;
    filter?: false | 'text' | 'select' | 'range' | 'date';
    filterOptions?: Record<string, string>;
    filterOptionsSource?: string;
    options?: Record<string, BadgeOption>;
    actions?: RowAction[];
}

export interface MassActionDefinition {
    id: string;
    label: string;
    url: string;
    confirm?: string;
}

// ─── Form / EAV ───────────────────────────────────────────────────────────

export interface FieldOption {
    value: string | null;
    label: string;
    conditionClass?: string;
    options?: FieldOption[];
}

export interface FieldValidationConstraints {
    required?: boolean;
    pattern?: string;
    min?: number | string;
    max?: number | string;
    minLength?: number;
    maxLength?: number;
}

export type FieldType =
    | 'text'
    | 'textarea'
    | 'wysiwyg'
    | 'select'
    | 'multiselect'
    | 'toggle'
    | 'checkbox'
    | 'number'
    | 'date'
    | 'color'
    | 'hidden';

export interface FieldDefinition {
    id: string;
    type: FieldType;
    label?: string;
    name?: string;
    value?: unknown;
    default?: unknown;
    disabled?: boolean;
    required?: boolean;
    position?: number;
    validation?: FieldValidationConstraints;
    options?: FieldOption[];
    [extra: string]: unknown;
}

// ─── Filter (snippet / grid filter widgets) ───────────────────────────────

export interface FilterDefinition {
    field: string;
    label?: string;
    type: 'text' | 'select' | 'range' | 'date';
    options?: FieldOption[];
    default?: unknown;
}

// ─── Rule editor ──────────────────────────────────────────────────────────

export type RuleInputType = 'string' | 'numeric' | 'date' | 'select' | 'boolean' | 'multiselect' | 'grid' | 'category' | 'product';

export interface RuleAttribute {
    value: string;
    label: string;
    inputType?: RuleInputType;
    conditionClass?: string;
    options?: FieldOption[];
}

export interface RuleConditionTypeOption {
    value: string;
    label: string;
}

export interface RuleConditionData {
    type?: string;
    aggregator?: 'all' | 'any';
    attribute?: string | null;
    /** Which item of a configurable or bundle the attribute is read from: "parent" or "children". */
    attribute_scope?: string | null;
    operator?: string | null;
    value?: string | number | boolean | null | (string | number)[];
    conditions?: RuleConditionData[] | Record<string, RuleConditionData>;
    /** Settings of condition types the editor does not know. */
    [setting: string]: unknown;
}

export type RuleType = 'catalog' | 'sales' | 'sales_actions';

export interface RuleEditorConfig {
    availableAttributes?: RuleAttribute[];
    conditionTypes?: RuleConditionTypeOption[];
    ruleType?: RuleType;
    fieldPrefix?: string;
    /** Which of the form's trees this editor holds: names the posted fields and the store entry. */
    modelKey?: 'conditions' | 'actions';
    /** Condition class of a new group. */
    combineClass?: string;
    conditions?: RuleConditionData;
    registerModel?: boolean;
    /** Generic selection endpoint for the SKU product picker (source=catalog_product). */
    productSearchUrl?: string;
    /** Resolve endpoint to hydrate stored SKUs to product names for the chips. */
    productResolveUrl?: string;
    formKey?: string;
}

export interface RuleNode {
    id: string;
    type: 'combine' | 'leaf';
    className: string;
    aggregator: 'all' | 'any';
    attribute: string | null;
    operator: string;
    value: string;
    inputType: RuleInputType;
    children: RuleNode[];
    /** The condition as stored, without its children. Gone once another attribute is chosen. */
    loaded?: RuleConditionData;
}
