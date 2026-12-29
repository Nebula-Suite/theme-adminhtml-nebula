import '../styles/quill.css';

import { createStandaloneQuill, registerQuillField } from '../fields/quill';
import type { NebulaQuillController } from '../fields/quill';
import { createEmailQuill, rebuildEmailSource } from '../fields/emailTokenBlots';
import type { EmailQuillController, EmailQuillOptions } from '../fields/emailTokenBlots';

declare global {
    interface Window {
        NebulaQuill?: {
            create(
                host: HTMLElement,
                value: string,
                onChange: (html: string) => void,
            ): NebulaQuillController;
            createEmail(
                host: HTMLElement,
                value: string,
                onChange: (src: string) => void,
                options?: EmailQuillOptions,
            ): EmailQuillController;
            rebuildEmailSource(source: string): string;
        };
    }
}

registerQuillField();

// Expose a standalone factory so non-NebulaForm hosts (e.g. the Nebula CMS live
// inspector) can mount a Quill editor over their own reactive state.
//
// `createEmail` is the email Visual tab's factory: its blots register on this
// same shared Quill class (Quill.register is global), so the email bundle must
// not — and does not — bundle its own Quill.
window.NebulaQuill = {
    create: (host, value, onChange) => createStandaloneQuill(host, value, onChange),
    createEmail: (host, value, onChange, options) => createEmailQuill(host, value, onChange, options),
    rebuildEmailSource,
};
