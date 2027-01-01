/**
 * Tiny shims for the handful of legacy admin globals that vendor inline
 * `onclick`/`onchange` strings still call. We don't load Prototype.js or
 * the legacy admin shell, so any unguarded reference throws ReferenceError
 * and the click does nothing. Define each only if missing so we never clash
 * with a real script that arrives later.
 *
 * Covers (so far):
 *   setLocation(url)  — vanilla one-liner used by Sales > Delivery Methods >
 *                       Table Rates → Export CSV button onclick.
 *   $(id)             — Prototype.js getElementById shortcut. Native
 *                       Element already exposes .value / .checked etc.,
 *                       so callers like `$('id').value` work transparently.
 *   deleteConfirm(message, url, postData)
 *                     — confirm-then-delete. Core defines it in
 *                       lib/web/mage/adminhtml/globals.js as an AMD module, so it
 *                       does not exist here. Two live call sites were throwing
 *                       ReferenceError on click, found 2026-08-21: the Delete Rate
 *                       button on Tax Rate edit and the notification grid's delete
 *                       link. Fixed here rather than at either call site, because a
 *                       missing global is one problem, not two.
 *   confirmSetLocation — core aliases this to deleteConfirm. Same here.
 *   disableElements(class) / enableElements(class)
 *                     — toggle `disabled` and the `disabled` class on every
 *                       element with that class. From lib/web/mage/adminhtml/tools.js,
 *                       which reaches these pages only while RequireJS does. Core's
 *                       credit memo Items block renders
 *                       `onclick="disableElements('submit-button');submitCreditMemo()"`,
 *                       so without it the FIRST statement in that onclick throws and the
 *                       submit never happens. Added ahead of removing the credit memo's
 *                       RequireJS bootstrap, not after.
 */

import { t } from '../i18n';
import { postAdminForm } from '../util/admin-post';

interface LegacyPostData {
    data?: Record<string, string | number>;
}

interface LegacyWindow {
    setLocation?: (url: string) => void;
    $?: (id: string) => HTMLElement | null;
    deleteConfirm?: (message: string, url: string, postData?: LegacyPostData) => boolean;
    confirmSetLocation?: (message: string, url: string, postData?: LegacyPostData) => boolean;
    disableElements?: (search: string) => void;
    enableElements?: (search: string) => void;
}

/** Core's disableElement/enableElement pair, minus Prototype's addClassName. */
function setDisabled(search: string, disabled: boolean): void {
    document.querySelectorAll(`.${search}`).forEach((el) => {
        if (el instanceof HTMLButtonElement || el instanceof HTMLInputElement
            || el instanceof HTMLSelectElement || el instanceof HTMLTextAreaElement) {
            el.disabled = disabled;
        }
        el.classList.toggle('disabled', disabled);
    });
}

// The action segment has delete or remove as a word of its own: delete, massDelete, deletePost.
const DELETE_URL = /\/(?:[a-z]*(?:Delete|Remove)|(?:[Mm]ass_?)?(?:delete|remove))(?:[A-Z_]\w*|post)?(?=\/|\?|$)/;

export function installVendorCompat(): void {
    const w = window as unknown as LegacyWindow;

    if (typeof w.setLocation !== 'function') {
        w.setLocation = (url: string): void => { window.location.href = url; };
    }

    if (typeof w.$ !== 'function') {
        w.$ = (id: string): HTMLElement | null => document.getElementById(id);
    }

    if (typeof w.deleteConfirm !== 'function') {
        // Core's signature, and core's return: the inline onclick strings end in
        // `return false` territory and expect a synchronous falsey answer, so the
        // confirmation runs detached and this returns immediately.
        const deleteConfirm = (message: string, url: string, postData?: LegacyPostData): boolean => {
            void (async (): Promise<void> => {
                const ok = await (window.Nebula?.confirm?.({
                    title: t('Please confirm'),
                    message,
                    danger: true,
                    // Core sends cancels, emails and cache flushes through here too.
                    confirmText: DELETE_URL.test(url) ? t('Delete') : t('Confirm'),
                }) ?? Promise.resolve(false));

                if (!ok || !url) return;

                // Core posts when given postData and navigates otherwise. postAdminForm
                // adds the form_key, which every admin POST is rejected without.
                if (postData !== undefined) {
                    postAdminForm(url, postData.data ?? {});
                } else {
                    window.location.href = url;
                }
            })();

            return false;
        };

        w.deleteConfirm = deleteConfirm;
        w.confirmSetLocation = deleteConfirm;
    }

    if (typeof w.disableElements !== 'function') {
        w.disableElements = (search: string): void => { setDisabled(search, true); };
    }

    if (typeof w.enableElements !== 'function') {
        w.enableElements = (search: string): void => { setDisabled(search, false); };
    }
}
