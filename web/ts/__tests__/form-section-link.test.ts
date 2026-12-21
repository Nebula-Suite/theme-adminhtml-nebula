import { beforeEach, describe, expect, it, vi } from 'vitest';
import { bootFormSectionLink } from '../components/form-section-link';

/**
 * A link such as `#section-gift-options` must land on the content, not on a form showing the first
 * tab. The tabs here are plain buttons toggling `display`, standing in for Alpine's x-show.
 */

function render(): void {
    document.body.innerHTML = `
        <nav>
            <button type="button" class="nebula-tab" id="t-tab-0-button" data-nebula-section="general_tab"></button>
            <button type="button" class="nebula-tab" id="t-tab-1-button" data-nebula-section="seo_tab"></button>
        </nav>
        <div id="t-tab-0-panel" data-nebula-tab-panel="0" data-nebula-section="general_tab"></div>
        <div id="t-tab-1-panel" data-nebula-tab-panel="1" data-nebula-section="seo_tab" style="display: none">
            <details data-nebula-section="seo_section"><summary>SEO</summary></details>
            <nav>
                <button type="button" class="nebula-tab" id="g-tab-0-button" data-nebula-section="gift-options"></button>
            </nav>
            <div id="g-tab-0-panel" data-nebula-tab-panel="0" data-nebula-section="gift-options" style="display: none"></div>
        </div>`;
    const show = (button: string, panel: string): void => {
        document.getElementById(button)?.addEventListener('click', () => {
            const el = document.getElementById(panel);
            if (el) el.style.display = '';
        });
    };
    show('t-tab-1-button', 't-tab-1-panel');
    show('g-tab-0-button', 'g-tab-0-panel');
}

const shown = (id: string): boolean => document.getElementById(id)?.style.display !== 'none';

describe('bootFormSectionLink', () => {
    beforeEach(() => {
        document.body.innerHTML = '';
        window.location.hash = '';
        Element.prototype.scrollIntoView = vi.fn();
        window.requestAnimationFrame = ((cb: FrameRequestCallback) => { cb(0); return 0; }) as typeof requestAnimationFrame;
    });

    it('opens the tab a fragment names', () => {
        render();
        window.location.hash = '#section-seo_tab';

        bootFormSectionLink();

        expect(shown('t-tab-1-panel')).toBe(true);
    });

    it('opens the outer tab before the attribute group inside it', () => {
        render();
        window.location.hash = '#section-gift-options';

        bootFormSectionLink();

        expect(shown('t-tab-1-panel')).toBe(true);
        expect(shown('g-tab-0-panel')).toBe(true);
    });

    it('opens the tab and the collapsed panel holding a section', () => {
        render();
        window.location.hash = '#section-seo_section';

        bootFormSectionLink();

        expect(shown('t-tab-1-panel')).toBe(true);
        expect(document.querySelector('details')?.open).toBe(true);
    });

    it('ignores an unknown id and a foreign fragment', () => {
        render();
        window.location.hash = '#section-nope';
        bootFormSectionLink();
        window.location.hash = '#other';
        window.dispatchEvent(new HashChangeEvent('hashchange'));

        expect(shown('t-tab-1-panel')).toBe(false);
    });

    it('ignores a malformed escape in the fragment', () => {
        render();
        window.location.hash = '#section-%E0%A4%A';

        expect(() => bootFormSectionLink()).not.toThrow();
        expect(() => window.dispatchEvent(new HashChangeEvent('hashchange'))).not.toThrow();
        expect(shown('t-tab-1-panel')).toBe(false);
    });

    it('writes the fragment of a switched tab without adding a history entry', () => {
        render();
        bootFormSectionLink();
        const before = window.history.length;

        document.getElementById('t-tab-1-button')?.click();

        expect(window.location.hash).toBe('#section-seo_tab');
        expect(window.history.length).toBe(before);
    });

    it('leaves the fragment alone when a link opened the tabs itself', () => {
        render();
        window.location.hash = '#section-gift-options';

        bootFormSectionLink();

        expect(window.location.hash).toBe('#section-gift-options');
    });
});
