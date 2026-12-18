/**
 * `nebulaOrderAddress` — native Billing/Shipping address panel behavior for the
 * order-create rebuild (R3/R4). One component instance drives one scope
 * ('billing' or 'shipping'); the same address-fields.phtml partial renders both
 * panels and the add-address dialog (R5).
 *
 * Responsibilities:
 *  - address-book select fills the scope's fields from the book JSON,
 *  - country change swaps the region select vs the free-text region input and
 *    toggles which one submits (disabled inputs are not posted),
 *  - a `complete` getter drives the panel's status chip,
 *  - `sameAsBilling` (shipping scope only, R4) copies the billing scope's values,
 *    hides the shipping grid, and keeps shipping_same_as_billing posted.
 *
 * The rendered input names are the exact legacy names, so Save is untouched. No
 * server round-trip happens on field edits; everything posts together on Submit.
 */

import { createModal } from '../modal';
import type { NebulaModelStore } from '../models';
import type { FieldOption, ModalState } from '../types';

interface AddressBookEntry {
    firstname: string;
    lastname: string;
    street0: string;
    country_id: string;
    region: string;
    region_id: string;
    city: string;
    postcode: string;
    telephone: string;
    vat_id: string;
    label: string;
}

interface AddressValues {
    firstname?: string;
    lastname?: string;
    street0?: string;
    country_id?: string;
    region?: string;
    region_id?: string;
    city?: string;
    postcode?: string;
    telephone?: string;
    vat_id?: string;
}

interface OrderAddressConfig {
    scope?: string;
    values?: AddressValues;
    regions?: Record<string, FieldOption[]>;
    book?: Record<string, AddressBookEntry>;
    sameAsBilling?: boolean;
}

interface OrderAddressState {
    scope: string;
    addressId: string;
    firstname: string;
    lastname: string;
    street0: string;
    countryId: string;
    region: string;
    regionId: string;
    city: string;
    postcode: string;
    telephone: string;
    vatId: string;
    vatMessage: string;
    vatValid: boolean;
    vatBusy: boolean;
    sameAsBilling: boolean;
    regions: Record<string, FieldOption[]>;
    book: Record<string, AddressBookEntry>;
    readonly currentRegions: FieldOption[];
    readonly hasRegions: boolean;
    readonly complete: boolean;
    readonly bookOptions: FieldOption[];
    readonly hasBook: boolean;
    readonly previewText: string;
    readonly billingComponent: OrderAddressState | null;
    readonly sameBillingPreview: string;
    readonly sameBillingValues: Required<AddressValues>;
    init(): void;
    destroy(): void;
    applyBook(): void;
    onCountryChange(): void;
    fillFrom(values: AddressValues): void;
    copyFromBilling(): void;
    onToggleSame(): void;
    validateVat(button: HTMLElement): Promise<void>;
}

interface VatAnswer {
    valid?: boolean;
    success?: boolean;
}

const REQUIRED: Array<keyof AddressValues> = [
    'firstname',
    'lastname',
    'street0',
    'country_id',
    'city',
    'postcode',
    'telephone',
];

export function createOrderAddress(config: OrderAddressConfig = {}): OrderAddressState {
    const v = config.values ?? {};

    const state: OrderAddressState = {
        scope: config.scope ?? 'billing',
        addressId: '',
        firstname: v.firstname ?? '',
        lastname: v.lastname ?? '',
        street0: v.street0 ?? '',
        countryId: v.country_id ?? '',
        region: v.region ?? '',
        regionId: v.region_id ?? '',
        city: v.city ?? '',
        postcode: v.postcode ?? '',
        telephone: v.telephone ?? '',
        vatId: v.vat_id ?? '',
        vatMessage: '',
        vatValid: false,
        vatBusy: false,
        sameAsBilling: config.sameAsBilling ?? false,
        regions: config.regions ?? {},
        book: config.book ?? {},

        get currentRegions(): FieldOption[] {
            return this.regions[this.countryId] ?? [];
        },

        get hasRegions(): boolean {
            return this.currentRegions.length > 0;
        },

        get complete(): boolean {
            for (const key of REQUIRED) {
                const map: Record<string, string> = {
                    firstname: this.firstname,
                    lastname: this.lastname,
                    street0: this.street0,
                    country_id: this.countryId,
                    city: this.city,
                    postcode: this.postcode,
                    telephone: this.telephone,
                };
                if (!(map[key] ?? '').trim()) {
                    return false;
                }
            }
            if (this.hasRegions && !this.regionId) {
                return false;
            }
            return true;
        },

        get bookOptions(): FieldOption[] {
            return Object.keys(this.book).map((id) => ({ value: id, label: this.book[id]?.label ?? id }));
        },

        get hasBook(): boolean {
            return Object.keys(this.book).length > 0;
        },

        get previewText(): string {
            const region = this.hasRegions
                ? this.currentRegions.find((r) => r.value === this.regionId)?.label ?? ''
                : this.region;
            const parts = [
                [this.firstname, this.lastname].filter(Boolean).join(' '),
                this.street0,
                [this.postcode, this.city].filter(Boolean).join(' '),
                region,
                this.countryId,
            ].filter((p) => p && p.trim());
            return parts.join(', ');
        },

        /** The billing-scope component (for same-as-billing on the shipping scope). */
        get billingComponent(): OrderAddressState | null {
            const models = window.Alpine?.store('nebulaModels') as NebulaModelStore | undefined;
            return (models?.get('order-address:billing') as unknown as OrderAddressState) ?? null;
        },

        /** Live preview of the billing address, shown when same-as-billing is on. */
        get sameBillingPreview(): string {
            return this.billingComponent?.previewText ?? '';
        },

        /**
         * The billing values, for the hidden mirror inputs the shipping panel posts
         * while same-as-billing is on.
         *
         * We post a real shipping address rather than asking the server to copy
         * billing over it. Core's setShippingAsBilling(1) does
         * shippingAddress->addData(billing->getData()), and the billing row carries
         * shipping_method null / shipping_amount 0 / shipping_description null, so
         * that merge wipes the priced shipping method off the quote. Save then
         * restores only the method, never the amount, and the placed order ends up
         * with a shipping method and no shipping charge. Proven by isolating the
         * single field: order #000000057 (flag omitted) charged 10.00 where
         * #000000055 and #000000056 (flag posted) charged 0.00.
         *
         * Mirroring client-side keeps the posted address always current, which the
         * "omit the flag" shortcut does not: with no flag and a method already set,
         * core skips the copy entirely and a later billing edit would ship to a
         * stale address.
         */
        get sameBillingValues(): Required<AddressValues> {
            const b = this.billingComponent;
            return {
                firstname: b?.firstname ?? '',
                lastname: b?.lastname ?? '',
                street0: b?.street0 ?? '',
                country_id: b?.countryId ?? '',
                region: b?.region ?? '',
                region_id: b?.regionId ?? '',
                city: b?.city ?? '',
                postcode: b?.postcode ?? '',
                telephone: b?.telephone ?? '',
                vat_id: b?.vatId ?? '',
            };
        },

        init(this: OrderAddressState): void {
            const models = window.Alpine?.store('nebulaModels') as NebulaModelStore | undefined;
            if (models) models.register('order-address:' + this.scope, this as unknown as never);
        },

        destroy(this: OrderAddressState): void {
            const models = window.Alpine?.store('nebulaModels') as NebulaModelStore | undefined;
            if (models) models.unregister('order-address:' + this.scope);
        },

        /** Fill this scope's fields from the selected address-book entry. */
        applyBook(this: OrderAddressState): void {
            const entry = this.addressId ? this.book[this.addressId] : undefined;
            if (!entry) {
                return;
            }
            this.fillFrom(entry);
        },

        /** Reset the region pair when the country changes manually. */
        onCountryChange(this: OrderAddressState): void {
            this.region = '';
            this.regionId = '';
        },

        /** Copy an arbitrary value map into this scope (book fill, same-as-billing). */
        fillFrom(this: OrderAddressState, values: AddressValues): void {
            this.firstname = values.firstname ?? '';
            this.lastname = values.lastname ?? '';
            this.street0 = values.street0 ?? '';
            this.countryId = values.country_id ?? '';
            this.region = values.region ?? '';
            this.regionId = values.region_id ?? '';
            this.city = values.city ?? '';
            this.postcode = values.postcode ?? '';
            this.telephone = values.telephone ?? '';
            this.vatId = values.vat_id ?? '';
        },

        /** Copy the current billing values into this (shipping) scope's fields. */
        copyFromBilling(this: OrderAddressState): void {
            const billing = this.billingComponent;
            if (!billing) {
                return;
            }
            this.fillFrom({
                firstname: billing.firstname,
                lastname: billing.lastname,
                street0: billing.street0,
                country_id: billing.countryId,
                region: billing.region,
                region_id: billing.regionId,
                city: billing.city,
                postcode: billing.postcode,
                telephone: billing.telephone,
                vat_id: billing.vatId,
            });
            this.addressId = '';
        },

        /**
         * Shipping same-as-billing toggle. When switching to a custom shipping
         * address, seed the editable grid from billing so the user starts from
         * the billing values rather than a blank form. When same-as-billing is
         * on, the hidden shipping_as_billing=1 flag makes the server copy
         * billing to shipping, so the (disabled) grid values are irrelevant.
         */
        onToggleSame(this: OrderAddressState): void {
            if (!this.sameAsBilling) {
                this.copyFromBilling();
            }
        },

        /**
         * Ask core's advanced VAT validator whether the typed number is valid for the selected
         * country and show the answer under the field. Core also offered to move the customer to
         * the group the number maps to; that prompt is not rebuilt, the group stays as chosen.
         *
         * @param button the Validate VAT Number button, carrying the url, store id and messages
         */
        async validateVat(this: OrderAddressState, button: HTMLElement): Promise<void> {
            const { url, storeId, validMessage, invalidMessage, failedMessage } = button.dataset;
            if (!url || this.vatBusy) {
                return;
            }

            const body = new URLSearchParams({
                country: this.countryId,
                vat: this.vatId,
                form_key: document.querySelector<HTMLInputElement>('[name=form_key]')?.value ?? '',
            });
            if (storeId) {
                body.set('store_id', storeId);
            }

            this.vatBusy = true;
            try {
                const resp = await fetch(url, {
                    method: 'POST',
                    headers: {
                        'Content-Type': 'application/x-www-form-urlencoded',
                        'X-Requested-With': 'XMLHttpRequest',
                    },
                    body,
                });
                const data = await resp.json() as VatAnswer;
                this.vatValid = data.valid === true;
                if (this.vatValid) {
                    this.vatMessage = validMessage ?? '';
                } else if (data.success === true) {
                    this.vatMessage = (invalidMessage ?? '').replace('%s', this.vatId);
                } else {
                    this.vatMessage = failedMessage ?? '';
                }
            } catch (e) {
                console.error('[nebula] VAT validation failed', e);
                this.vatValid = false;
                this.vatMessage = failedMessage ?? '';
            } finally {
                this.vatBusy = false;
            }
        },
    };

    return state;
}

interface AddAddressDialogConfig {
    regions?: Record<string, FieldOption[]>;
}

interface AddAddressDialogState extends ModalState {
    targetScope: string;
    firstname: string;
    lastname: string;
    street0: string;
    countryId: string;
    region: string;
    regionId: string;
    city: string;
    postcode: string;
    telephone: string;
    vatId: string;
    regions: Record<string, FieldOption[]>;
    readonly currentRegions: FieldOption[];
    readonly hasRegions: boolean;
    readonly canSave: boolean;
    onCountryChange(): void;
    openFor(scope: string): void;
    saveToScope(): void;
}

/**
 * The add-address dialog. A single native <dialog> at page level serves both
 * scopes: the "+ New" button in a panel dispatches nebula-add-address with its
 * scope, the dialog opens, and Save writes the entered address back into that
 * panel's component (client-side fill for parity; an optional saveAddress PRG
 * can persist to the customer address book later). Its own fields never post
 * (the template renders them nameless), so nothing collides with the panels.
 *
 * The address getters are written explicitly (not spread from
 * createOrderAddress) because object spread would flatten getters into static
 * values and break the region cascade's reactivity. The modal mixin is spread
 * because its reactive state (modalOpen) is a plain data property.
 */
export function createAddAddressDialog(config: AddAddressDialogConfig = {}): AddAddressDialogState {
    const modal = createModal({ size: 'md' });

    const state: AddAddressDialogState = {
        ...modal,
        targetScope: 'billing',
        firstname: '',
        lastname: '',
        street0: '',
        countryId: '',
        region: '',
        regionId: '',
        city: '',
        postcode: '',
        telephone: '',
        vatId: '',
        regions: config.regions ?? {},

        get currentRegions(): FieldOption[] {
            return this.regions[this.countryId] ?? [];
        },

        get hasRegions(): boolean {
            return this.currentRegions.length > 0;
        },

        get canSave(): boolean {
            if (
                !this.firstname.trim() ||
                !this.lastname.trim() ||
                !this.street0.trim() ||
                !this.countryId ||
                !this.city.trim() ||
                !this.postcode.trim() ||
                !this.telephone.trim()
            ) {
                return false;
            }
            return !(this.hasRegions && !this.regionId);
        },

        onCountryChange(this: AddAddressDialogState): void {
            this.region = '';
            this.regionId = '';
        },

        /** Open the dialog for a scope, seeding the country from that panel. */
        openFor(this: AddAddressDialogState, scope: string): void {
            this.targetScope = scope || 'billing';
            const models = window.Alpine?.store('nebulaModels') as NebulaModelStore | undefined;
            const target = models?.get('order-address:' + this.targetScope) as unknown as
                | OrderAddressState
                | null;
            this.firstname = '';
            this.lastname = '';
            this.street0 = '';
            this.region = '';
            this.regionId = '';
            this.city = '';
            this.postcode = '';
            this.telephone = '';
            this.vatId = '';
            this.countryId = target?.countryId ?? '';
            this.openModal();
        },

        /** Write the entered address into the target panel and close. */
        saveToScope(this: AddAddressDialogState): void {
            const models = window.Alpine?.store('nebulaModels') as NebulaModelStore | undefined;
            const target = models?.get('order-address:' + this.targetScope) as unknown as
                | OrderAddressState
                | null;
            if (target) {
                target.fillFrom({
                    firstname: this.firstname,
                    lastname: this.lastname,
                    street0: this.street0,
                    country_id: this.countryId,
                    region: this.region,
                    region_id: this.regionId,
                    city: this.city,
                    postcode: this.postcode,
                    telephone: this.telephone,
                    vat_id: this.vatId,
                });
                // Editing the shipping address means it is no longer same-as-billing.
                if (this.targetScope === 'shipping') {
                    target.sameAsBilling = false;
                }
            }
            this.closeModal();
        },
    };

    return state;
}

export function registerOrderAddress(): void {
    const install = (): void => {
        window.Alpine?.data('nebulaOrderAddress', (config: OrderAddressConfig = {}) =>
            createOrderAddress(config),
        );
        window.Alpine?.data('nebulaAddAddressDialog', (config: AddAddressDialogConfig = {}) =>
            createAddAddressDialog(config),
        );
    };

    if (window.Alpine) {
        install();
    } else {
        document.addEventListener('alpine:init', install);
    }
}
