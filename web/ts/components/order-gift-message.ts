/**
 * nebulaOrderGiftMessage: save the gift message on the order view.
 *
 * Replaces core's `giftMessagesController.saveGiftMessage`, a Prototype call on the Save Gift
 * Message button that Nebula's button template drops. Posts to core's own save controller under
 * its `giftmessage[<order id>][...]` names, so core still validates and stores the message.
 */
import { holdOrderSubmit, ORDER_SAVE_TIMEOUT_MS } from '../util/order-save-gate';

export interface OrderGiftMessageConfig {
    saveUrl: string;
    orderId: number;
    values: { sender: string; recipient: string; message: string };
    savedMessage: string;
    failedMessage: string;
}

export interface OrderGiftMessageState {
    sender: string;
    recipient: string;
    message: string;
    busy: boolean;
    failed: boolean;
    status: string;
    matchesStored(): Promise<boolean>;
    save(): Promise<void>;
}

/**
 * Reads the gift message the order view renders into its Alpine config.
 *
 * Core's save answers 200 with the success text even when it caught an error, so the stored
 * message is read back from a fresh render of the page.
 *
 * @param html the order view markup
 * @returns the stored values, or null when the panel is not in the markup
 */
export function readStoredGiftMessage(html: string): OrderGiftMessageConfig['values'] | null {
    const doc = new DOMParser().parseFromString(html, 'text/html');
    const attr = doc.querySelector('#order-gift-message')?.getAttribute('x-data') ?? '';
    const json = attr.slice(attr.indexOf('(') + 1, attr.lastIndexOf(')'));
    try {
        const values: Partial<OrderGiftMessageConfig['values']> = (JSON.parse(json) as Partial<OrderGiftMessageConfig>).values ?? {};
        return {
            sender: String(values.sender ?? ''),
            recipient: String(values.recipient ?? ''),
            message: String(values.message ?? ''),
        };
    } catch {
        return null;
    }
}

/**
 * @param config the save url, order id, current values and messages
 * @returns the Alpine component state
 */
export function createOrderGiftMessage(config: OrderGiftMessageConfig): OrderGiftMessageState {
    return {
        sender: config.values.sender,
        recipient: config.values.recipient,
        message: config.values.message,
        busy: false,
        failed: false,
        status: '',

        async matchesStored(this: OrderGiftMessageState): Promise<boolean> {
            const page = await fetch(window.location.href, {
                headers: { 'X-Requested-With': 'XMLHttpRequest' },
                signal: AbortSignal.timeout(ORDER_SAVE_TIMEOUT_MS),
            });
            const stored = page.ok ? readStoredGiftMessage(await page.text()) : null;
            const same = (a: string, b: string): boolean => a.trim() === b.trim();

            return stored !== null
                && same(stored.sender, this.sender)
                && same(stored.recipient, this.recipient)
                && same(stored.message, this.message);
        },

        async save(this: OrderGiftMessageState): Promise<void> {
            if (this.busy) {
                return;
            }

            const key = `giftmessage[${config.orderId}]`;
            const body = new URLSearchParams({
                form_key: document.querySelector<HTMLInputElement>('[name=form_key]')?.value ?? '',
                [`${key}[type]`]: 'order',
                [`${key}[sender]`]: this.sender,
                [`${key}[recipient]`]: this.recipient,
                [`${key}[message]`]: this.message,
            });

            this.busy = true;
            const release = holdOrderSubmit();
            try {
                const resp = await fetch(config.saveUrl, {
                    method: 'POST',
                    headers: {
                        'Content-Type': 'application/x-www-form-urlencoded',
                        'X-Requested-With': 'XMLHttpRequest',
                    },
                    body,
                    signal: AbortSignal.timeout(ORDER_SAVE_TIMEOUT_MS),
                });
                this.failed = !resp.ok || !(await this.matchesStored());
                this.status = this.failed ? config.failedMessage : config.savedMessage;
            } catch (e) {
                console.error('[nebula] gift message save failed', e);
                this.failed = true;
                this.status = config.failedMessage;
            } finally {
                this.busy = false;
                release();
            }
        },
    };
}

export function registerOrderGiftMessage(): void {
    const install = (): void => {
        window.Alpine?.data('nebulaOrderGiftMessage', (config: OrderGiftMessageConfig) => createOrderGiftMessage(config));
    };

    if (window.Alpine) {
        install();
    } else {
        document.addEventListener('alpine:init', install);
    }
}
