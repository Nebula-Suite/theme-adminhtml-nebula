import { beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { installConfirmAction } from '../components/confirm-action';

let deleteConfirm: ReturnType<typeof vi.fn>;

beforeAll(() => {
    installConfirmAction();
});

beforeEach(() => {
    deleteConfirm = vi.fn(() => false);
    (window as unknown as { deleteConfirm: unknown }).deleteConfirm = deleteConfirm;
});

/**
 * @param {string} attrs Extra attributes for the button.
 * @returns {HTMLButtonElement} The rendered button.
 */
function button(attrs: string): HTMLButtonElement {
    document.body.innerHTML = `<button type="button" ${attrs}><span>Go</span></button>`;
    return document.querySelector('button')!;
}

describe('installConfirmAction', () => {
    it('hands message and url to deleteConfirm, navigating by default', () => {
        button('data-nebula-confirm-url="/cancel" data-nebula-confirm-message="Sure?"');
        document.querySelector('span')!.click();

        expect(deleteConfirm).toHaveBeenCalledWith('Sure?', '/cancel', undefined);
    });

    it('asks for a POST when the button carries the post flag', () => {
        button('data-nebula-confirm-url="/delete" data-nebula-confirm-message="Delete?" data-nebula-confirm-post');
        document.querySelector('button')!.click();

        expect(deleteConfirm).toHaveBeenCalledWith('Delete?', '/delete', { data: {} });
    });

    it('ignores a disabled button and a button without the attribute', () => {
        button('disabled data-nebula-confirm-url="/cancel"');
        document.querySelector('button')!.dispatchEvent(new MouseEvent('click', { bubbles: true }));
        button('');
        document.querySelector('button')!.click();

        expect(deleteConfirm).not.toHaveBeenCalled();
    });
});
