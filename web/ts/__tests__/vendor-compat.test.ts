import { beforeEach, describe, expect, it, vi } from 'vitest';
import { installVendorCompat } from '../components/vendor-compat';

/**
 * These globals exist because vendor inline `onclick` strings call them and we do not load
 * Magento's legacy admin shell. When one is missing the click throws ReferenceError and nothing
 * happens, which is exactly how the Tax Rate delete button was broken without anyone noticing.
 *
 * `deleteConfirm` is the interesting one: it has to keep core's signature (message, url, postData),
 * return synchronously so the inline handler is happy, and choose POST or navigate the way core's
 * version does.
 */

interface TestWindow {
    deleteConfirm?: (message: string, url: string, postData?: { data?: Record<string, string> }) => boolean;
    confirmSetLocation?: unknown;
    setLocation?: (url: string) => void;
    $?: (id: string) => HTMLElement | null;
    Nebula?: { confirm?: (options: unknown) => Promise<boolean> };
}

const w = window as unknown as TestWindow;

/** Let the detached confirm promise inside deleteConfirm settle. */
const flush = (): Promise<void> => new Promise((resolve) => { setTimeout(resolve, 0); });

function answerConfirm(answer: boolean): void {
    w.Nebula = { confirm: vi.fn().mockResolvedValue(answer) };
}

/** The form postAdminForm builds and submits. */
function postedForm(): HTMLFormElement | null {
    return document.querySelector('form[method="post"]');
}

describe('installVendorCompat', () => {
    let submitSpy: ReturnType<typeof vi.fn<() => void>>;

    beforeEach(() => {
        document.body.innerHTML = '';
        delete w.deleteConfirm;
        delete w.confirmSetLocation;
        delete w.setLocation;
        delete w.$;
        delete w.Nebula;
        // jsdom does not implement submit(); postAdminForm calls it on a form it just built.
        submitSpy = vi.fn();
        HTMLFormElement.prototype.submit = submitSpy;
        installVendorCompat();
    });

    it('installs the legacy globals', () => {
        expect(typeof w.setLocation).toBe('function');
        expect(typeof w.$).toBe('function');
        expect(typeof w.deleteConfirm).toBe('function');
        expect(w.confirmSetLocation).toBe(w.deleteConfirm);
    });

    it('returns false synchronously, the way the inline onclick expects', () => {
        answerConfirm(false);
        expect(w.deleteConfirm!('sure?', '/delete')).toBe(false);
    });

    it.each([
        ['/admin/cms/page/delete/page_id/1/', 'Delete'],
        ['/admin/admin_notification/notification/remove/id/1', 'Delete'],
        ['/admin/sales/order_create/cancel/', 'Confirm'],
        ['/admin/vendor/thing/massDelete/', 'Delete'],
        ['/admin/vendor/thing/massdelete', 'Delete'],
        ['/admin/vendor/thing/deletePost/id/1/', 'Delete'],
        ['/admin/vendor/thing/removed/', 'Confirm'],
        ['/admin/vendor/thing/undelete/', 'Confirm'],
    ])('labels the confirm button for %s as %s', async (url, label) => {
        answerConfirm(false);
        w.deleteConfirm!('sure?', url);
        await flush();
        expect(window.Nebula!.confirm).toHaveBeenCalledWith(expect.objectContaining({ confirmText: label }));
    });

    it('does nothing when the confirmation is declined', async () => {
        answerConfirm(false);
        w.deleteConfirm!('sure?', '/delete', { data: {} });
        await flush();
        expect(postedForm()).toBeNull();
    });

    it('posts with the form key when given postData', async () => {
        document.body.innerHTML = '<input type="hidden" name="form_key" value="fk123">';
        answerConfirm(true);

        w.deleteConfirm!('sure?', '/tax/rate/delete', { data: { rate: '7' } });
        await flush();

        const form = postedForm();
        expect(form).not.toBeNull();
        expect(form!.getAttribute('action')).toBe('/tax/rate/delete');
        expect(form!.querySelector<HTMLInputElement>('[name="form_key"]')?.value).toBe('fk123');
        expect(form!.querySelector<HTMLInputElement>('[name="rate"]')?.value).toBe('7');
        expect(submitSpy).toHaveBeenCalled();
    });

    it('navigates instead of posting when postData is omitted', async () => {
        answerConfirm(true);
        const spy = vi.fn();
        Object.defineProperty(window, 'location', {
            configurable: true,
            value: { set href(url: string) { spy(url); } },
        });

        w.deleteConfirm!('sure?', '/somewhere');
        await flush();

        expect(spy).toHaveBeenCalledWith('/somewhere');
        expect(postedForm()).toBeNull();
    });

    it('leaves an existing global alone', () => {
        const mine = vi.fn();
        delete w.deleteConfirm;
        (w as unknown as { deleteConfirm: unknown }).deleteConfirm = mine;
        installVendorCompat();
        expect(w.deleteConfirm).toBe(mine);
    });
});

describe('disableElements and enableElements', () => {
    beforeEach(() => {
        document.body.innerHTML = `
            <button class="submit-button">Refund</button>
            <button class="submit-button">Refund offline</button>
            <button class="other">Untouched</button>`;
        delete (window as unknown as { disableElements?: unknown }).disableElements;
        delete (window as unknown as { enableElements?: unknown }).enableElements;
        installVendorCompat();
    });

    const buttons = (sel: string): HTMLButtonElement[] =>
        [...document.querySelectorAll<HTMLButtonElement>(sel)];

    it('disables every element with the class, and marks it', () => {
        (window as unknown as { disableElements: (s: string) => void }).disableElements('submit-button');

        expect(buttons('.submit-button').every((b) => b.disabled)).toBe(true);
        expect(buttons('.submit-button').every((b) => b.classList.contains('disabled'))).toBe(true);
        expect(buttons('.other')[0]!.disabled).toBe(false);
    });

    it('enables them again', () => {
        const w = window as unknown as { disableElements: (s: string) => void; enableElements: (s: string) => void };
        w.disableElements('submit-button');
        w.enableElements('submit-button');

        expect(buttons('.submit-button').some((b) => b.disabled)).toBe(false);
        expect(buttons('.submit-button').some((b) => b.classList.contains('disabled'))).toBe(false);
    });
});
