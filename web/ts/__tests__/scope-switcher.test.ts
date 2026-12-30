import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';

const TEMPLATE = resolve(__dirname, '../../../Magento_Backend/templates/store/switcher.phtml');

interface ScopeSwitcher {
    switchScope(param: string, value: string, baseUrl: string): void;
}

const BASE = 'https://shop.test/admin/dashboard/index/key/abc';

/** Runs the inline script of the template and returns the address after one choice. */
function choose(baseUrl: string, param: string, value: string): string {
    const script = /<<<'SCRIPT'\n([\s\S]*?)\nSCRIPT;/.exec(readFileSync(TEMPLATE, 'utf8'))?.[1];
    if (!script) throw new Error('No inline script in store/switcher.phtml');

    const fakeWindow = { location: { href: '' } };
    const create = new Function('window', `${script}\nreturn nebulaScopeSwitcher;`)(fakeWindow) as (
        params: string[],
    ) => ScopeSwitcher;
    create(['store', 'group', 'website']).switchScope(param, value, baseUrl);

    return fakeWindow.location.href;
}

describe('store/switcher.phtml', () => {
    const scopes = ['store', 'group', 'website'];

    it.each(scopes)('puts a %s in the path and keeps the other query parameters', (to) => {
        expect(choose(`${BASE}/?dashboard_period=90`, to, '1')).toBe(`${BASE}/${to}/1/?dashboard_period=90`);
    });

    it('adds the missing slash before the scope', () => {
        expect(choose(BASE, 'website', '1')).toBe(`${BASE}/website/1/`);
    });

    it.each(scopes.flatMap((from) => scopes.map((to) => [from, to])))(
        'a %s in the query followed by a %s leaves only the last choice',
        (from, to) => {
            expect(choose(`${BASE}/?dashboard_period=90&${from}=2`, to, '1')).toBe(
                `${BASE}/${to}/1/?dashboard_period=90`,
            );
        },
    );

    it.each(scopes)('a %s in the query followed by All Store Views leaves no choice', (from) => {
        expect(choose(`${BASE}/?dashboard_period=90&${from}=2`, 'store', '')).toBe(`${BASE}/?dashboard_period=90`);
    });

    it('cleans a URL that already carries several choices', () => {
        expect(choose(`${BASE}/?store=2&group=3&website=1`, 'website', '4')).toBe(`${BASE}/website/4/`);
    });
});
