# nebula/theme-adminhtml-backend
![Nebula Admin](https://img.shields.io/badge/Nebula-Admin-0E6B68) ![Free](https://img.shields.io/badge/Edition-Free-1C6B45) ![Included in Pro](https://img.shields.io/badge/Also%20in-Pro-B4560F)

> Read-only mirror of [admin/src/theme-adminhtml-nebula](https://github.com/Nebula-Suite/admin/tree/main/src/theme-adminhtml-nebula). Open issues and pull requests there.

The Nebula adminhtml theme: design tokens, the component stylesheet and the compiled TypeScript bundle. Developed in the Nebula-Suite/admin monorepo.

```sh
composer require nebula/theme-adminhtml-backend:^1.0
php bin/magento setup:upgrade
```

Compiled CSS and JavaScript are included. Composer installations need no Node
build. Production deployments publish them with Magento's usual static-content
deployment command.

Build release assets from the Nebula-Suite/admin monorepo in
`src/theme-adminhtml-nebula/web`: run `npm ci`, `npm run build`, and
`npm run check:assets`. Rebuild after changes to module templates or PHP class
strings as well as CSS/TypeScript sources.

For Tailwind customisations in a Composer installation, run `npm ci` in this
theme's `web` directory, then `npm run build:css:project -- --out
<absolute-child-theme-path>/web/css/dist/app.css`. The selected child theme must
inherit `Nebula/backend`; its stylesheet replaces the parent's through normal
theme fallback. The project scan includes admin templates, definitions, and PHP
renderers. Plain `build:css` is restricted to the monorepo to prevent silently
omitting utilities from sibling Composer modules.

Version 1.0.0 is the initial Nebula release. The licence is not decided yet (see [LICENSE.md](LICENSE.md)). Original author and third-party notices are retained.
