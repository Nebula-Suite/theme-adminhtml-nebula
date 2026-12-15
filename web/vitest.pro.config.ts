import { defineConfig } from 'vitest/config';
import * as path from 'path';

/**
 * Vitest for the Nebula Pro packages.
 *
 *   npm run test:pro          (from src/theme-adminhtml-nebula/web)
 *
 * WHY THIS FILE EXISTS
 *
 * Until 2026-08-12 no gate ran ANY JavaScript test over Pro code, because the Pro packages have no
 * toolchain of their own: no package.json, no node_modules, no CI. `module-nebula-cms` alone ships
 * a 2,000-line editor — the most-used surface in the product — and the only way to exercise it was
 * to open a browser and try something by hand. Two bugs shipped that way in one afternoon.
 *
 * WHY ONE CONFIG HERE RATHER THAN A TOOLCHAIN PER PACKAGE
 *
 * Exactly the reasoning in `phpstan-pro.neon.dist`, and the same shape: the tooling lives in this
 * package, so the config that drives it lives here too, and it discovers its siblings the way the
 * `pro` phpunit suite and scripts/check_composer_manifests.py already do. Eight packages would
 * otherwise each need the same setup and would drift apart within a release.
 *
 * When a Pro package grows its own CI, it should include this file rather than copy it.
 *
 * WHAT IT COVERS
 *
 * Pro admin JS is plain, untyped, build-free script — `window.Something = {...}` files loaded with
 * a bare <script src>. So this config sets no `environment` beyond the default and no setup file:
 * the code under test is pure logic lifted out of the Alpine components precisely so it can be
 * tested without a DOM. Anything needing a DOM belongs in the Playwright suite instead.
 *
 * A bare checkout with no siblings beside it simply runs zero tests, exactly as `pro` does.
 */
export default defineConfig({
    test: {
        globals: true,
        // The directory the Pro packages sit in, beside this one: four levels up from
        // src/theme-adminhtml-nebula/web is the monorepo root's own parent.
        root: path.resolve(__dirname, '../../../..'),
        include: [
            // Pro packages that are their own repository, checked out beside this one.
            '*/code/*/*/view/adminhtml/web/js/__tests__/**/*.test.js',
            // Since 2026-08-18 the nine Pro packages live in ONE repository, a level
            // deeper. Without this line the glob above matched nothing and
            // `passWithNoTests` turned that into a green run — the whole Nebula Content
            // editor, the most-used Pro surface, went ungated from the day it moved.
            '*/packages/*/code/*/*/view/adminhtml/web/js/__tests__/**/*.test.js',
            // Nebula-Suite/pro, which replaces nebula-pro, keeps each package flat under src/.
            'pro/src/*/view/adminhtml/web/js/__tests__/**/*.test.js',
        ],
        passWithNoTests: true,
    },
});
