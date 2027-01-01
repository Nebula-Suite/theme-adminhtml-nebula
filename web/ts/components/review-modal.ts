/**
 * `nebulaReviewModal` — the "New Review" modal on the Reviews grid.
 *
 * The modal body is a native form that posts to the stock create controller
 * (`review/product/post`); this component owns only open/close state and a
 * pre-submit guard. Native `required` covers the text fields; the product picker always
 * posts a `product_id`, blank until a product is chosen, so the guard looks for a value
 * (an empty product would otherwise post a review against product 0).
 */

import { t } from '../i18n';

interface RatingDimension {
    id: number;
    code: string;
    /** Star value (1-5) → the rating option id the controller expects. */
    valueToOption: Record<number, number>;
}

interface ReviewModalConfig {
    postUrl?: string;
    ratings?: RatingDimension[];
    open?: boolean;
}

interface ReviewModalState {
    modalOpen: boolean;
    postUrl: string;
    ratings: RatingDimension[];
    ratingValues: Record<number, number>;
    $refs: Record<string, HTMLElement>;
    init(): void;
    open(): void;
    close(): void;
    setRating(ratingId: number, value: number): void;
    starActive(ratingId: number, value: number): boolean;
    optionFor(rating: RatingDimension, value: number): string;
    onSubmit(event: Event): void;
}

export function registerReviewModal(): void {
    const install = (): void => {
        window.Alpine?.data('nebulaReviewModal', (config: ReviewModalConfig = {}) => ({
            modalOpen: config.open ?? false,
            postUrl: config.postUrl ?? '',
            ratings: config.ratings ?? [],
            // Pre-seed every dimension to 0 (unrated) so Alpine tracks the keys.
            ratingValues: (config.ratings ?? []).reduce<Record<number, number>>((acc, r) => {
                acc[r.id] = 0;
                return acc;
            }, {}),

            /** Drops `new_review` from the address, so a filter or reload does not reopen the modal. */
            init(): void {
                if (config.open) {
                    const path = location.pathname.replace(/\/new_review\/1(?=\/|$)/, '');
                    history.replaceState(history.state, '', path + location.search + location.hash);
                }
            },

            open(): void {
                this.modalOpen = true;
            },

            close(): void {
                this.modalOpen = false;
            },

            setRating(ratingId: number, value: number): void {
                // Click the active star again to clear the dimension.
                this.ratingValues[ratingId] = this.ratingValues[ratingId] === value ? 0 : value;
            },

            starActive(ratingId: number, value: number): boolean {
                return value <= (this.ratingValues[ratingId] ?? 0);
            },

            /** The option id to post for the chosen star, or '' when unrated. */
            optionFor(rating: RatingDimension, value: number): string {
                if (!value) {
                    return '';
                }
                const optionId = rating.valueToOption[value];
                return optionId ? String(optionId) : '';
            },

            onSubmit(event: Event): void {
                const form = this.$refs.reviewForm as HTMLFormElement | undefined;
                // The picker also renders a blank `product_id` ahead of the chosen one.
                const productInputs = form?.querySelectorAll<HTMLInputElement>('input[name="product_id"]') ?? [];
                if (![...productInputs].some((input) => input.value !== '')) {
                    event.preventDefault();
                    window.nebulaToast?.('warning', t('Select a product for this review.'));
                    return;
                }
                // Valid — let the native POST proceed (full-page redirect back to
                // the grid). Surface the save loader if the theme provides one.
                window.Nebula?.showSaveLoader?.();
            },
        }) as ReviewModalState);
    };

    if (window.Alpine) {
        install();
    } else {
        document.addEventListener('alpine:init', install);
    }
}
