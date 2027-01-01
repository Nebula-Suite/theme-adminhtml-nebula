/**
 * The product gallery's post keys.
 *
 * Every image posts its fields under `product[media_gallery][images][<key>]`, and PHP keeps the
 * last value per key. A removed image used to post under `visibleImages.length + n` while visible
 * ones used their index in the full list, so removing the first of three gave the removed row the
 * third image's key: its `file`, `value_id` and `removed=1` won, and the third image's own edits
 * never reached Magento.
 */

import { describe, expect, it } from 'vitest';
import { createMediaGallery, type GalleryImage } from '../components/catalog/media-gallery';

function image(valueId: string | null, file: string): GalleryImage {
    return {
        value_id: valueId, file, url: '', source_url: '', label: '', position: 0,
        disabled: false, removed: false, media_type: 'image', new: valueId === null,
        use_default: { inheritable: false, label: false, disabled: false },
    };
}

function postedKeys(gallery: ReturnType<typeof createMediaGallery>): string[] {
    return [...gallery.visibleImages, ...gallery.removedImages].map((img) => gallery.postKey(img));
}

describe('media gallery post keys', () => {
    it('gives a removed image a key no visible image uses', () => {
        const gallery = createMediaGallery({
            images: [image('84', '/m/main.jpg'), image('85', '/m/alt.jpg'), image('86', '/m/back.jpg')],
        });
        gallery.removeImage(0);

        const keys = postedKeys(gallery);
        expect(new Set(keys).size).toBe(keys.length);
        expect(gallery.postKey(gallery.images[2]!)).toBe('v86');
    });

    it('keeps a key when drag order changes', () => {
        const gallery = createMediaGallery({ images: [image('84', '/m/a.jpg'), image('85', '/m/b.jpg')] });
        const before = gallery.postKey(gallery.images[1]!);
        gallery.dragIndex = 1;
        gallery.drop(0);

        expect(gallery.postKey(gallery.images[0]!)).toBe(before);
    });

    it('never gives a new upload a stored image key', () => {
        const gallery = createMediaGallery({
            images: [image('84', '/m/a.jpg'), image('85', '/m/b.jpg'), image(null, '/tmp/new.jpg')],
        });
        gallery.removeImage(0);

        const keys = postedKeys(gallery);
        expect(new Set(keys).size).toBe(keys.length);
        expect(gallery.postKey(gallery.images[2]!)).toMatch(/^n/);
    });
});
