/**
 * Deep links to a section of an EAV form: `#section-<id>` opens the tab, attribute group or
 * collapsed panel carrying `data-nebula-section="<id>"`, and switching a tab writes its fragment back.
 *
 * The tabs are Alpine state with no URL of their own, so a link from outside the form (a module
 * menu, the palette) could only open the form. Reveal works the way the validator does: press the
 * button of every hidden tab on the way, as a merchant would, so Alpine stays the only owner of state.
 */

const PREFIX = '#section-';
const SECTION = '[data-nebula-section]';
const TAB_PANEL = '[data-nebula-tab-panel]';
const TAB_BUTTON = '.nebula-tab[data-nebula-section]';

let revealing = false;

/**
 * @param id The section id from the fragment.
 * @returns The element carrying that id, if any.
 */
function findSection(id: string): HTMLElement | null {
    return (
        Array.from(document.querySelectorAll<HTMLElement>(SECTION)).find(
            (el) => el.getAttribute('data-nebula-section') === id,
        ) ?? null
    );
}

/**
 * @param panel A tab panel.
 * @returns The button that shows it; the renderer derives both ids from one tab id.
 */
function buttonFor(panel: HTMLElement): HTMLElement | null {
    return panel.id.endsWith('-panel') ? document.getElementById(panel.id.replace(/-panel$/, '-button')) : null;
}

/**
 * Show a section: press each hidden tab button outermost first, open the collapsed panels around it.
 *
 * @param target The element carrying the section id.
 */
function reveal(target: HTMLElement): void {
    const panels: HTMLElement[] = [];
    for (let el: HTMLElement | null = target.closest<HTMLElement>(TAB_PANEL); el; el = el.parentElement?.closest<HTMLElement>(TAB_PANEL) ?? null) {
        if (getComputedStyle(el).display === 'none') panels.push(el);
    }
    revealing = true;
    panels.reverse().forEach((panel) => buttonFor(panel)?.click());
    revealing = false;

    for (let el = target.closest('details'); el; el = el.parentElement?.closest('details') ?? null) {
        el.open = true;
    }
}

/** Open the section the current fragment names. */
function openTarget(): void {
    const hash = window.location.hash;
    if (!hash.startsWith(PREFIX)) return;

    let id: string;
    try {
        id = decodeURIComponent(hash.slice(PREFIX.length));
    } catch {
        return;
    }

    // Looked up by attribute, not by element id: a group code can hold characters a selector would need escaped.
    const target = findSection(id);
    if (!target) return;

    reveal(target);
    // A tab or attribute group is found by its button, which is what a merchant presses to open it.
    if (target.matches('.nebula-tab')) {
        revealing = true;
        target.click();
        revealing = false;
    }
    requestAnimationFrame(() => target.scrollIntoView({ behavior: 'smooth', block: 'start' }));
}

/**
 * Write the fragment of a tab the merchant switched to, without adding a history entry.
 *
 * @param event A click anywhere on the page.
 */
function onTabClick(event: Event): void {
    if (revealing || !(event.target instanceof Element)) return;
    const button = event.target.closest<HTMLElement>(TAB_BUTTON);
    const id = button?.getAttribute('data-nebula-section');
    if (!id) return;
    window.history.replaceState(window.history.state, '', `${PREFIX}${encodeURIComponent(id)}`);
}

export function bootFormSectionLink(): void {
    if (!document.querySelector(SECTION)) return;

    openTarget();
    window.addEventListener('hashchange', openTarget);
    document.addEventListener('click', onTabClick);
}
