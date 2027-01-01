/**
 * Nebula Core — single-bundle entry that installs Alpine.js + every Nebula
 * primitive that every admin page needs: model store, validator, toast,
 * modal mixin, per-field Alpine components, and column renderers.
 *
 * Replaces the four vendor .min.js files plus the five NebulaComponent
 * .js files that the old scripts.phtml loaded separately.
 */

import Alpine from 'alpinejs';
import collapse from '@alpinejs/collapse';

import { registerErrorComponent } from './components/error';
import { registerLoadingComponent } from './components/loading';
import { registerSelection } from './components/selection';
import { registerOrderAddProducts } from './components/order-add-products';
import { registerCustomerCart } from './components/customer-cart';
import { registerOrderAddress } from './components/order-address';
import { registerOrderCart } from './components/order-cart';
import { registerGiftOptions } from './components/order-gift-options';
import { registerOrderGiftMessage } from './components/order-gift-message';
import { registerOrderMethod } from './components/order-method';
import { registerInlineFormManager } from './components/inline-form-manager';
import { registerLegacyRowNav } from './components/legacy-row-nav';
import { registerRecordManager } from './components/record-manager';
import { installReloadArea } from './components/reload-area';
import { installConfirmAction } from './components/confirm-action';
import { installFocusUncover } from './components/focus-uncover';
import { registerRecordSelector } from './components/record-selector';
import { registerPostAction, restoreOrderCreatePosition } from './util/admin-post';
import { registerReviewModal } from './components/review-modal';
import { registerSearchableMultiselect } from './components/searchable-multiselect';
import { registerConfigForm } from './components/config-form';
import { registerConfigNav } from './components/config-nav';
import { registerDashboardTabs } from './components/dashboard-tabs';
import { bootConfigDeepLink } from './components/config-deep-link';
import { bootConfigDepends } from './components/config-depends';
import { bootConfigValidation } from './components/config-validation';
import { registerMediaSynchronize } from './components/media-synchronize';
import { registerValidateVat } from './components/validate-vat';
import { registerVatField } from './components/vat-check';
import { registerConfigRegion } from './components/config-region';
import { publishBarHeights, registerNebulaMenu } from './components/menu';
import { bootSideBarHeight } from './components/side-bar-height';
import { registerStorePicker } from './components/store-picker';
import { registerTaxRateLocation } from './components/tax-rate-location';
import { registerCountryRegion } from './components/country-region';
import { registerFieldDependency } from './components/field-dependency';
import { registerBackupActions } from './components/backup-actions';
import { registerExportWizard } from './components/export-wizard';
import { registerImportWizard } from './components/import-wizard';
import { registerStepper } from './components/stepper';
import { registerStockSources } from './components/stock-sources';
import { registerWidgetWizard } from './components/widget/wizard';
import { bootTestConnection } from './components/test-connection';
import { bootScopeHint } from './components/scope-hint';
import { bootImagePreview } from './components/image-preview';
import { installLegacyFormValidate } from './components/legacy-form-validate';
import { installVendorCompat } from './components/vendor-compat';
import { installInertNotice } from './components/inert-notice';
import { t } from './i18n';
import { installBaseField } from './fields/base';
import { registerCheckboxField } from './fields/checkbox';
import { registerColorField } from './fields/color';
import { registerColumnComponents } from './fields/column';
import { registerDateField } from './fields/date';
import { registerDatetimeField } from './fields/datetime';
import { registerHiddenField } from './fields/hidden';
import { registerImageField } from './fields/image';
import { registerLayoutComponent } from './fields/layout';
import { registerMultiselectField } from './fields/multiselect';
import { registerNumberField } from './fields/number';
import { registerSelectField } from './fields/select';
import { registerStoreScopeField } from './fields/store-scope';
import { registerTextField } from './fields/text';
import { registerTextareaField } from './fields/textarea';
import { registerToggleField } from './fields/toggle';
import { installModal } from './modal';
import { installConfirm } from './confirm';
import { installPrompt } from './prompt';
import { installUpsell } from './upsell';
import { registerModelStore } from './models';
import { registerRuleEditor } from './rule-editor';
import { installToast } from './toast';
import { installValidate } from './validate';

// Attach Alpine to the window BEFORE plugins + components hook up.
window.Alpine = Alpine;

// Alpine plugins.
Alpine.plugin(collapse);

// The public JavaScript surface a third-party module may rely on starts here:
// `window.Nebula.t()` is the same translation lookup the bundles use, so a
// module's strings — contributed through JsPhrasesProviderInterface — read the
// dictionary root.phtml emitted. Merged, never assigned: root.phtml already put
// `developerMode` on this object before any bundle loaded.
window.Nebula = Object.assign({}, window.Nebula ?? {}, { t });

// Singletons / installers (side-effect: window.* bindings).
installVendorCompat();
installInertNotice();
installBaseField();
installValidate();
installLegacyFormValidate();
// Core's partial-reload buttons (Update Qty's, Update Totals). Delegated, so it
// also binds the copies that arrive inside a replacement.
installReloadArea();
// Core's confirm-then-go buttons (Create Order Cancel, Send Email, form Delete).
installConfirmAction();
installFocusUncover();
installToast();
installModal();
installConfirm();
installPrompt();
installUpsell();

// Alpine.data / Alpine.store registrations — fire on alpine:init.
registerModelStore();
registerTextField();
registerTextareaField();
registerSelectField();
registerMultiselectField();
registerStoreScopeField();
registerToggleField();
registerCheckboxField();
registerNumberField();
registerDateField();
registerDatetimeField();
registerColorField();
registerHiddenField();
registerImageField();
registerColumnComponents();
registerLayoutComponent();
registerRuleEditor();
registerErrorComponent();
registerLoadingComponent();
registerSelection();
registerOrderAddProducts();
registerCustomerCart();
registerOrderAddress();
registerOrderCart();
registerGiftOptions();
registerOrderGiftMessage();
registerOrderMethod();
registerRecordManager();
// The record picker shared by the email editor and the Pro block builder. Vanilla and delegated,
// so it costs nothing on pages that render no selector.
registerRecordSelector();
registerInlineFormManager();
registerLegacyRowNav();

// The order-create mutations are still full page round trips, so put the user back
// where they were instead of at the top of the form. Harmless on other pages: it
// only acts when a PRG left a restore point behind.
restoreOrderCreatePosition();

// window.Nebula.postAction — for admin actions whose controllers are POST-only.
registerPostAction();
registerReviewModal();
registerSearchableMultiselect();
registerConfigForm();
registerConfigNav();
registerDashboardTabs();
registerMediaSynchronize();
registerValidateVat();
registerVatField();
registerConfigRegion();
registerNebulaMenu();
registerStorePicker();
registerTaxRateLocation();
registerCountryRegion();
registerFieldDependency();
registerBackupActions();
registerExportWizard();
registerImportWizard();
registerStockSources();
registerStepper();
registerWidgetWizard();

// System Config <depends> wiring (DOM-based, runs once on page load).
function bootSystemConfig(): void {
    // Before any boot that scrolls to an anchor.
    bootSideBarHeight();
    bootConfigDepends();
    // After depends, so a field hidden on load is already disabled and the
    // validator will skip it.
    bootConfigValidation();
    bootTestConnection();
    bootScopeHint();
    bootImagePreview();
    // Alpine has not started yet, and the deep link scroll needs the offsets now.
    publishBarHeights();
    // Last: the group it opens may contain fields the two boots above just wired.
    bootConfigDeepLink();
}
if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', bootSystemConfig);
} else {
    bootSystemConfig();
}

// Defer Alpine.start() so sibling bundles (nebula-grid, nebula-form,
// nebula-quill, …) loaded later in the document get a chance to
// attach their `alpine:init` listeners first. Without this, any bundle
// executing AFTER nebula-core misses alpine:init and its `Alpine.data(...)`
// registrations never run — manifesting as "nebulaGrid is not defined"
// when Alpine tries to evaluate x-data on the grid element.
if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', () => Alpine.start());
} else {
    queueMicrotask(() => Alpine.start());
}
