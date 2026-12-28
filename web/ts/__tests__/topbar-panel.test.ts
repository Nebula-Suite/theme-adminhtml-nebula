import { beforeEach, describe, expect, it } from 'vitest';
import { createNebulaTopbarPanel } from '../components/menu';

describe('narrow screen menu panel', () => {
    let wrapper: HTMLElement;
    let toggle: HTMLButtonElement;
    let entry: HTMLAnchorElement;
    let outside: HTMLButtonElement;
    let panel: ReturnType<typeof createNebulaTopbarPanel>;

    beforeEach(() => {
        document.body.innerHTML = `
            <div id="wrapper"><button id="toggle"></button><a id="entry" href="#"></a></div>
            <button id="outside"></button>`;
        wrapper = document.getElementById('wrapper') as HTMLElement;
        toggle = document.getElementById('toggle') as HTMLButtonElement;
        entry = document.getElementById('entry') as HTMLAnchorElement;
        outside = document.getElementById('outside') as HTMLButtonElement;
        panel = createNebulaTopbarPanel();
        panel.open = true;
        wrapper.addEventListener('focusout', (event) => panel.closeOnFocusLeave(event));
    });

    it('stays open while focus moves inside it', () => {
        toggle.focus();
        entry.focus();

        expect(panel.open).toBe(true);
    });

    it('closes when focus moves to a control outside it', () => {
        entry.focus();
        outside.focus();

        expect(panel.open).toBe(false);
    });

    it('stays open when focus goes nowhere', () => {
        entry.focus();
        entry.blur();

        expect(panel.open).toBe(true);
    });

    it('returns focus to the menu button when dismissed', () => {
        entry.focus();

        panel.dismiss(toggle);

        expect(panel.open).toBe(false);
        expect(document.activeElement).toBe(toggle);
    });

    it('leaves focus alone when already closed', () => {
        panel.open = false;
        outside.focus();

        panel.dismiss(toggle);

        expect(document.activeElement).toBe(outside);
    });
});
