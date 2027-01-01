import { beforeEach, describe, expect, it } from 'vitest';
import { registerDateField } from '../fields/date';
import type { NebulaFieldBase, NebulaFieldConfig } from '../types';

type Factory = (config?: NebulaFieldConfig) => NebulaFieldBase;

/**
 * Boot the component the way Alpine does and hand back its factory, so the
 * tests exercise the registered definition rather than a copy of it.
 */
function factory(): Factory {
    let captured: Factory | undefined;
    (window as unknown as { Alpine: { data: (n: string, f: Factory) => void } }).Alpine = {
        data: (_name: string, f: Factory) => {
            captured = f;
        },
    };
    registerDateField();
    document.dispatchEvent(new Event('alpine:init'));

    if (!captured) {
        throw new Error('nebulaField_date did not register');
    }

    return captured;
}

describe('nebulaField_date serialize', () => {
    let make: Factory;

    beforeEach(() => {
        make = factory();
    });

    it('posts the admin locale numeric date, not the ISO value', () => {
        const field = make({ fieldName: 'design[date_from]', value: '2026-08-01', locale: 'en-US' });

        expect(field.serialize()).toEqual([{ name: 'design[date_from]', value: '8/1/2026' }]);
    });

    it('follows the admin locale', () => {
        const field = make({ fieldName: 'design[date_from]', value: '2026-08-01', locale: 'de-DE' });

        expect(field.serialize()).toEqual([{ name: 'design[date_from]', value: '1.8.2026' }]);
    });

    /**
     * The reason the year is not the SHORT pattern's two digits: a two-digit
     * year pivots into the current century, so a date of birth would move by a
     * hundred years on every save.
     */
    it('keeps a four-digit year on a last-century date', () => {
        const field = make({ fieldName: 'dob', value: '1950-03-04', locale: 'en-US' });

        expect(field.serialize()).toEqual([{ name: 'dob', value: '3/4/1950' }]);
    });

    it.each([
        ['M/d/y', '8/01/2026'],
        ['dd-MM-y', '01-08-2026'],
        ['y/M/d', '2026/8/01'],
    ])('posts the pattern %s as core\'s form component does', (datePattern, value) => {
        const field = make({ fieldName: 'd', value: '2026-08-01', locale: 'en-US', datePattern });

        expect(field.serialize()).toEqual([{ name: 'd', value }]);
    });

    it('does not shift the day when the runtime timezone is behind UTC', () => {
        // Parsed as a local date rather than UTC midnight; a UTC parse would
        // format as the 31st in any western timezone.
        const field = make({ fieldName: 'd', value: '2026-08-01', locale: 'en-US' });

        expect(field.serialize()[0]?.value).toBe('8/1/2026');
    });

    it('posts an empty value for an empty field', () => {
        const field = make({ fieldName: 'd', value: '', locale: 'en-US' });

        expect(field.serialize()).toEqual([{ name: 'd', value: '' }]);
    });

    it('passes a non-ISO value through untouched', () => {
        const field = make({ fieldName: 'd', value: 'not a date', locale: 'en-US' });

        expect(field.serialize()).toEqual([{ name: 'd', value: 'not a date' }]);
    });

    it('serializes nothing when the field is disabled', () => {
        const field = make({ fieldName: 'd', value: '2026-08-01', disabled: true, locale: 'en-US' });

        expect(field.serialize()).toEqual([]);
    });
});
