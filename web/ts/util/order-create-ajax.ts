/**
 * Phase F — in-place order-create mutations.
 *
 * Every button on the create-order page except Submit used to be a full page
 * round trip: POST to a PRG controller, redirect, browser reloads the whole form.
 * That cost the user their scroll position and focus on every qty change, and it
 * was why the address panels needed their values carrying along by hand and why a
 * scroll offset had to be stashed in sessionStorage.
 *
 * This replaces the navigation, not the endpoints. The same POST goes out by
 * fetch, the redirect is followed, and the returned page is parsed so only the
 * regions that actually changed are swapped into the live DOM. Alpine's
 * MutationObserver initialises the inserted subtrees, so the components inside
 * them (cart, method cards, summary) come back wired.
 *
 * Why re-render the whole page server-side instead of adding fragment endpoints:
 * the controllers, layout and blocks stay exactly as they are, so there is no new
 * response contract to keep in sync and no risk of the AJAX and non-AJAX paths
 * drifting apart. The cost is transferring a page's worth of HTML per mutation,
 * which is the same trade Alpine AJAX and htmx make by default, and it is an
 * admin form on a fast connection.
 *
 * The address and account panels are deliberately NOT swapped. They hold live
 * user input and Alpine state; replacing them would throw away whatever is typed
 * but not yet posted, which is the exact bug the PRG payload fix cured.
 */

import { readOrderFormData } from './admin-post';
import { holdOrderSubmit, ORDER_SAVE_TIMEOUT_MS, syncOrderSubmit } from './order-save-gate';

/**
 * Regions replaced after a mutation, by id. Anything not listed is left alone.
 * Each needs a stable id in data.phtml.
 */
const SWAP_TARGETS = [
    'order-items', // products panel: cart table, qty steppers, picker
    'nebula-shipping-method-panel',
    'nebula-payment-method-panel',
    'nebula-order-rail', // summary: subtotal, shipping, grand total, submit
    'order-message', // success/error messages from the mutation
];

/** Marks the page busy so CSS can dim it and block double submits. */
const BUSY_CLASS = 'nebula-order-busy';

function readFormKey(): string {
    const w = window as unknown as { FORM_KEY?: string };
    if (typeof w.FORM_KEY === 'string' && w.FORM_KEY !== '') return w.FORM_KEY;
    return document.querySelector<HTMLInputElement>('input[name="form_key"]')?.value ?? '';
}

/** Full-page POST, used when fetch is unavailable or the request fails. */
function fallbackToPageLoad(url: string, fields: Record<string, string>): void {
    const form = document.createElement('form');
    form.method = 'post';
    form.action = url;
    form.style.display = 'none';
    Object.entries({ form_key: readFormKey(), ...fields }).forEach(([name, value]) => {
        const input = document.createElement('input');
        input.type = 'hidden';
        input.name = name;
        input.value = value;
        form.appendChild(input);
    });
    document.body.appendChild(form);
    form.submit();
}

/**
 * Swap the listed regions from a freshly rendered page into the current one.
 *
 * @returns true if at least one region was replaced. False means the response was
 *          not the page we expected (a login redirect, an exception screen), and
 *          the caller should fall back to a real navigation rather than leave the
 *          user looking at stale numbers.
 */
function swapRegions(html: string): boolean {
    const incoming = new DOMParser().parseFromString(html, 'text/html');
    let swapped = 0;

    SWAP_TARGETS.forEach((id) => {
        const next = incoming.getElementById(id);
        const current = document.getElementById(id);
        if (!next || !current) return;
        const hadSubmitFocus = current.contains(document.activeElement)
            && document.activeElement?.matches('button[type="submit"]');
        current.replaceWith(next);
        if (hadSubmitFocus) {
            next.querySelector<HTMLButtonElement>('button[type="submit"]')?.focus({ preventScroll: true });
        }
        swapped += 1;
    });

    return swapped > 0;
}

/**
 * Post an order-create mutation and update the page in place.
 *
 * Carries the address panels' current values for the same reason the PRG path did:
 * the server imports them (PostedQuoteData) so the quote matches the screen.
 * The caller's own fields win over anything scraped from the form.
 */
export async function postOrderCreateAjax(
    url: string,
    fields: Record<string, string | number> = {},
): Promise<void> {
    if (!url) return;

    const payload: Record<string, string> = { ...readOrderFormData() };
    Object.entries(fields).forEach(([k, v]) => {
        payload[k] = String(v ?? '');
    });

    const root = document.querySelector('.nebula-order-page') ?? document.body;
    root.classList.add(BUSY_CLASS);
    const release = holdOrderSubmit();

    try {
        const body = new URLSearchParams({ form_key: readFormKey(), ...payload });
        const response = await fetch(url, {
            method: 'POST',
            body,
            redirect: 'follow',
            credentials: 'same-origin',
            headers: { 'X-Requested-With': 'XMLHttpRequest' },
            signal: AbortSignal.timeout(ORDER_SAVE_TIMEOUT_MS),
        });

        if (!response.ok) {
            fallbackToPageLoad(url, payload);
            return;
        }

        if (!swapRegions(await response.text())) {
            // Not the order-create page: most likely the admin session expired and
            // this is the login screen. A navigation shows the user what happened.
            window.location.reload();
            return;
        }

        syncOrderSubmit();
        document.dispatchEvent(new CustomEvent('nebula-order-updated'));
    } catch (error) {
        // The server may still be working on it, and a second POST could add a product twice.
        if (error instanceof DOMException && error.name === 'TimeoutError') {
            window.location.reload();
            return;
        }
        // Offline, aborted, blocked: the mutation may or may not have applied, so
        // hand over to a real POST rather than guess.
        fallbackToPageLoad(url, payload);
    } finally {
        if (release() === 0) {
            root.classList.remove(BUSY_CLASS);
        }
    }
}
