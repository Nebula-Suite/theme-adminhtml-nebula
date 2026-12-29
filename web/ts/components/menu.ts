/**
 * Nebula admin menu Alpine components.
 *
 * nebulaMenuSidebar — drives the collapsible sidebar navigation with
 *   section open/close, pin/unpin, drag-to-reorder pins, and sidebar
 *   collapse integration.
 *
 * nebulaMenuTop — the horizontal top navigation. Dropdowns are inline x-data.
 */

import { t } from '../i18n';

interface NebulaStoreType {
    sidebarCollapsed: boolean;
    toggleSidebar(): void;
}

interface MenuConfig {
    openSections: string[];
    pinUrl: string;
    reorderUrl: string;
}

function createNebulaMenuSidebar(config: MenuConfig) {
    const cfg: MenuConfig = {
        openSections: Array.isArray(config?.openSections) ? config.openSections : [],
        pinUrl: config?.pinUrl ?? '',
        reorderUrl: config?.reorderUrl ?? '',
    };

    return {
        openSections: cfg.openSections,

        init(): void {
            const navContainer = ((this as unknown as { $root: HTMLElement }).$root).closest('nav');
            if (navContainer && !navContainer.hasAttribute('aria-label')) {
                navContainer.setAttribute('aria-label', t('Sidebar navigation'));
            }

            const pinnedList = document.getElementById('nebula-pinned-list');
            if (pinnedList && typeof window.Sortable !== 'undefined') {
                window.Sortable.create(pinnedList, {
                    handle: '.nebula-drag-handle',
                    animation: 150,
                    ghostClass: 'opacity-30',
                    chosenClass: 'bg-nebula-800',
                    onEnd: () => { this.savePinOrder(); },
                });
            }

            const nebulaStore = window.Alpine?.store
                ? (window.Alpine.store('nebula') as NebulaStoreType | null)
                : null;
            if (nebulaStore && window.Alpine && typeof window.Alpine.effect === 'function') {
                window.Alpine.effect(() => {
                    if (nebulaStore.sidebarCollapsed) {
                        this.openSections = [];
                    }
                });
            }
        },

        toggle(id: string): void {
            const nebulaStore = window.Alpine?.store
                ? (window.Alpine.store('nebula') as NebulaStoreType | null)
                : null;
            if (nebulaStore?.sidebarCollapsed) {
                if (!this.openSections.includes(id)) {
                    this.openSections.push(id);
                }
                nebulaStore.toggleSidebar();
                return;
            }
            const i = this.openSections.indexOf(id);
            i > -1 ? this.openSections.splice(i, 1) : this.openSections.push(id);
        },

        isOpen(id: string): boolean {
            return this.openSections.includes(id);
        },

        async togglePin(itemId: string): Promise<void> {
            try {
                const formKey = document.querySelector<HTMLInputElement>('[name="form_key"]')?.value ?? '';
                const resp = await fetch(cfg.pinUrl, {
                    method: 'POST',
                    headers: {
                        'Content-Type': 'application/x-www-form-urlencoded',
                        'X-Requested-With': 'XMLHttpRequest',
                    },
                    body: new URLSearchParams({ item_id: itemId, form_key: formKey }),
                });
                const data = await resp.json() as { success: boolean };
                if (data.success) {
                    window.location.reload();
                }
            } catch (e) {
                console.error('Pin toggle failed:', e);
            }
        },

        async savePinOrder(): Promise<void> {
            const items = document.querySelectorAll<HTMLElement>('#nebula-pinned-list [data-pin-id]');
            const order = Array.from(items).map((el) => el.dataset['pinId']);
            try {
                const formKey = document.querySelector<HTMLInputElement>('[name="form_key"]')?.value ?? '';
                await fetch(cfg.reorderUrl, {
                    method: 'POST',
                    headers: {
                        'Content-Type': 'application/x-www-form-urlencoded',
                        'X-Requested-With': 'XMLHttpRequest',
                    },
                    body: new URLSearchParams({ order: JSON.stringify(order), form_key: formKey }),
                });
            } catch (e) {
                console.error('Reorder failed:', e);
            }
        },
    };
}

/**
 * nebulaMenuMagento — the icon rail (menu_position = "magento").
 *
 * CSS can't own the flyout position here: the .nebula-sidebar scroll container
 * clips horizontal overflow, so each flyout is position:fixed and this component
 * places it beside its trigger on open, flipping it up when it would overflow
 * the viewport bottom. It also supplies what CSS reveal cannot — Esc to close,
 * click-toggle for touch/no-hover pointers, and closing on rail scroll/resize
 * (a fixed panel does not follow the scroll).
 */
function createNebulaMenuMagento() {
    let closeTimer: number | null = null;

    return {
        openId: null as string | null,

        init(): void {
            const sidebar = ((this as unknown as { $root: HTMLElement }).$root)
                .closest('.nebula-sidebar');
            const close = (): void => { this.closeAll(); };
            sidebar?.addEventListener('scroll', close, { passive: true });
            window.addEventListener('resize', close, { passive: true });
        },

        isOpen(id: string): boolean {
            return this.openId === id;
        },

        open(id: string, event: Event): void {
            this.cancelClose();
            this.openId = id;

            const trigger = (event.currentTarget as HTMLElement | null)
                ?.closest('.nebula-rail__item') as HTMLElement | null;

            (this as unknown as { $nextTick(cb: () => void): void }).$nextTick(() => {
                const refs = (this as unknown as { $refs: Record<string, HTMLElement> }).$refs;
                const flyout = refs['flyout_' + id];
                if (!trigger || !flyout) {
                    return;
                }
                const rect = trigger.getBoundingClientRect();
                flyout.style.left = Math.round(rect.right) + 'px';

                // Clamp within the viewport: anchor at the item's top, but flip up
                // when the panel would overflow the bottom, and never above 8px.
                // The panel also has a max-height (CSS), so a very tall submenu
                // scrolls instead of overflowing — this stays in range either way.
                const maxTop = window.innerHeight - flyout.offsetHeight - 8;
                const top = Math.max(8, Math.min(rect.top, maxTop));
                flyout.style.top = Math.round(top) + 'px';
            });
        },

        scheduleClose(): void {
            this.cancelClose();
            closeTimer = window.setTimeout(() => { this.openId = null; }, 150);
        },

        cancelClose(): void {
            if (closeTimer !== null) {
                window.clearTimeout(closeTimer);
                closeTimer = null;
            }
        },

        closeAll(): void {
            this.cancelClose();
            this.openId = null;
        },
    };
}

/**
 * Publishes the rendered top and action bar heights, which other sticky elements offset by.
 * Does nothing with the side menu.
 * @returns The bars that were measured.
 */
export function publishBarHeights(): HTMLElement[] {
    const layout = document.querySelector<HTMLElement>('.nebula-admin-layout-top');
    const bar = layout?.querySelector<HTMLElement>('.nebula-topbar');
    if (!layout || !bar) return [];
    const actions = Array.from(
        layout.querySelectorAll<HTMLElement>('.nebula-page-actions, .nebula-form-actions-bar'),
    );
    const height = Math.max(0, ...actions.map((element) => element.offsetHeight));
    layout.style.setProperty('--nebula-topbar-height', `${bar.offsetHeight}px`);
    layout.style.setProperty('--nebula-actions-height', `${height}px`);
    return [bar, ...actions];
}

/**
 * Keeps the published bar heights current.
 * @returns The Alpine component for the horizontal menu.
 */
export function createNebulaMenuTop(): { init(): void } {
    return {
        init() {
            const observer = new ResizeObserver(() => publishBarHeights());
            publishBarHeights().forEach((element) =>
                observer.observe(element, { box: 'border-box' }),
            );
        },
    };
}

/**
 * The panel that holds the horizontal menu on narrow screens.
 * @returns The Alpine component for the menu button and its panel.
 */
export function createNebulaTopbarPanel() {
    return {
        open: false,

        close(): void {
            this.open = false;
        },

        /**
         * Closes once focus moves elsewhere, so the panel never covers the focused control.
         * @param event The focusout event, listened for on the panel's wrapper.
         */
        closeOnFocusLeave(event: FocusEvent): void {
            const wrapper = event.currentTarget as HTMLElement;
            const next = event.relatedTarget as Node | null;
            if (next && !wrapper.contains(next)) this.close();
        },

        /**
         * Closes and returns focus to the menu button.
         * @param toggle The menu button.
         */
        dismiss(toggle: HTMLElement): void {
            if (!this.open) return;
            this.close();
            toggle.focus();
        },
    };
}

export function registerNebulaMenu(): void {
    document.addEventListener('alpine:init', () => {
        window.Alpine.data('nebulaMenuSidebar', (config: MenuConfig) =>
            createNebulaMenuSidebar(config),
        );
        window.Alpine.data('nebulaMenuTop', () => createNebulaMenuTop());
        window.Alpine.data('nebulaTopbarPanel', () => createNebulaTopbarPanel());
        window.Alpine.data('nebulaMenuMagento', () => createNebulaMenuMagento());
    });
}
