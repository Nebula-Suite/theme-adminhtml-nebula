/**
 * Entry bundle for form pages. Registers the `nebulaForm` Alpine component
 * + the Ctrl/Cmd-S shortcut + the save-loader overlay.
 * Must be loaded after nebula-core.js.
 */

import { bootFormSectionLink } from './components/form-section-link';
import { registerForm } from './form';

registerForm();

// After alpine:init has shown the first tab, so a reveal presses buttons Alpine already owns.
document.addEventListener('alpine:initialized', bootFormSectionLink);
