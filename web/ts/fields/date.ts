/**
 * nebulaField_date — native date input holding an ISO-8601 value, serialized to
 * the admin locale's numeric date with a four-digit year (en-US "8/1/2026",
 * de-DE "1.8.2026").
 *
 * That is what the stock admin calendar posts and what every core consumer
 * parses: `Stdlib\DateTime\Filter\Date` feeds the string to an IntlDateFormatter
 * in the locale's SHORT pattern. The parser is lenient, so posting ISO does not
 * fail — "2026-08-01" is read as month 2026 / day 8 / year 01 and stored as
 * 2169-10-08. Silent corruption, which is why this is the default rather than
 * an opt-in: the only consumers of a Nebula date field are core save
 * controllers (design schedule, catalog rule, sales rule, customer DOB) and
 * every one of them wants the locale form.
 *
 * Four-digit year on purpose. The SHORT pattern's year is `yy`, but ICU parses
 * leniently and accepts a long one, and core posts a long one too — its form
 * fields use `getDateFormatWithLongYear()`. A two-digit year would pivot a 1950
 * date of birth into 2050.
 */

import { createBaseField, isWithheld } from './base';
import type { NebulaFieldConfig, NebulaFieldBase, SerializedPair } from '../types';

/**
 * Parse `YYYY-MM-DD` as a *local* date. `new Date('2026-08-01')` is UTC
 * midnight, which formats as the previous day anywhere west of Greenwich.
 */
function localDateFromIso(iso: string): Date | null {
    const match = /^(\d{4})-(\d{2})-(\d{2})/.exec(iso);
    if (!match) {
        return null;
    }
    const date = new Date(Number(match[1]), Number(match[2]) - 1, Number(match[3]));
    return Number.isNaN(date.getTime()) ? null : date;
}

/**
 * Write a date in an ICU pattern the way core's form component does: the day always has two digits.
 *
 * @param {Date} date
 * @param {string} pattern Holds only `y`, `M`, `d` and separators.
 * @returns {string}
 */
function formatByPattern(date: Date, pattern: string): string {
    const month = String(date.getMonth() + 1);

    return pattern.replace(/y+|M+|d+/g, (token) => {
        if (token[0] === 'y') {
            return String(date.getFullYear()).padStart(4, '0');
        }
        return token[0] === 'd' ? String(date.getDate()).padStart(2, '0') : month.padStart(token.length, '0');
    });
}

export function registerDateField(): void {
    document.addEventListener('alpine:init', () => {
        window.Alpine.data('nebulaField_date', (config: NebulaFieldConfig = {}) => {
            const base = createBaseField(config);
            const locale = typeof config.locale === 'string' && config.locale ? config.locale : 'en-US';

            return {
                ...base,
                serialize(this: NebulaFieldBase): SerializedPair[] {
                    if (!this.fieldName || isWithheld(this)) {
                        return [];
                    }
                    const raw = this.value;
                    if (raw === null || raw === undefined || raw === '') {
                        return [{ name: this.fieldName, value: '' }];
                    }
                    const parsed = localDateFromIso(String(raw));
                    if (!parsed) {
                        // Not an ISO date — pass it through rather than guess.
                        return [{ name: this.fieldName, value: String(raw) }];
                    }
                    if (typeof config.datePattern === 'string') {
                        return [{ name: this.fieldName, value: formatByPattern(parsed, config.datePattern) }];
                    }
                    const formatted = new Intl.DateTimeFormat(locale, {
                        year: 'numeric',
                        month: 'numeric',
                        day: 'numeric',
                    }).format(parsed);

                    return [{ name: this.fieldName, value: formatted }];
                },
            };
        });
    });
}
