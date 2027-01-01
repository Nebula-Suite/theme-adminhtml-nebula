/**
 * The product gallery at a store view.
 *
 * Core writes every gallery value it receives at a store view as that store's own copy, unless the
 * image says `*_use_default`, and every role likewise unless `use_default[<role>]` says so. So the
 * component carries which values still follow the default, and only a value the merchant touches
 * stops following it. At the default scope there is nothing to inherit: the image flags keep their
 * shape with every value false, and the gallery flags stay null.
 */

import { describe, expect, it } from 'vitest';
import { createMediaGallery, type GalleryImage } from '../components/catalog/media-gallery';

function image(valueId: string, file: string, inherits: boolean): GalleryImage {
    return {
        value_id: valueId, file, url: '', source_url: '', label: '', position: 0, disabled: false, removed: false,
        media_type: 'image', new: false, use_default: { inheritable: inherits, label: inherits, disabled: inherits },
    };
}

function storeView() {
    return createMediaGallery({
        images: [image('84', '/m/a.jpg', true), image('85', '/m/b.jpg', true)],
        baseImage: '/m/a.jpg',
        positionUseDefault: true,
        roleUseDefault: { image: true, small_image: true, thumbnail: true, swatch_image: true },
    });
}

describe('media gallery at a store view', () => {
    it('keeps every value inherited when nothing is touched', () => {
        const gallery = storeView();

        expect(gallery.images.map((img) => img.use_default)).toEqual([
            { inheritable: true, label: true, disabled: true }, { inheritable: true, label: true, disabled: true },
        ]);
        expect(gallery.positionUseDefault).toBe(true);
        expect(Object.values(gallery.roleUseDefault ?? {})).toEqual([true, true, true, true]);
    });

    it('lets only the touched value stop inheriting', () => {
        const gallery = storeView();
        gallery.changed(gallery.images[1]!, 'label');

        expect(gallery.images[1]!.use_default).toEqual({ inheritable: true, label: false, disabled: true });
        expect(gallery.images[0]!.use_default).toEqual({ inheritable: true, label: true, disabled: true });
    });

    it('makes the order the store view\'s own once it is dragged', () => {
        const gallery = storeView();
        gallery.dragIndex = 1;
        gallery.drop(0);

        expect(gallery.positionUseDefault).toBe(false);
    });

    it('makes a role the store view\'s own once it is picked', () => {
        const gallery = storeView();
        gallery.pickRole('small_image', '/m/b.jpg');

        expect(gallery.smallImage).toBe('/m/b.jpg');
        expect(gallery.roleUseDefault).toEqual({ image: true, small_image: false, thumbnail: true, swatch_image: true });
    });

    it('inherits nothing at the default scope', () => {
        const gallery = createMediaGallery({ images: [image('84', '/m/a.jpg', false)] });
        gallery.changed(gallery.images[0]!, 'label');
        gallery.pickRole('image', '/m/a.jpg');
        gallery.dragIndex = 0;
        gallery.drop(0);

        expect(gallery.images[0]!.use_default).toEqual({ inheritable: false, label: false, disabled: false });
        expect(gallery.positionUseDefault).toBeNull();
        expect(gallery.roleUseDefault).toBeNull();
        expect(gallery.baseImage).toBe('/m/a.jpg');
    });
});
