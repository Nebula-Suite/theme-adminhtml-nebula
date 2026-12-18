/**
 * The native replacement for core's `deleteConfirm(message, url, postData)` and its alias
 * `confirmSetLocation` on a `Widget\Button`.
 *
 * `widget/button.phtml` drops every inline onclick. For this shape it renders
 * `data-nebula-confirm-url` and `data-nebula-confirm-message` instead (plus
 * `data-nebula-confirm-post` when core asked for a POST), and this binds them by delegation.
 * Create Order's Cancel is the button that showed it: it rendered and did nothing (admin#36).
 *
 * The confirmation itself is `window.deleteConfirm`, which vendor-compat.ts installs: one
 * dialog, one form-key POST path, for inline call sites and these buttons alike.
 */

const URL_ATTR = 'data-nebula-confirm-url';
const MESSAGE_ATTR = 'data-nebula-confirm-message';
const POST_ATTR = 'data-nebula-confirm-post';

interface ConfirmWindow {
    deleteConfirm?: (message: string, url: string, postData?: { data?: Record<string, string> }) => boolean;
}

/**
 * Binds every confirm button, present now or added later, with one document listener.
 *
 * @returns {void}
 */
export function installConfirmAction(): void {
    document.addEventListener('click', (event) => {
        const target = event.target as HTMLElement | null;
        const trigger = target?.closest<HTMLElement>(`[${URL_ATTR}]`);
        if (!trigger || trigger.matches(':disabled')) return;

        const url = trigger.getAttribute(URL_ATTR) ?? '';
        const confirm = (window as unknown as ConfirmWindow).deleteConfirm;
        if (url === '' || typeof confirm !== 'function') return;

        event.preventDefault();
        const message = trigger.getAttribute(MESSAGE_ATTR) ?? '';
        confirm(message, url, trigger.hasAttribute(POST_ATTR) ? { data: {} } : undefined);
    });
}
