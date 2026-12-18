/**
 * `nebulaNewCategory` Alpine component: the New Category dialog on the product's categories field.
 * Posts to core's category save in its session-messages mode and, on success, adds the category
 * to the sibling `nebulaMultiselect` already ticked.
 */

interface ParentOption {
    value: string | number;
    label: string;
    path: string;
}

interface NewCategoryConfig {
    url: string;
    formKey: string;
    parents: ParentOption[];
}

interface MultiselectLike {
    allOptions: Array<{ value: string | number; label: string; path?: string }>;
    selectedValues: string[];
}

interface SaveResponse {
    error?: boolean;
    messages?: string;
    category?: { entity_id?: string | number; name?: string };
}

/**
 * Plain text of core's message markup.
 *
 * @param {string} html Grouped message HTML.
 * @returns {string}
 */
function messageText(html: string): string {
    return new DOMParser().parseFromString(html, 'text/html').body.textContent?.trim() ?? '';
}

export function registerNewCategory(): void {
    document.addEventListener('alpine:init', () => {
        window.Alpine?.data('nebulaNewCategory', (config: NewCategoryConfig) => ({
            isOpen: false,
            saving: false,
            error: '',
            name: '',
            parent: String(config.parents[0]?.value ?? ''),
            parents: config.parents,

            open(): void {
                this.error = '';
                this.name = '';
                this.isOpen = true;
                this.$nextTick(() => (this.$refs.name as HTMLInputElement | undefined)?.focus());
            },

            close(): void {
                this.isOpen = false;
            },

            /** @returns {MultiselectLike | null} The multiselect beside this button, found like the tree modal does. */
            multiselect(): MultiselectLike | null {
                for (let node: HTMLElement | null = this.$el as HTMLElement; node; node = node.parentElement) {
                    const root = node.querySelector<HTMLElement>('[x-data^="nebulaMultiselect"]');
                    if (root) {
                        return window.Alpine?.$data(root) as MultiselectLike;
                    }
                }
                return null;
            },

            async submit(): Promise<void> {
                const name = this.name.trim();
                if (!name) {
                    this.error = 'Enter a category name.';
                    return;
                }
                this.saving = true;
                this.error = '';
                const body = new FormData();
                body.set('form_key', config.formKey);
                body.set('return_session_messages_only', '1');
                body.set('parent', this.parent);
                body.set('name', name);
                body.set('is_active', '1');
                body.set('include_in_menu', '1');
                ['available_sort_by', 'default_sort_by', 'filter_price_range'].forEach((code) => body.set(`use_config[${code}]`, '1'));
                try {
                    const response = await fetch(config.url, {
                        method: 'POST',
                        body,
                        headers: { 'X-Requested-With': 'XMLHttpRequest' },
                        credentials: 'same-origin',
                    });
                    const data = (await response.json()) as SaveResponse;
                    const id = data.category?.entity_id;
                    if (data.error || id === undefined) {
                        this.error = messageText(data.messages ?? '') || 'The category could not be created.';
                        return;
                    }
                    const parent = this.parents.find((p: ParentOption) => String(p.value) === this.parent);
                    const option = {
                        value: String(id),
                        label: data.category?.name ?? name,
                        path: parent ? `${parent.path} / ${name}` : name,
                    };
                    const ms = this.multiselect();
                    if (ms) {
                        ms.allOptions.push(option);
                        ms.selectedValues.push(option.value);
                    }
                    this.parents.push(option);
                    this.isOpen = false;
                } catch {
                    this.error = 'The category could not be created.';
                } finally {
                    this.saving = false;
                }
            },
        }));
    });
}
