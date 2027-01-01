/**
 * Replacing a gallery picture.
 *
 * Core drops an image's label, order, hidden flag and roles for every store view when it is removed and
 * added again, so a saved image keeps its record and posts the new file beside it.
 */

import Alpine from 'alpinejs';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { createMediaGallery, serializeReplacements, type GalleryImage } from '../components/catalog/media-gallery';

const EDITED = { file: '/a/edited.png.tmp', url: 'https://shop.test/media/tmp/a/edited.png' };

function image(valueId: string | null, file: string): GalleryImage {
    return {
        value_id: valueId, file, url: 'thumb', source_url: 'full', label: 'Front', position: 1, disabled: false,
        removed: false, media_type: 'image', new: valueId === null,
        use_default: { inheritable: valueId !== null, label: valueId !== null, disabled: valueId !== null },
    };
}

describe('replacing a saved picture', () => {
    it('keeps the record, its roles and its inherited values, and posts the new file beside them', () => {
        const gallery = createMediaGallery({
            images: [image('84', '/m/a.jpg'), image('85', '/m/b.jpg')],
            baseImage: '/m/a.jpg',
            roleUseDefault: { image: true },
        });
        gallery.replaceImage(gallery.images[0]!, EDITED);

        expect(gallery.images[0]).toMatchObject({
            value_id: '84', file: '/m/a.jpg', url: EDITED.url, source_url: EDITED.url, label: 'Front',
            use_default: { inheritable: true, label: true, disabled: true },
        });
        expect(gallery.baseImage).toBe('/m/a.jpg');
        expect(gallery.roleUseDefault).toEqual({ image: true });
        expect(serializeReplacements(gallery)).toEqual([
            { name: 'product[media_gallery][images][v84][replacement]', value: EDITED.file },
        ]);
    });

    it('posts only the last of two edits', () => {
        const gallery = createMediaGallery({ images: [image('84', '/m/a.jpg')] });
        gallery.replaceImage(gallery.images[0]!, EDITED);
        gallery.replaceImage(gallery.images[0]!, { file: '/a/second.png.tmp', url: 'second' });

        expect(serializeReplacements(gallery).map((pair) => pair.value)).toEqual(['/a/second.png.tmp']);
    });

    it('posts nothing for an untouched image or one removed after the edit', () => {
        const gallery = createMediaGallery({ images: [image('84', '/m/a.jpg'), image('85', '/m/b.jpg')] });
        gallery.replaceImage(gallery.images[0]!, EDITED);
        gallery.removeImage(0);

        expect(serializeReplacements(gallery)).toEqual([]);
    });
});

describe('replacing a picture uploaded in this session', () => {
    it('swaps the file, moves only the roles that pointed at it, and posts no replacement', () => {
        const gallery = createMediaGallery({
            images: [image('84', '/m/a.jpg'), image(null, '/n/new.jpg.tmp')],
            baseImage: '/n/new.jpg.tmp',
            smallImage: '/m/a.jpg',
            swatchImage: '/n/new.jpg.tmp',
        });
        gallery.replaceImage(gallery.images[1]!, EDITED);

        expect(gallery.images[1]!.file).toBe(EDITED.file);
        expect([gallery.baseImage, gallery.smallImage, gallery.thumbnailImage, gallery.swatchImage])
            .toEqual([EDITED.file, '/m/a.jpg', '', EDITED.file]);
        expect(serializeReplacements(gallery)).toEqual([]);
    });
});

describe('the row key', () => {
    it('stays with its picture through a reorder and a replaced upload', () => {
        const gallery = createMediaGallery({ images: [image(null, '/n/a.jpg.tmp'), image(null, '/n/b.jpg.tmp')] });
        const [first, second] = [gallery.images[0]!, gallery.images[1]!];
        const keys = [gallery.rowKey(first), gallery.rowKey(second)];

        gallery.images.reverse();
        gallery.replaceImage(first, EDITED);

        expect([gallery.rowKey(first), gallery.rowKey(second)]).toEqual(keys);
    });
});

describe('the role radios of a replaced upload', () => {
    const TEMPLATE = resolve(__dirname, '../../../../module-nebula-theme/view/adminhtml/templates/eav/snippet/media_gallery.phtml');

    afterEach(() => {
        Alpine.destroyTree(document.body);
        document.body.innerHTML = '';
    });

    it('post the new file, not the one that is gone', async () => {
        const radios = readFileSync(TEMPLATE, 'utf8').match(/<input type="radio"[^>]*>/g) ?? [];
        expect(radios).toHaveLength(4);

        const upload = '/n/new.jpg.tmp';
        const gallery = Alpine.reactive(createMediaGallery({
            images: [image(null, upload)],
            baseImage: upload, smallImage: upload, thumbnailImage: upload, swatchImage: upload,
        }));
        document.body.innerHTML = `<form><template x-for="img in images" :key="img.position"><div>${radios.join('')}</div></template></form>`;
        const form = document.querySelector('form')!;
        Alpine.addScopeToNode(form, gallery);
        Alpine.initTree(form);
        await Alpine.nextTick();
        const values = (): string[] => [...form.querySelectorAll('input')].map((radio) => radio.value);
        expect(values()).toEqual([upload, upload, upload, upload]);

        gallery.replaceImage(gallery.images[0]!, EDITED);
        await Alpine.nextTick();

        expect(values()).toEqual([EDITED.file, EDITED.file, EDITED.file, EDITED.file]);
        expect([...form.querySelectorAll('input')].every((radio) => radio.checked)).toBe(true);
    });
});
