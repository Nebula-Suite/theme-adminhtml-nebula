#!/usr/bin/env node
/**
 * Emits types/nebula.d.ts — the public JavaScript surface a third-party module
 * compiles against: `window.Nebula`, `window.NebulaField`, the `nebulaModels`
 * store, field/modal/grid shapes. Generated from ts/types.ts by the TypeScript
 * compiler so it cannot drift from the code; ts/__tests__/types-current.test.ts
 * regenerates it in memory and fails `npm test` when the committed file differs.
 *
 * Consuming it from a module's own TypeScript, with the theme installed under
 * vendor/ (paths relative to the module's web/ directory):
 *
 *     /// <reference path="../../../../../../vendor/nebula/theme-adminhtml-backend/web/types/nebula.d.ts" />
 *
 * plus `npm i -D alpinejs` for the Alpine types the file imports. Run
 * `npm run build:types` after changing ts/types.ts.
 */
import { execFileSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, relative } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const web = dirname(fileURLToPath(import.meta.url));
export const OUTPUT = join(web, 'types', 'nebula.d.ts');

const HEADER = `/**
 * Nebula admin — public JavaScript types.
 *
 * GENERATED from src/theme-adminhtml-nebula/web/ts/types.ts by build-types.mjs; do not edit.
 * \`npm run build:types\` regenerates it, \`npm test\` fails when it is stale.
 *
 * What a third-party module may rely on: \`window.Nebula\` (validation, confirm/prompt/upsell,
 * postAction, the save loader, \`t()\` for translations), \`window.NebulaField.base()\` for a
 * custom field component, \`Alpine.store('nebulaModels')\`, and the shapes below. Anything not
 * declared here is internal and may change in a patch release.
 *
 * Reference it from your module's TypeScript, e.g.
 *   /// <reference path="../../../../../../vendor/nebula/theme-adminhtml-backend/web/types/nebula.d.ts" />
 * and install \`alpinejs\` as a dev dependency for the Alpine types it imports.
 */
`;

/** @returns {string} */
export function generate() {
    const scratch = mkdtempSync(join(tmpdir(), 'nebula-types-'));
    try {
        execFileSync(
            process.execPath,
            [
                join(web, 'node_modules', 'typescript', 'bin', 'tsc'),
                'ts/types.ts',
                '--declaration', '--emitDeclarationOnly',
                '--outDir', scratch,
                '--module', 'esnext', '--moduleResolution', 'bundler', '--target', 'es2022',
                '--strict', '--skipLibCheck',
            ],
            { cwd: web, stdio: 'pipe' },
        );

        return HEADER + readFileSync(join(scratch, 'types.d.ts'), 'utf8');
    } finally {
        rmSync(scratch, { recursive: true, force: true });
    }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
    const output = generate();
    if (process.argv.includes('--check')) {
        if (readFileSync(OUTPUT, 'utf8') !== output) {
            throw new Error('Public JavaScript types are stale. Run npm run build:types.');
        }
        console.log('[types] Committed types match their source.');
    } else {
        writeFileSync(OUTPUT, output);
        console.log(`[types] wrote ${relative(process.cwd(), OUTPUT)} (${output.split('\n').length} lines)`);
    }
}
