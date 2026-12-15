#!/usr/bin/env node
// @ts-check
/**
 * Builds the Nebula admin stylesheet, optionally scanning the whole Magento
 * install for Tailwind classes.
 *
 *     node build-css.mjs                      # packaged build (default)
 *     node build-css.mjs --project            # + app/code, vendor, app/design
 *     node build-css.mjs --project --out ../../../../../../app/design/adminhtml/Acme/Admin/web/css/dist/app.css
 *
 * WHY TWO MODES, AND WHY THE PROJECT ONE IS NOT THE DEFAULT
 *
 * Tailwind only emits a utility it has SEEN in a scanned file. The packaged
 * `css/source/app.css` scans the theme and this package's own modules, so the
 * utilities in a third-party module's markup compile to nothing and the element
 * renders unstyled, with no error anywhere. That is the whole of the
 * extensibility problem: not that vendors cannot write CSS, but that the
 * classes they write are never generated.
 *
 * DO NOT WRITE LITERAL UTILITY NAMES IN THIS FILE. Tailwind 4 auto-detects
 * sources from the working directory on top of the explicit @source globs, and
 * that sweep is not limited to template extensions — it reads this script too.
 * An example class in a comment here is indistinguishable from one in a
 * template, so it lands in the shipped stylesheet. Two of them did, while this
 * file was being written; the drift gate is what caught it.
 *
 * The fix cannot simply be more @source lines in app.css, because
 * `css/dist/app.css` is a COMMITTED artefact and a drift gate compares it byte
 * for byte against a rebuild. Scanning `vendor/` would make that output depend
 * on which extensions happen to be installed on the machine that built it — the
 * committed CSS would differ per developer and the gate would fail for everyone
 * else. So the packaged build stays exactly as it was, and the project-wide
 * scan is a separate, opt-in output.
 *
 * WHERE THE PROJECT BUILD SHOULD GO
 *
 * Not over `css/dist/app.css`: that file lives inside the installed package, so
 * `composer update` reverts it. Build it into a CHILD THEME instead — one that
 * declares `<parent>Nebula/backend</parent>` and is selected under Stores >
 * Configuration > Nebula > Admin Theme. `root.phtml` resolves the stylesheet
 * with `getViewFileUrl('css/dist/app.css')`, so Magento's ordinary theme
 * fallback picks the child's copy up with no code change at all.
 *
 * COST, MEASURED (2026-09-12, 66k files in vendor/)
 *
 *   packaged                          0.35s
 *   + app/code + vendor/**\/adminhtml 0.87s
 *   + all of vendor/** (not done)     1.4s, and +2.5KB of junk from frontend
 *                                     and core templates that hold no Tailwind
 *
 * Template scans stay in `view/adminhtml`. PHP renderers also live in Block,
 * Model and ViewModel, so project builds include those directories separately.
 */
import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, isAbsolute, join, relative, resolve } from 'node:path';

const args = process.argv.slice(2);

/** @param {string} flag */
function valueOf(flag) {
    const at = args.indexOf(flag);

    return at !== -1 && args[at + 1] ? args[at + 1] : null;
}

const project = args.includes('--project');
const check = args.includes('--check');
const entry = resolve(valueOf('--entry') ?? 'css/source/app.css');
const outArg = valueOf('--out');
const packagedOut = resolve('css/dist/app.css');
const out = check ? resolve('css/.build/check.css') : resolve(outArg ?? 'css/dist/app.css');

if (check && (project || outArg || valueOf('--entry'))) {
    console.error('[css] --check compares the default packaged build; it cannot be combined with --project, --entry or --out.');
    process.exit(1);
}

// --project without --out would write a machine-specific stylesheet over the
// packaged, committed one: every utility that happens to be installed on THIS
// box baked into the artefact everybody else pulls. It is an easy mistake —
// `npm run watch:css -- --project` made it during development — and a quiet
// one, because the file looks fine. So --project must say where it is going.
if (project && !outArg) {
    console.error(
        '[css] --project needs an explicit --out: it must not overwrite the packaged css/dist/app.css.'
        + '\n[css] Point it at a child theme, e.g.'
        + '\n[css]   node build-css.mjs --project --out <magento>/app/design/adminhtml/Acme/Admin/web/css/dist/app.css'
    );
    process.exit(1);
}

if (!existsSync(entry)) {
    console.error(`[css] entry not found: ${entry}`);
    process.exit(1);
}

// The release stylesheet is built in the monorepo. In a Composer installation
// these modules live in sibling packages, so use the project scan instead of
// silently replacing the complete shipped stylesheet with a partial one.
if (!project && entry === resolve('css/source/app.css')
    && !existsSync(resolve(dirname(entry), '../../../../module-nebula/composer.json'))) {
    console.error('[css] Packaged builds require the Nebula-Suite/admin monorepo with its src/ packages.');
    console.error('[css] Installed themes already contain compiled assets. For customisations use --project --out <child-theme>/web/css/dist/app.css.');
    process.exit(1);
}

/**
 * The Magento root: the nearest ancestor holding both `bin/magento` and `app/`.
 *
 * Walking beats a hardcoded `../../../../../../../`, and not for tidiness — the
 * depth genuinely differs between the two layouts this package lives in. From
 * `css/source/` the root is 8 levels up when the repo is symlinked into an
 * install for development, and 10 when the same files sit in
 * `vendor/nebula/admin-theme/`. A literal count is silently wrong in
 * one of them, which is exactly the trap in the Hyvä tailwind.config everyone
 * copies.
 */
function findMagentoRoot(/** @type {string} */ from) {
    let dir = from;

    for (let up = 0; up < 12; up++) {
        if (existsSync(join(dir, 'bin', 'magento')) && existsSync(join(dir, 'app'))) {
            return dir;
        }

        const parent = dirname(dir);
        if (parent === dir) {
            break;
        }

        dir = parent;
    }

    return null;
}

/**
 * Admin templates plus PHP rendering sources outside view/adminhtml.
 *
 * `.php` is deliberate and is the one people leave out: a view model or config
 * reader that picks a class name keeps that literal in PHP, the globs above it
 * never see it, and the utility silently fails to compile with no build error.
 * `.xml` catches layout files that carry classes; JSON covers definitions.
 */
const PROJECT_SOURCES = [
    'app/code/*/*/view/adminhtml/**/*.{phtml,php,js,json,xml}',
    'vendor/*/*/view/adminhtml/**/*.{phtml,php,js,json,xml}',
    'app/code/*/*/{Block,Model,ViewModel}/**/*.php',
    'vendor/*/*/{Block,Model,ViewModel}/**/*.php',
    'app/design/adminhtml/*/*/**/*.{phtml,php,js,json,xml}',
];

let buildEntry = entry;

if (project) {
    const root = findMagentoRoot(dirname(entry));

    if (!root) {
        console.error(
            '[css] --project needs a Magento install: no directory above this one has both bin/magento and app/.'
            + '\n[css] Build without --project, or run this from inside an install.'
        );
        process.exit(1);
    }

    // Generated next to (not inside) css/source, so the watcher does not see it
    // and Tailwind still resolves app.css's own relative @source globs — those
    // are anchored to the file that declares them, not to this entry.
    const generatedDir = resolve('css/.build');
    mkdirSync(generatedDir, { recursive: true });
    buildEntry = join(generatedDir, 'project.css');

    const lines = [
        '/* GENERATED by build-css.mjs --project. Not committed; edit build-css.mjs instead. */',
        `@import ${JSON.stringify(relative(generatedDir, entry).split('\\').join('/'))};`,
        ...PROJECT_SOURCES.map((glob) => `@source ${JSON.stringify(join(root, glob))};`),
        '',
    ];

    writeFileSync(buildEntry, lines.join('\n'));
    console.log(`[css] project scan rooted at ${root}`);
}

mkdirSync(dirname(out), { recursive: true });

const bin = resolve('node_modules/.bin/tailwindcss');
const useLocal = existsSync(bin);
const cmd = useLocal ? bin : 'npx';
const cmdArgs = [
    ...(useLocal ? [] : ['tailwindcss']),
    '-i', buildEntry,
    '-o', out,
    '--minify',
];

const started = Date.now();
const result = spawnSync(cmd, cmdArgs, { stdio: ['ignore', 'inherit', 'inherit'] });

if (result.status !== 0) {
    process.exit(result.status ?? 1);
}

if (check) {
    if (!existsSync(packagedOut) || !readFileSync(out).equals(readFileSync(packagedOut))) {
        console.error('[css] Committed CSS differs from a fresh build. Run npm run build:css and commit css/dist/app.css.');
        process.exit(1);
    }
    console.log('[css] Committed CSS matches a fresh build.');
    process.exit(0);
}

const shown = isAbsolute(out) ? relative(process.cwd(), out) : out;
console.log(`[css] built ${shown} in ${Date.now() - started}ms`);
