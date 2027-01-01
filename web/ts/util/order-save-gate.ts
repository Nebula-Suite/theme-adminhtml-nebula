/**
 * Holds Create Order's Submit Order while a panel save is in flight.
 *
 * A save is followed by a render of Create Order, which consumes the session messages: submitting
 * into that window places the order and loses "You created the order.". The buttons take
 * `aria-disabled` rather than `disabled`, so the one that has focus keeps it.
 */

/** A save that has not answered by now is given up on, so it cannot hold the buttons for good. */
export const ORDER_SAVE_TIMEOUT_MS = 60000;

const FORM_ID = 'edit_form';

let pending = 0;

/** Stops the order form's submit, by button or Enter key, while a save is pending. */
function onSubmit(event: Event): void {
    const form = event.target;
    if (pending > 0 && form instanceof HTMLFormElement && form.id === FORM_ID) {
        event.preventDefault();
    }
}

/**
 * Marks every submit button of the order form with the current state. Run again after a region
 * swap, which brings in a fresh, unmarked button.
 */
export function syncOrderSubmit(): void {
    document.querySelectorAll('button').forEach((button) => {
        if (button.type !== 'submit' || button.form?.id !== FORM_ID) return;

        if (pending > 0) {
            button.setAttribute('aria-disabled', 'true');
        } else {
            button.removeAttribute('aria-disabled');
        }
    });
}

/**
 * Counts one save in.
 *
 * @returns {() => number} Counts that save out again, once, and returns how many are still pending.
 */
export function holdOrderSubmit(): () => number {
    // Adding the same listener twice is a no-op.
    document.addEventListener('submit', onSubmit, true);
    pending += 1;
    syncOrderSubmit();

    let held = true;

    return () => {
        if (held) {
            held = false;
            pending -= 1;
            syncOrderSubmit();
        }

        return pending;
    };
}
