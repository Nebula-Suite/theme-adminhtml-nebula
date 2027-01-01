import { beforeEach, describe, expect, it } from 'vitest';
import { holdOrderSubmit, syncOrderSubmit } from '../util/order-save-gate';

function render(): void {
    document.body.innerHTML = `
        <button id="toolbar" type="submit" form="edit_form">Submit Order</button>
        <form id="edit_form"><button id="rail" type="submit">Submit Order</button></form>
        <button id="cancel" type="button">Cancel</button>`;
}

function blocked(id: string): boolean {
    return document.getElementById(id)!.getAttribute('aria-disabled') === 'true';
}

function submits(): boolean {
    return document.getElementById('edit_form')!.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }));
}

describe('order save gate', () => {
    beforeEach(render);

    it('blocks until the last of several saves is done', () => {
        const first = holdOrderSubmit();
        const second = holdOrderSubmit();

        expect([blocked('toolbar'), blocked('rail'), blocked('cancel'), submits()]).toEqual([true, true, false, false]);

        expect(first()).toBe(1);
        // Releasing the same save twice must not release the other one.
        expect(first()).toBe(1);
        expect(submits()).toBe(false);

        expect(second()).toBe(0);
        expect([blocked('toolbar'), blocked('rail'), submits()]).toEqual([false, false, true]);
    });

    it('marks a button that a region swap brings in', () => {
        const release = holdOrderSubmit();
        render();
        syncOrderSubmit();

        expect(blocked('rail')).toBe(true);
        release();
    });
});
