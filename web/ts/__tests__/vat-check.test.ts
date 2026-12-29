import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createOrderAddress } from '../components/order-address';
import { createVatCheck } from '../components/vat-check';

/**
 * The button replaces core's `order.validateVat`, a Prototype call that Nebula never loads. What
 * matters is what it sends to the validator and which message the answer turns into.
 */

function button(): HTMLElement {
    document.body.innerHTML = `
        <input name="form_key" value="abc">
        <button data-url="/validate" data-store-id="3"
                data-valid-message="valid" data-invalid-message="bad (%s)"
                data-failed-message="failed"></button>`;
    return document.querySelector('button')!;
}

function answer(body: unknown): void {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue({ json: async () => body }));
}

describe('validateVat', () => {
    beforeEach(() => {
        document.body.innerHTML = '';
    });
    afterEach(() => {
        vi.unstubAllGlobals();
    });

    it('posts country, number, store and form key', async () => {
        answer({ valid: true, group: null, success: true });
        const state = createVatCheck();

        await state.validateVat(button(), 'NL', 'NL123');

        const [url, init] = vi.mocked(fetch).mock.calls[0]!;
        expect(url).toBe('/validate');
        expect(String(init?.body)).toBe('country=NL&vat=NL123&form_key=abc&store_id=3');
        expect(state.vatValid).toBe(true);
        expect(state.vatMessage).toBe('valid');
    });

    it('names the number when the service says it is not valid', async () => {
        answer({ valid: false, group: null, success: true });
        const state = createVatCheck();

        await state.validateVat(button(), 'NL', 'NL123');

        expect(state.vatValid).toBe(false);
        expect(state.vatMessage).toBe('bad (NL123)');
    });

    it('reports a failed lookup apart from an invalid number', async () => {
        answer({ valid: false, group: null, success: false });
        const state = createVatCheck();

        await state.validateVat(button(), 'NL', 'NL123');

        expect(state.vatMessage).toBe('failed');
    });

    it('survives a network error', async () => {
        vi.stubGlobal('fetch', vi.fn().mockRejectedValue(new Error('down')));
        vi.spyOn(console, 'error').mockImplementation(() => undefined);
        const state = createVatCheck();

        await state.validateVat(button(), 'NL', 'NL123');

        expect(state.vatMessage).toBe('failed');
        expect(state.vatBusy).toBe(false);
    });

    it('drops the answer once the country or number changes', async () => {
        answer({ valid: true, group: null, success: true });
        const state = createVatCheck();
        await state.validateVat(button(), 'NL', 'NL123');

        state.watchVatInput('NL', 'NL123');
        expect(state.vatMessage).toBe('valid');
        state.watchVatInput('BE', 'NL123');
        expect(state.vatMessage).toBe('');
    });

    it.each([
        ['an answer', () => Promise.resolve({ json: async () => ({ valid: true, success: true }) })],
        ['a failure', () => Promise.reject(new Error('down'))],
    ])('ignores %s that arrives after the number changed', async (_name, outcome) => {
        vi.spyOn(console, 'error').mockImplementation(() => undefined);
        vi.stubGlobal('fetch', vi.fn().mockImplementation(outcome));
        const state = createVatCheck();

        const pending = state.validateVat(button(), 'NL', 'NL123');
        state.watchVatInput('NL', 'NL1234');
        await pending;

        expect(state.vatMessage).toBe('');
        expect(state.vatBusy).toBe(false);
    });

    it('is part of the New Order address panel', async () => {
        answer({ valid: true, group: null, success: true });
        const state = createOrderAddress({ values: { country_id: 'NL', vat_id: 'NL123' } });

        await state.validateVat(button(), state.countryId, state.vatId);

        expect(state.vatMessage).toBe('valid');
    });
});
