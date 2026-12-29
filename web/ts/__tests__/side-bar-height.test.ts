import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { bootSideBarHeight } from '../components/side-bar-height';

/**
 * @param layoutClass Class of the layout wrapper.
 * @returns The wrapper.
 */
function render(layoutClass: string): HTMLElement {
    document.body.innerHTML = `<div class="${layoutClass}"><div class="nebula-page-actions"></div></div>`;
    const bar = document.querySelector('.nebula-page-actions') as HTMLElement;
    Object.defineProperty(bar, 'offsetHeight', { value: 59 });
    return document.body.firstElementChild as HTMLElement;
}

describe('bootSideBarHeight', () => {
    beforeEach(() => {
        vi.stubGlobal('ResizeObserver', class {
            observe(): void {}
        });
    });

    afterEach(() => {
        vi.unstubAllGlobals();
        document.body.innerHTML = '';
    });

    it('publishes the action bar height before returning', () => {
        const layout = render('nebula-admin-layout');
        bootSideBarHeight();
        expect(layout.style.getPropertyValue('--nebula-actions-height')).toBe('59px');
    });

    it('leaves the top menu layout alone', () => {
        const layout = render('nebula-admin-layout-top');
        bootSideBarHeight();
        expect(layout.getAttribute('style')).toBeNull();
    });
});
