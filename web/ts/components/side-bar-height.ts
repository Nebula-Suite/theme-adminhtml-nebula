/**
 * Publishes the sticky action bar height for the side menu layout, which anchor scrolling offsets
 * by, and keeps it current. Does nothing with the top menu.
 */
export function bootSideBarHeight(): void {
    const layout = document.querySelector<HTMLElement>('.nebula-admin-layout');
    if (!layout) return;
    const actions = Array.from(
        layout.querySelectorAll<HTMLElement>('.nebula-page-actions, .nebula-form-actions-bar'),
    );
    const publish = (): void => {
        const height = Math.max(0, ...actions.map((element) => element.offsetHeight));
        layout.style.setProperty('--nebula-actions-height', `${height}px`);
    };
    // Synchronous first: a deep link scrolls before the observer reports.
    publish();
    const observer = new ResizeObserver(publish);
    actions.forEach((element) => observer.observe(element, { box: 'border-box' }));
}
