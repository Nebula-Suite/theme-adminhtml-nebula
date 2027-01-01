/**
 * `nebulaMediaGallery` Alpine component — drag-drop image gallery with
 * role assignment (base/small/thumb/swatch) and server upload, for the
 * markup in `eav/snippet/media_gallery.phtml`.
 */

import type { NebulaModelStore } from '../../models';
import type { SerializedPair } from '../../types';

const MODEL_KEY = 'section:media_gallery_roles';

export interface GalleryImage {
    value_id: string | null;
    file: string;
    url: string;
    /** The full size picture; `url` is a thumbnail once the image is saved. */
    source_url: string;
    /** Uploaded file that takes this saved image's place on save, keeping its gallery record. */
    replacement?: string;
    /** The file name an upload had before it was replaced, so its row stays the same row. */
    row_key?: string;
    label: string;
    position: number;
    disabled: boolean;
    removed: boolean;
    media_type: string;
    new: boolean;
    /** The path core already gave a picture that is back from a refused save. */
    new_file?: string | null;
    /** Video fields passed through unedited on a video row. */
    video?: Record<string, string | number | null>;
    /**
     * Which of this image's values still follow the default. `inheritable` is false at the default
     * scope and on a new upload, where every flag is false and nothing is posted.
     */
    use_default: { inheritable: boolean; label: boolean; disabled: boolean };
}

type GalleryRole = 'image' | 'small_image' | 'thumbnail' | 'swatch_image';

const ROLE_PROPERTY = {
    image: 'baseImage',
    small_image: 'smallImage',
    thumbnail: 'thumbnailImage',
    swatch_image: 'swatchImage',
} as const;

export interface MediaGalleryConfig {
    images?: GalleryImage[];
    baseImage?: string;
    smallImage?: string;
    thumbnailImage?: string;
    swatchImage?: string;
    /** At a store view, whether the gallery order still follows the default. Null at the default scope. */
    positionUseDefault?: boolean | null;
    /** At a store view, which roles still follow the default. Null at the default scope. */
    roleUseDefault?: Partial<Record<GalleryRole, boolean>> | null;
    uploadUrl?: string;
    formKey?: string;
}

interface UploadResult {
    error?: boolean;
    message?: string;
    file?: string;
    url?: string;
}

/**
 * The gallery component's state and behaviour.
 *
 * @param config The gallery's images, roles and upload endpoint.
 * @returns The Alpine component object.
 */
/**
 * The role values and flags the gallery posts through the models store, as core's form posts them.
 *
 * Each role that carries a store-view flag posts it as 1 or 0. A flagged role with no image posts
 * `no_selection` itself, since no radio of it is checked: a flag without its attribute in the POST is
 * ignored by core's AttributeFilter, and the store view then got a `no_selection` row of its own.
 * A role with an image is left to its radio.
 *
 * @param gallery The gallery's role state.
 * @returns The pairs to post.
 */
export function serializeRoles(gallery: {
    roleUseDefault: Partial<Record<GalleryRole, boolean>> | null;
    baseImage: string;
    smallImage: string;
    thumbnailImage: string;
    swatchImage: string;
}): SerializedPair[] {
    const pairs: SerializedPair[] = [];
    for (const [role, inherited] of Object.entries(gallery.roleUseDefault ?? {}) as [GalleryRole, boolean][]) {
        pairs.push({ name: `use_default[${role}]`, value: inherited ? '1' : '0' });
        const file = gallery[ROLE_PROPERTY[role]];
        if (file === '' || file === 'no_selection') {
            pairs.push({ name: `product[${role}]`, value: 'no_selection' });
        }
    }

    return pairs;
}

/**
 * The replacement files the gallery posts beside the images they replace.
 *
 * @param gallery The gallery's images and their post keys.
 * @returns The pairs to post, none for an image that is removed.
 */
export function serializeReplacements(gallery: {
    images: GalleryImage[];
    postKey(img: GalleryImage): string;
}): SerializedPair[] {
    return gallery.images
        .filter((img) => img.replacement && !img.removed)
        .map((img) => ({
            name: `product[media_gallery][images][${gallery.postKey(img)}][replacement]`,
            value: img.replacement ?? '',
        }));
}

export function createMediaGallery(config: MediaGalleryConfig = {}) {
    return {
        images: (config.images ?? []).slice(),
        baseImage: config.baseImage ?? '',
        smallImage: config.smallImage ?? '',
        thumbnailImage: config.thumbnailImage ?? '',
        swatchImage: config.swatchImage ?? '',
        positionUseDefault: config.positionUseDefault ?? null,
        roleUseDefault: config.roleUseDefault ?? null,
        uploadUrl: config.uploadUrl ?? '',
        formKey: config.formKey ?? '',
        uploadDragging: false,

        init(this: Parameters<typeof serializeRoles>[0] & Parameters<typeof serializeReplacements>[0]): void {
            const store = window.Alpine?.store('nebulaModels') as NebulaModelStore | undefined;
            store?.register(MODEL_KEY, { serialize: () => [...serializeRoles(this), ...serializeReplacements(this)] });
        },

        destroy(): void {
            const store = window.Alpine?.store('nebulaModels') as NebulaModelStore | undefined;
            store?.unregister(MODEL_KEY);
        },

        uploading: false,
        dragIndex: null as number | null,
        dragOverIndex: null as number | null,

        get visibleImages(): GalleryImage[] {
            return this.images.filter((i) => !i.removed);
        },

        get removedImages(): GalleryImage[] {
            return this.images.filter((i) => i.removed && i.value_id);
        },

        getRealIndex(img: GalleryImage): number {
            return this.images.indexOf(img);
        },

        /**
         * At a store view, a value the merchant touched is the store's own from then on.
         *
         * @param img The gallery image.
         * @param field The value that changed.
         */
        changed(img: GalleryImage, field: 'label' | 'disabled'): void {
            img.use_default[field] = false;
        },

        /**
         * Assigns a role to an image; at a store view the role stops inheriting.
         *
         * @param role The role attribute code.
         * @param file The image file taking the role.
         */
        pickRole(role: GalleryRole, file: string): void {
            this[ROLE_PROPERTY[role]] = file;
            if (this.roleUseDefault) this.roleUseDefault[role] = false;
        },

        /**
         * The key an image posts under, by identity rather than position.
         *
         * @param img The gallery image.
         * @returns The form key for this image's fields.
         */
        postKey(img: GalleryImage): string {
            return img.value_id ? `v${img.value_id}` : `n${this.images.indexOf(img)}`;
        },

        /**
         * The key of an image's row. It follows the image through a reorder and a replaced file.
         *
         * @param img The gallery image.
         * @returns A key unique among the gallery's images.
         */
        rowKey(img: GalleryImage): string {
            return img.value_id ? `v${img.value_id}` : img.row_key ?? img.file;
        },

        startDrag(index: number, event: DragEvent): void {
            this.dragIndex = index;
            if (event.dataTransfer) {
                event.dataTransfer.effectAllowed = 'move';
                event.dataTransfer.setData('text/plain', String(index));
            }
        },

        endDrag(): void {
            this.dragIndex = null;
            this.dragOverIndex = null;
        },

        dragOver(index: number): void {
            if (this.dragIndex === null || this.dragIndex === index) return;
            this.dragOverIndex = index;
        },

        drop(index: number): void {
            if (this.dragIndex === null || this.dragIndex === index) {
                this.dragIndex = null;
                this.dragOverIndex = null;
                return;
            }
            const item = this.images.splice(this.dragIndex, 1)[0];
            if (item) {
                this.images.splice(index, 0, item);
            }
            this.images.forEach((img, i) => { img.position = i + 1; });
            if (this.positionUseDefault !== null) this.positionUseDefault = false;
            this.dragIndex = null;
            this.dragOverIndex = null;
        },

        handleDrop(event: DragEvent): void {
            this.uploadDragging = false;
            if (event.dataTransfer?.files.length) {
                void this.uploadFiles(event.dataTransfer.files);
            }
        },

        handleFiles(event: Event): void {
            const input = event.target as HTMLInputElement;
            if (input.files) {
                void this.uploadFiles(input.files);
            }
            input.value = '';
        },

        async uploadFiles(files: FileList): Promise<void> {
            this.uploading = true;
            for (const file of Array.from(files)) {
                await this.uploadFile(file);
            }
            this.uploading = false;
        },

        async uploadFile(file: File): Promise<void> {
            const formData = new FormData();
            formData.append('image', file);
            formData.append('form_key', this.formKey);

            try {
                const resp = await fetch(this.uploadUrl, {
                    method: 'POST',
                    body: formData,
                    credentials: 'same-origin',
                    headers: { 'X-Requested-With': 'XMLHttpRequest' },
                });
                if (!resp.ok) {
                    throw new Error('HTTP ' + String(resp.status));
                }
                const result = await resp.json() as UploadResult;
                if (!result.error && result.file && result.url) {
                    const newImg: GalleryImage = {
                        value_id: null,
                        file: result.file,
                        url: result.url,
                        source_url: result.url,
                        label: '',
                        position: this.images.length + 1,
                        disabled: false,
                        removed: false,
                        media_type: 'image',
                        new: true,
                        use_default: { inheritable: false, label: false, disabled: false },
                    };
                    this.images.push(newImg);
                    if (this.visibleImages.length === 1) {
                        this.baseImage = result.file;
                        this.smallImage = result.file;
                        this.thumbnailImage = result.file;
                        this.swatchImage = result.file;
                    }
                } else {
                    window.nebulaToast?.('error', 'Upload error: ' + (result.message ?? 'Unknown error'));
                }
            } catch (e) {
                console.error('Upload failed:', e);
                window.nebulaToast?.('error', 'Upload failed. Check console for details.');
            }
        },

        /**
         * Shows another picture on an image's row and saves it in that image's place.
         *
         * A saved image keeps its file and gallery record until the product is saved, so its roles keep
         * matching. An image uploaded in this session has no record yet and takes the new file itself.
         *
         * @param img The gallery image.
         * @param picture The uploaded file and its full size URL, as the upload endpoint answers them.
         */
        replaceImage(img: GalleryImage, picture: { file: string; url: string }): void {
            if (img.value_id) {
                img.replacement = picture.file;
            } else {
                img.row_key ??= img.file;
                for (const property of Object.values(ROLE_PROPERTY)) {
                    if (this[property] === img.file) this[property] = picture.file;
                }
                img.file = picture.file;
            }
            img.url = picture.url;
            img.source_url = picture.url;
        },

        removeImage(index: number): void {
            const img = this.images[index];
            if (!img) return;
            img.removed = true;
            const file = img.file;
            if (this.baseImage === file) this.baseImage = '';
            if (this.smallImage === file) this.smallImage = '';
            if (this.thumbnailImage === file) this.thumbnailImage = '';
            if (this.swatchImage === file) this.swatchImage = '';
        },
    };
}

export function registerMediaGallery(): void {
    const install = (): void => {
        window.Alpine?.data('nebulaMediaGallery', createMediaGallery);
    };

    document.addEventListener('alpine:init', install);
}
