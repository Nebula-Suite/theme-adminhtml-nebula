import '../styles/quill.css';

import { createStandaloneQuill, registerQuillField } from '../fields/quill';
import type { NebulaQuillController } from '../fields/quill';

declare global {
    interface Window {
        NebulaQuill?: {
            create(
                host: HTMLElement,
                value: string,
                onChange: (html: string) => void,
            ): NebulaQuillController;
        };
    }
}

registerQuillField();

// Expose a standalone factory so non-NebulaForm hosts (e.g. the Nebula CMS live
// inspector) can mount a Quill editor over their own reactive state.
window.NebulaQuill = {
    create: (host, value, onChange) => createStandaloneQuill(host, value, onChange),
};
