/**
 * Finds the stuck layer that lies over the top edge of the focused control.
 * @param field The focused control.
 * @returns The outermost sticky or fixed element there, or null when the control is not covered
 *     or is scrolled out of view.
 */
function stuckLayer(field: HTMLElement): Element | null {
    const box = field.getBoundingClientRect();
    if (box.bottom <= 0) return null;
    let element = document.elementFromPoint(box.left + box.width / 2, Math.max(box.top, 0) + 1);
    let layer: Element | null = null;
    // Outermost, so that a drawer's own sticky header counts as part of the drawer.
    while (element && !element.contains(field)) {
        const { position } = getComputedStyle(element);
        if (position === 'sticky' || position === 'fixed') layer = element;
        element = element.parentElement;
    }
    return layer;
}

/**
 * Tells a top bar from the other stuck layers (drawer, overlay, bottom notice, sticky column),
 * which scrolling down cannot clear.
 * @param layer The sticky or fixed element.
 * @param scroller What would scroll to clear it.
 * @returns Whether it is stuck to the top and ends in the upper half of the scroll box.
 */
function isTopBar(layer: Element, scroller: Element | Window): boolean {
    // A sticky column that only sets `left` keeps `top: auto`.
    if (getComputedStyle(layer).top === 'auto') return false;
    const view =
        scroller instanceof Element
            ? scroller.getBoundingClientRect()
            : { top: 0, height: window.innerHeight };
    return layer.getBoundingClientRect().bottom <= view.top + view.height / 2;
}

/**
 * Finds what has to scroll to move a control away from a bar.
 * @param field The focused control.
 * @param bar The bar that covers it.
 * @returns The scroll box that holds both, or the window.
 */
function scrollerFor(field: HTMLElement, bar: Element): Element | Window {
    for (let box = field.parentElement; box && box !== document.body; box = box.parentElement) {
        const scrolls = /auto|scroll/.test(getComputedStyle(box).overflowY);
        if (scrolls && box.scrollHeight > box.clientHeight && box.contains(bar)) return box;
    }
    return window;
}

/**
 * Scrolls a focused control out from under the sticky bars. Chrome scrolls a textarea to its caret
 * and ignores `scroll-margin-top`, so CSS alone cannot keep it clear.
 * A control too tall to fit is only moved when none of it shows, so the caret stays put.
 * @param field The focused control.
 */
export function uncover(field: HTMLElement): void {
    // Each pass clears one bar; bars stack, so a lower one can still be on top.
    for (let pass = 0; pass < 3; pass++) {
        const bar = stuckLayer(field);
        if (!bar) return;
        const scroller = scrollerFor(field, bar);
        if (!isTopBar(bar, scroller)) return;
        const cover = bar.getBoundingClientRect().bottom;
        const { top, bottom, height } = field.getBoundingClientRect();
        if (height > window.innerHeight - cover && bottom > cover) return;
        scroller.scrollBy({ top: top - cover, behavior: 'instant' });
    }
}

/**
 * Uncovers controls that receive focus from the keyboard or a script. A pointer press is left alone,
 * so the page never moves under a click or a selection drag.
 */
export function installFocusUncover(): void {
    let pressed = false;
    const release = (): void => {
        pressed = false;
    };
    document.addEventListener('pointerdown', () => (pressed = true), true);
    document.addEventListener('pointerup', release, true);
    document.addEventListener('pointercancel', release, true);
    // A native popup or context menu can swallow the pointerup.
    document.addEventListener('keydown', release, true);
    document.addEventListener('focusin', (event) => {
        const field = event.target;
        if (pressed || !(field instanceof HTMLElement)) return;
        requestAnimationFrame(() => uncover(field));
    });
}
