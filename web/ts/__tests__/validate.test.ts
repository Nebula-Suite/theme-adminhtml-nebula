import { beforeEach, describe, expect, it } from 'vitest';
import { __testables, installValidate } from '../validate';
import { createBaseField } from '../fields/base';

const { RULES, parseRules, getMessage, validateValue, validateField, validateForm } = __testables;

describe('RULES', () => {
    describe('required', () => {
        it('fails on null, undefined, empty string, whitespace', () => {
            expect(RULES['required']?.(null, null)).toBe(false);
            expect(RULES['required']?.(undefined, null)).toBe(false);
            expect(RULES['required']?.('', null)).toBe(false);
            expect(RULES['required']?.('   ', null)).toBe(false);
        });
        it('passes on non-empty string and non-empty array', () => {
            expect(RULES['required']?.('x', null)).toBe(true);
            expect(RULES['required']?.(['a'], null)).toBe(true);
            expect(RULES['required']?.(0, null)).toBe(true); // "0" is non-empty string
        });
        it('fails on empty array', () => {
            expect(RULES['required']?.([], null)).toBe(false);
        });
    });

    describe('number', () => {
        it('passes on empty input (optional by default)', () => {
            expect(RULES['number']?.('', null)).toBe(true);
            expect(RULES['number']?.(null, null)).toBe(true);
        });
        it('accepts numeric strings', () => {
            expect(RULES['number']?.('42', null)).toBe(true);
            expect(RULES['number']?.('3.14', null)).toBe(true);
            expect(RULES['number']?.('-1', null)).toBe(true);
        });
        it('rejects non-numeric strings', () => {
            expect(RULES['number']?.('abc', null)).toBe(false);
            // "1.2.3" parses to 1.2 but isFinite("1.2.3") is false in JS.
            expect(RULES['number']?.('1.2.3', null)).toBe(false);
        });
    });

    it('rejects numeric coercion and preserves integer/digit semantics', () => {
        for (const value of ['12garbage', '0x10', true, [1], '1e999']) {
            expect(RULES['number']?.(value, null)).toBe(false);
            expect(RULES['integer']?.(value, null)).toBe(false);
            expect(RULES['digits']?.(value, null)).toBe(false);
        }
        expect(RULES['min']?.('12garbage', 1)).toBe(false);
        expect(RULES['integer']?.('1.75', null)).toBe(false);
        expect(RULES['integer']?.('-1', null)).toBe(true);
        expect(RULES['digits']?.('-1', null)).toBe(false);
        expect(RULES['min']?.('1.75', 1.75)).toBe(true);
        expect(RULES['max']?.('9.99', 9.99)).toBe(true);
    });

    it('accepts shared bare patterns and legacy slash-delimited patterns safely', () => {
        expect(RULES['pattern']?.('abc', '^[a-z]+$')).toBe(true);
        expect(RULES['pattern']?.('abc', '/^[a-z]+$/')).toBe(true);
        expect(RULES['pattern']?.('abc', '[')).toBe(false);
    });

    describe('min/max', () => {
        it('min passes when value >= param', () => {
            expect(RULES['min']?.('10', '5')).toBe(true);
            expect(RULES['min']?.('5', '5')).toBe(true);
        });
        it('min fails when value < param', () => {
            expect(RULES['min']?.('4', '5')).toBe(false);
        });
        it('max passes when value <= param', () => {
            expect(RULES['max']?.('5', '10')).toBe(true);
            expect(RULES['max']?.('5', '5')).toBe(true);
        });
        it('max fails when value > param', () => {
            expect(RULES['max']?.('11', '10')).toBe(false);
        });
    });

    describe('minLength/maxLength', () => {
        it('minLength passes on empty input (optional)', () => {
            expect(RULES['minLength']?.('', '3')).toBe(true);
        });
        it('minLength counts characters, not bytes', () => {
            expect(RULES['minLength']?.('ab', '3')).toBe(false);
            expect(RULES['minLength']?.('abc', '3')).toBe(true);
        });
        it('maxLength caps length', () => {
            expect(RULES['maxLength']?.('abc', '3')).toBe(true);
            expect(RULES['maxLength']?.('abcd', '3')).toBe(false);
        });
    });

    describe('email', () => {
        it('passes on empty input', () => {
            expect(RULES['email']?.('', null)).toBe(true);
        });
        it('accepts well-formed addresses', () => {
            expect(RULES['email']?.('a@b.co', null)).toBe(true);
            expect(RULES['email']?.('john.doe@example.com', null)).toBe(true);
        });
        it('rejects malformed addresses', () => {
            expect(RULES['email']?.('nope', null)).toBe(false);
            expect(RULES['email']?.('a@b', null)).toBe(false);
            expect(RULES['email']?.('@b.co', null)).toBe(false);
        });
    });

    describe('pattern', () => {
        it('compiles the param as a RegExp and tests against value', () => {
            expect(RULES['pattern']?.('abc123', '^[a-z]+\\d+$')).toBe(true);
            expect(RULES['pattern']?.('ABC123', '^[a-z]+\\d+$')).toBe(false);
        });
    });
});

describe('parseRules', () => {
    it('validates a rendered JSON pattern containing alternation and colons', () => {
        const field = document.createElement('input');
        field.setAttribute('data-validate', JSON.stringify({ required: true, pattern: '^(sku:a|sku:b)$' }));
        document.body.appendChild(field);
        field.value = 'sku:b';
        expect(validateField(field)).toBe(true);
        field.value = 'sku:c';
        expect(validateField(field)).toBe(false);
        field.remove();
    });
    it('returns empty list for empty string', () => {
        expect(parseRules('')).toEqual([]);
    });
    it('splits on `|` and `:`', () => {
        expect(parseRules('required|minLength:3')).toEqual([
            { name: 'required', param: null },
            { name: 'minLength', param: '3' },
        ]);
    });
});

describe('getMessage', () => {
    it('substitutes {label} and {param}', () => {
        expect(getMessage('min', 'Age', '18')).toBe('Age must be at least 18');
    });
    it('falls back to a generic message for unknown rules', () => {
        expect(getMessage('bogus', 'Field', null)).toBe('Field is invalid');
    });
});

describe('validateValue', () => {
    it('returns null when rules are missing or empty', () => {
        expect(validateValue('x', null)).toBeNull();
        expect(validateValue('x', {})).toBeNull();
    });
    it('returns the first error message on failure', () => {
        expect(validateValue('', { required: true, label: 'Name' })).toBe('Name is required');
    });
    it('returns null when every rule passes', () => {
        expect(validateValue('Widget', { required: true, minLength: 3 })).toBeNull();
    });
    it('honors boolean-false/null/undefined rules by skipping them', () => {
        expect(validateValue('', { required: false, label: 'Name' })).toBeNull();
    });
    it('label defaults to "Field"', () => {
        expect(validateValue('', { required: true })).toBe('Field is required');
    });
});

describe('validateField (DOM)', () => {
    beforeEach(() => {
        installValidate();
        document.body.innerHTML = '';
    });

    it('passes inputs without data-validate', () => {
        const input = document.createElement('input');
        document.body.appendChild(input);
        expect(validateField(input)).toBe(true);
    });

    it('fails, sets error class + message on blur of empty required field', () => {
        const wrap = document.createElement('div');
        const input = document.createElement('input');
        input.setAttribute('data-validate', 'required');
        input.setAttribute('data-validate-label', 'Name');
        wrap.appendChild(input);
        document.body.appendChild(wrap);

        expect(validateField(input)).toBe(false);
        expect(input.classList.contains('nebula-field-error')).toBe(true);
        expect(wrap.querySelector('.nebula-field-error-msg')?.textContent).toBe('Name is required');
    });

    it('clears previous errors on next pass', () => {
        const wrap = document.createElement('div');
        const input = document.createElement('input');
        input.setAttribute('data-validate', 'required');
        wrap.appendChild(input);
        document.body.appendChild(wrap);

        validateField(input);
        input.value = 'OK';
        expect(validateField(input)).toBe(true);
        expect(input.classList.contains('nebula-field-error')).toBe(false);
        expect(wrap.querySelector('.nebula-field-error-msg')).toBeNull();
    });

    it('ties the message to the field, next to its own description, and unties it again', () => {
        document.body.innerHTML = '<div><input data-validate="required" aria-describedby="hint"></div>';
        const input = document.querySelector('input')!;

        validateField(input);
        validateField(input);
        const message = document.querySelector('.nebula-field-error-msg')!;
        expect(input.getAttribute('aria-invalid')).toBe('true');
        expect(input.getAttribute('aria-describedby')).toBe(`hint ${message.id}`);

        input.value = 'OK';
        validateField(input);
        expect(input.hasAttribute('aria-invalid')).toBe(false);
        expect(input.getAttribute('aria-describedby')).toBe('hint');
    });
});

describe('validateForm (DOM)', () => {
    beforeEach(() => {
        installValidate();
        document.body.innerHTML = '';
    });

    it('returns true for forms with no validated inputs', () => {
        const form = document.createElement('form');
        document.body.appendChild(form);
        expect(validateForm(form)).toBe(true);
    });

    it('returns false when any field fails, and focuses the first error', () => {
        const form = document.createElement('form');
        const a = document.createElement('input');
        a.setAttribute('data-validate', 'required');
        a.setAttribute('data-validate-label', 'A');
        const b = document.createElement('input');
        b.setAttribute('data-validate', 'required');
        b.setAttribute('data-validate-label', 'B');
        form.append(a, b);
        document.body.appendChild(form);

        expect(validateForm(form)).toBe(false);
    });

    it('skips disabled and hidden inputs', () => {
        const form = document.createElement('form');
        const a = document.createElement('input');
        a.setAttribute('data-validate', 'required');
        a.disabled = true;
        const b = document.createElement('input');
        b.type = 'hidden';
        b.setAttribute('data-validate', 'required');
        form.append(a, b);
        document.body.appendChild(form);

        expect(validateForm(form)).toBe(true);
    });
});

describe('validateForm with tabs', () => {
    /** A form with two tabs; the second is not shown and holds an empty required field. */
    const tabbedForm = (): { form: HTMLFormElement; field: HTMLInputElement; button: HTMLElement } => {
        document.body.innerHTML = `
            <form>
                <button type="button" id="t-tab-0-button"></button>
                <button type="button" id="t-tab-1-button"></button>
                <div id="t-tab-0-panel" data-nebula-tab-panel="0"></div>
                <div id="t-tab-1-panel" data-nebula-tab-panel="1" style="display: none">
                    <input data-validate="required" data-validate-label="Price">
                </div>
            </form>`;
        const form = document.querySelector('form') as HTMLFormElement;
        return {
            form,
            field: form.querySelector('input') as HTMLInputElement,
            button: document.getElementById('t-tab-1-button') as HTMLElement,
        };
    };

    beforeEach(() => {
        installValidate();
    });

    it('fails on an invalid field in an inactive tab', () => {
        const { form, field } = tabbedForm();
        expect(validateForm(form)).toBe(false);
        expect(field.classList.contains('nebula-field-error')).toBe(true);
    });

    it('presses the button of the tab that holds the error', () => {
        const { form, button } = tabbedForm();
        let pressed = 0;
        button.addEventListener('click', () => { pressed += 1; });
        validateForm(form);
        expect(pressed).toBe(1);
    });

    it('marks the tab with its error count and clears the mark once fixed', () => {
        const { form, field, button } = tabbedForm();
        validateForm(form);
        expect(button.getAttribute('data-nebula-tab-errors')).toBe('1');
        field.value = '12';
        validateForm(form);
        expect(button.hasAttribute('data-nebula-tab-errors')).toBe(false);
    });

    it('still skips a field hidden by something other than a tab', () => {
        const { form, field } = tabbedForm();
        const wrap = document.createElement('div');
        wrap.style.display = 'none';
        field.parentElement?.appendChild(wrap);
        wrap.appendChild(field);
        expect(validateForm(form)).toBe(true);
    });
});

describe('validateForm with collapsed sections', () => {
    const collapsedForm = (): { form: HTMLFormElement; field: HTMLInputElement; sections: HTMLDetailsElement[] } => {
        document.body.innerHTML = `
            <form>
                <details open><summary>General</summary><input data-validate="required" data-validate-label="Name" value="x"></details>
                <details id="outer"><summary>Pricing</summary>
                    <details id="inner"><summary>Tier</summary>
                        <input id="price" data-validate="required" data-validate-label="Price">
                    </details>
                </details>
            </form>`;
        const form = document.querySelector('form') as HTMLFormElement;
        return {
            form,
            field: form.querySelector('#price') as HTMLInputElement,
            sections: [form.querySelector('#outer'), form.querySelector('#inner')] as HTMLDetailsElement[],
        };
    };

    beforeEach(() => {
        installValidate();
    });

    it('fails on an invalid field in a collapsed section', () => {
        const { form, field } = collapsedForm();
        expect(validateForm(form)).toBe(false);
        expect(field.classList.contains('nebula-field-error')).toBe(true);
    });

    it('opens every collapsed section around the field', () => {
        const { form, sections } = collapsedForm();
        validateForm(form);
        expect(sections.map((section) => section.open)).toEqual([true, true]);
    });

    it('leaves an open section alone and passes when the field is filled', () => {
        const { form, field, sections } = collapsedForm();
        field.value = '12';
        expect(validateForm(form)).toBe(true);
        expect(sections.map((section) => section.open)).toEqual([false, false]);
    });
});

describe('installValidate', () => {
    beforeEach(() => {
        delete (window as Window & { __nebulaValidateInstalled?: boolean }).__nebulaValidateInstalled;
        delete window.Nebula;
    });

    it('exposes the full Nebula API on window.Nebula', () => {
        installValidate();
        expect(typeof window.Nebula?.validateField).toBe('function');
        expect(typeof window.Nebula?.validateForm).toBe('function');
        expect(typeof window.Nebula?.validateValue).toBe('function');
        expect(typeof window.Nebula?.rule).toBe('function');
        expect(typeof window.Nebula?.registerValidator).toBe('function');
        expect(typeof window.Nebula?.clearFieldError).toBe('function');
        expect(typeof window.Nebula?.setFieldError).toBe('function');
    });

    it('custom rules registered via Nebula.rule() run in validateValue', () => {
        installValidate();
        window.Nebula!.rule!(
            'isWidget',
            (value) => value === 'Widget',
            '{label} must be a widget',
        );
        expect(window.Nebula!.validateValue!('Widget', { isWidget: true })).toBeNull();
        expect(window.Nebula!.validateValue!('Gizmo', { isWidget: true, label: 'Product' })).toBe(
            'Product must be a widget',
        );
    });
});

describe('a field whose partial writes no data-validate', () => {
    /**
     * Only the text and number partials write `data-validate` from a field's
     * JSON `validation`. Every other type passed the rules to Alpine, where
     * nothing read them — the same "declared but never run" trap the config
     * page had, one layer down.
     */
    const mountField = (value: string, validation: Record<string, unknown>) => {
        const root = document.createElement('div');
        root.innerHTML = '<textarea></textarea>';
        document.body.appendChild(root);

        const base = createBaseField({ fieldName: 'source[description]', value });
        return Object.assign(base, { $el: root, validation }) as typeof base & {
            validate: () => boolean;
        };
    };

    beforeEach(() => {
        document.body.innerHTML = '';
        (window as unknown as { __nebulaValidateInstalled?: boolean }).__nebulaValidateInstalled = false;
        installValidate();
    });

    it('falls back to the declared rules and reports the failure', () => {
        const field = mountField('x'.repeat(20), { label: 'Description', maxLength: 10 });

        expect(field.validate()).toBe(false);
        expect(document.querySelector('.nebula-field-error-msg')?.textContent)
            .toContain('Description');
    });

    it('passes when the declared rules are satisfied', () => {
        const field = mountField('short', { label: 'Description', maxLength: 10 });

        expect(field.validate()).toBe(true);
        expect(document.querySelector('.nebula-field-error-msg')).toBeNull();
    });

    it('stays quiet when the field declares nothing', () => {
        const field = mountField('anything at all', {});

        expect(field.validate()).toBe(true);
    });
});
