import type { CodeEditor, PlaceInsertion } from './types';

/**
 * Zero-dependency {@link CodeEditor} backed by a plain `<textarea>`.
 *
 * This is the portable fallback and the unit-test target: it needs no build
 * step and no browser features beyond `selectionStart`/`selectionEnd`, so the
 * core can be exercised in happy-dom. {@link CodeMirrorEditor} is the richer
 * implementation (syntax highlighting, line numbers) selected at runtime when
 * its bundle is present; both satisfy the same interface, so the core and the
 * native-admin port never know which one they are driving.
 */
export class TextareaCodeEditor implements CodeEditor {
    private handler: ((value: string) => void) | null = null;

    private readonly onInput = (): void => {
        this.handler?.(this.textarea.value);
    };

    constructor(private readonly textarea: HTMLTextAreaElement) {
        this.textarea.addEventListener('input', this.onInput);
    }

    getValue(): string {
        return this.textarea.value;
    }

    setValue(value: string): void {
        this.textarea.value = value;
    }

    onChange(handler: (value: string) => void): void {
        this.handler = handler;
    }

    insertAtCursor(text: string, place?: PlaceInsertion): void {
        const source = this.textarea.value;
        const atCaret = {
            from: this.textarea.selectionStart ?? source.length,
            to: this.textarea.selectionEnd ?? source.length,
            text,
        };
        const change = place?.(source, atCaret) ?? atCaret;

        this.textarea.value = source.slice(0, change.from) + change.text + source.slice(change.to);

        // Drop the caret just after the inserted text so a second insert appends
        // rather than overwriting the first.
        const caret = change.from + change.text.length;
        this.textarea.selectionStart = caret;
        this.textarea.selectionEnd = caret;

        // Mirror what a keystroke would do, so the core's change handler fires.
        this.onInput();
    }

    focus(): void {
        this.textarea.focus();
    }

    destroy(): void {
        this.textarea.removeEventListener('input', this.onInput);
        this.handler = null;
    }
}
