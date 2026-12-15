// @ts-check
import { build, context } from 'esbuild';
import { existsSync, readFileSync, mkdirSync, writeFileSync, readdirSync, statSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = dirname(fileURLToPath(import.meta.url));
const outDir = join(__dirname, 'js', 'dist');

/*
 * This package used to emit two bundles OUTSIDE itself, into
 * code/Nebula/EmailTemplateEditor/view/adminhtml/web (now src/module-nebula-email-template-editor):
 * the block builder's JS and CSS.
 * On 2026-08-24 the builder moved to nebula/module-email-block-builder, which has its
 * own esbuild build and emits into its own web/. Nothing about the builder is this package's
 * concern any more. Same boundary D37 drew for the dashboard and 2026-08-12 drew for the
 * image editor.
 */
/** JS bundles that emit OUTSIDE the theme (module-scoped, universal). Always unminified, no sourcemap. */
const moduleBundles = [
    /*
     * Bundles a module serves out of its own view/adminhtml/web/js/ rather than this theme's
     * js/dist/. Empty since Nebula_PageBuilder was removed from the free package;
     * its stage was the only entry. The mechanism stays because
     * assertOneBundlePerName below still relies on it to tell a module-served bundle from a
     * theme one.
     */
];
/** CSS entries esbuild compiles + bundles into the module. Always unminified, no sourcemap. */
const cssBundles = [];

/**
 * The theme's own bundles, and only those. A third-party module does NOT add an entry here: it
 * owns its build (esbuild, tsc or plain JS), emits into its own view/adminhtml/web/js/, and loads
 * the file from layout after `nebula.component.scripts` — see extension-seams.md §6.
 *
 * @type {Array<{entry: string, out: string}>}
 */
const bundles = [
    { entry: 'ts/nebula-core.ts', out: 'nebula-core.js' },
    { entry: 'ts/nebula-grid.ts', out: 'nebula-grid.js' },
    { entry: 'ts/nebula-form.ts', out: 'nebula-form.js' },
    { entry: 'ts/pages/media.ts', out: 'nebula-media.js' },
    { entry: 'ts/pages/quill.ts', out: 'nebula-quill.js' },
    { entry: 'ts/pages/directive.ts', out: 'nebula-directive.js' },
    { entry: 'ts/pages/bundle-options.ts', out: 'nebula-bundle-options.js' },
    { entry: 'ts/pages/custom-options.ts', out: 'nebula-custom-options.js' },
    { entry: 'ts/pages/customer-addresses.ts', out: 'nebula-customer-addresses.js' },
    { entry: 'ts/pages/customer-password.ts', out: 'nebula-customer-password.js' },
    { entry: 'ts/pages/customer-login-as.ts', out: 'nebula-customer-login-as.js' },
    { entry: 'ts/pages/catalog-product.ts', out: 'nebula-catalog-product.js' },
    // Category merchandiser: its own route, so its own bundle rather than weight
    // on every catalog page.
    { entry: 'ts/pages/merchandiser.ts', out: 'nebula-merchandiser.js' },
    /*
     * Nebula Image's editor and media library used to sit here — 1,233 lines this package built
     * for a module it does not ship, which `EditorAssets` then loaded back out of this theme. On
     * 2026-08-12 the editor moved to nebula/module-image, which now has its own esbuild
     * build and emits into its own view/adminhtml/web/js/, and the library's free-tier behaviour
     * merged into ts/components/media/picker.ts. Same boundary D37 drew for the dashboard.
     */
    // Nebula Email: the split-pane transactional email editor (Nebula_EmailTemplateEditor).
    { entry: 'ts/pages/email-editor.ts', out: 'nebula-email-editor.js' },
    /*
     * The Header & Footer page's bundle used to sit here, and its template loaded it out of
     * this theme with getViewFileUrl('js/dist/nebula-email-design.js'). Both the screen and
     * the bundle are nebula/module-email-block-builder's since 2026-08-24.
     */
    // The email kit: the free half's published cross-package contract, installed on
    // window.NebulaEmailKit. Loaded by the Pro builder and design pages, which need this
    // package's template splitting, CSS scoping and token model without importing its source.
    // See ts/email/kit.ts. Renaming the global or this output file breaks that package.
    { entry: 'ts/email/kit.ts', out: 'nebula-email-kit.js' },
    // The code editor, split OUT of the kit on purpose: makeCodeEditor pulls CodeMirror, which
    // is ~550kb of the 573kb the kit weighed when it was one bundle. Only the Header & Footer
    // screen needs an editor; the block builder does not, and must not pay for one. Installs on
    // window.NebulaEmailCodeEditor. See ts/email/code-editor-kit.ts.
    { entry: 'ts/email/code-editor-kit.ts', out: 'nebula-email-code-editor.js' },
    /*
     * The Nebula Pro dashboard used to sit here, commented out — 147K of output this package
     * built for a module it does not ship. On 2026-08-04 the source moved to
     * nebula/module-dashboard, which now has its own esbuild build and emits into its
     * own view/adminhtml/web/. Nothing about the dashboard is this package's concern any more.
     * See OPEN-WAVES.md D37.
     */
    /*
     * A standalone ts/rule-editor.ts bundle sat here "for pages that load rule-editor without
     * nebula-core (e.g., Catalog > Price Rules)". No such page exists: nothing referenced the
     * output, and the Catalog Price Rule edit screen renders its condition tree from the copy
     * nebula-core.ts imports, verified in a browser against the served bytes (#211). One source,
     * one output — the component ships inside nebula-core.js only.
     */
    // Vendor globals — dashboard/drag-drop phtml still reads window.Chart /
    // window.Sortable. npm-sourced, bundled, no more unversioned min.js files.
    { entry: 'ts/vendor-chart.ts', out: 'nebula-vendor-chart.js' },
    { entry: 'ts/vendor-sortable.ts', out: 'nebula-vendor-sortable.js' },
];

const watch = process.argv.includes('--watch');
const check = process.argv.includes('--check');
if (watch && check) {
    throw new Error('--check cannot be combined with --watch');
}
const prod = !watch;
// Source maps default to ON for development convenience but add ~1.6MB to
// the released artifact set. Production CI should run `SOURCEMAPS=false npm
// run build` (or pass --no-sourcemaps as the second positional flag) to
// emit only the .js files. Existing maps are retained; release archives can
// exclude them when distributing without source maps.
const sourcemap = (process.env.SOURCEMAPS ?? 'true').toLowerCase() !== 'false'
    && !process.argv.includes('--no-sourcemaps');

// A check compiles in memory. Normal builds overwrite their own outputs without
// removing working bundles before compilation has succeeded.
if (!check) mkdirSync(outDir, { recursive: true });

/** @param {import('esbuild').BuildOptions} options */
async function buildBundle(options) {
    const result = await build({ ...options, write: false });
    if (check) {
        for (const file of result.outputFiles ?? []) {
            if (!existsSync(file.path) || !readFileSync(file.path).equals(Buffer.from(file.contents))) {
                throw new Error(`Stale bundle: ${file.path}. Run npm run build:js and commit the rebuilt assets.`);
            }
        }
    } else {
        // Compile before overwriting, so an unresolved dependency preserves the
        // previous working version of this bundle.
        for (const file of result.outputFiles ?? []) {
            mkdirSync(dirname(file.path), { recursive: true });
            writeFileSync(file.path, file.contents);
        }
    }
}

/** @type {import('esbuild').BuildOptions} */
const sharedOptions = {
    // Keep source-map paths identical in a worktree with shared dependencies and a clean CI install.
    preserveSymlinks: true,
    bundle: true,
    format: 'iife',
    target: ['es2022'],
    platform: 'browser',
    minify: prod,
    sourcemap,
    logLevel: 'info',
    legalComments: 'none',
    charset: 'utf8',
    treeShaking: true,
};

// Module-scoped outputs (src/<module-package>/view/adminhtml/web/…) are committed,
// unminified assets — independent of --watch/prod and of SOURCEMAPS, they never minify and never
// emit a .map file.
/*
 * A module-scoped bundle is committed inside a module's own `view/adminhtml/web/js/`, which is a
 * path that looks hand-written — unlike `web/js/dist/`, which announces itself. Without a header
 * the first person to debug the stage edits the bundle, and their edit survives until somebody
 * happens to run a build. That is `#168` again in a narrower window, so the file says what it is.
 */
const moduleBanner = [
    '/*',
    ' * GENERATED FILE - DO NOT EDIT.',
    ' *',
    ' * Built from a TypeScript entry in src/theme-adminhtml-nebula/web/ts/ by',
    ' * src/theme-adminhtml-nebula/web/build.mjs (npm run build, in that directory).',
    ' * Edit the TypeScript and rebuild; an edit here is overwritten and is not typechecked,',
    ' * not unit tested, and not seen by review.',
    ' *',
    ' * This component existed twice and the copies diverged in production.',
    ' */',
].join('\n');

/** @type {import('esbuild').BuildOptions} */
const moduleJsOptions = {
    ...sharedOptions,
    minify: false,
    sourcemap: false,
    banner: { js: moduleBanner },
};

/** @type {import('esbuild').BuildOptions} */
const moduleCssOptions = {
    bundle: true,
    minify: false,
    sourcemap: false,
    logLevel: 'info',
    legalComments: 'none',
    charset: 'utf8',
    loader: { '.css': 'css' },
};

/*
 * A bundle name must exist in exactly one tree.
 *
 * The free PageBuilder stage existed twice: this theme built, typechecked and unit tested
 * ts/pages/pagebuilder.ts into js/dist/nebula-pagebuilder.js, which no page ever requested, while
 * every merchant ran a hand-written copy committed inside Nebula_PageBuilder (since
 * removed from the free package). They
 * diverged, and the divergence reached production — the served copy lacked the form key, so the
 * parse request was redirected, JSON.parse died on an admin page, the stage reported empty and
 * saving wrote an empty content field.
 *
 * The reason it survived review is what this gates: every safeguard read the built file, and the
 * file that shipped was the one nothing looked at. So the build refuses to produce a basename that
 * a module already ships.
 *
 * Two pairs of the same shape predated this and were resolved by #211. Both hand-written module
 * copies were dead: nebula-form.js is loaded on every page by Nebula_Form's scripts.phtml
 * as getViewFileUrl('js/dist/nebula-form.js') — the dist/ segment is why a search for
 * 'js/nebula-form.js' finds no loader — and the rule editor executes from inside nebula-core.js.
 * Established against the served bytes with content markers, not by refetch: a string present in
 * one copy and absent from the other, tested in what the <script> URL serves.
 *
 * The set stays as the mechanism for the next pair: list a name here to defer it, remove the name
 * when its pair is resolved. A listed name that no longer clashes fails the build below, so a
 * resolved pair cannot linger in the list.
 */
const knownDuplicateBundles = new Set([]);

function assertOneBundlePerName() {
    // The monorepo's src/, which holds this theme and every module package beside it.
    const srcRoot = join(__dirname, '../..');
    if (!existsSync(join(srcRoot, 'module-nebula'))) {
        throw new Error('[nebula] bundle-name gate: src/ module packages not found, so it checked nothing');
    }

    /** basename -> package directory, for every .js a module ships at view/adminhtml/web/js/ */
    const inModules = new Map();
    for (const pkg of readdirSync(srcRoot)) {
        const jsDir = join(srcRoot, pkg, 'view/adminhtml/web/js');
        if (!statSync(join(srcRoot, pkg)).isDirectory() || !existsSync(jsDir)) continue;
        for (const file of readdirSync(jsDir)) {
            if (file.endsWith('.js')) inModules.set(file, pkg);
        }
    }

    if (inModules.size === 0) {
        throw new Error('[nebula] bundle-name gate: no module bundles found, so the scan is wrong');
    }

    const themeOuts = new Set(bundles.map((b) => b.out));
    const stale = [...knownDuplicateBundles].filter((name) => !inModules.has(name) || !themeOuts.has(name));
    if (stale.length > 0) {
        throw new Error(
            '[nebula] knownDuplicateBundles lists names that no longer exist in both trees: '
            + stale.join(', ')
            + '\nThe pair is resolved — remove the name from the list.'
        );
    }

    const clashes = bundles
        .map((b) => b.out)
        .filter((out) => inModules.has(out) && !knownDuplicateBundles.has(out))
        .map((out) => `  ${out} — theme js/dist/ and ${inModules.get(out)}`);

    if (clashes.length > 0) {
        throw new Error(
            '[nebula] two bundles share a name, so one of them is dead and they will diverge:\n'
            + clashes.join('\n')
            + '\nBuild it in one place: a module-served component belongs in moduleBundles.'
        );
    }
}

async function run() {
    assertOneBundlePerName();

    // The wipe sits after the gate on purpose: dist holds committed bundles, and a build
    // that fails its gate must not have deleted them first (frontend-build.md, failed
    // builds delete dist).
    try { rmSync(outDir, { recursive: true, force: true }); } catch { /* ignore */ }
    mkdirSync(outDir, { recursive: true });

    if (watch) {
        const ctxs = await Promise.all([
            ...bundles.map((b) =>
                context({
                    ...sharedOptions,
                    entryPoints: [join(__dirname, b.entry)],
                    outfile: join(outDir, b.out),
                }),
            ),
            ...moduleBundles.map((b) =>
                context({
                    ...moduleJsOptions,
                    entryPoints: [join(__dirname, b.entry)],
                    outfile: b.outfile,
                }),
            ),
            ...cssBundles.map((b) =>
                context({
                    ...moduleCssOptions,
                    entryPoints: [join(__dirname, b.entry)],
                    outfile: b.outfile,
                }),
            ),
        ]);
        await Promise.all(ctxs.map((c) => c.watch()));
        // eslint-disable-next-line no-console
        console.log('[nebula] watching…');
    } else {
        await Promise.all([
            ...bundles.map((b) =>
                buildBundle({
                    ...sharedOptions,
                    entryPoints: [join(__dirname, b.entry)],
                    outfile: join(outDir, b.out),
                }),
            ),
            ...moduleBundles.map((b) =>
                buildBundle({
                    ...moduleJsOptions,
                    entryPoints: [join(__dirname, b.entry)],
                    outfile: b.outfile,
                }),
            ),
            ...cssBundles.map((b) =>
                buildBundle({
                    ...moduleCssOptions,
                    entryPoints: [join(__dirname, b.entry)],
                    outfile: b.outfile,
                }),
            ),
        ]);
        // eslint-disable-next-line no-console
        console.log('[nebula] ' + (check ? 'verified ' : 'built ') + bundles.length + ' theme bundles in js/dist/');
    }
}

run().catch((err) => {
    // eslint-disable-next-line no-console
    console.error(err);
    process.exit(1);
});
