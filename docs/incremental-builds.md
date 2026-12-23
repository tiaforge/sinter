# Incremental builds

A site with thousands of pages from a CMS changes a few of them at a time. With `incremental`, a build keeps every page it
compiled and the next build compiles only the pages an edit reaches. What it writes is what a full build writes, file by file.

```js
sinter({ incremental: true })
```

It is off by default. It applies to `vite build` only, not to dev or `vite build --watch`.

The build says how much it reused:

```
sinter: incremental: 2994 of 3000 pages unchanged, 2991 of them left out of Vite
```

## What an edit compiles

| You change | Compiled again |
| --- | --- |
| an entry of a collection, or a file of a `file:` glob | its page, and the pages that show it (a list, a tag) |
| add or remove an entry | its page, and the pages whose data changed with it |
| a component, a layout, a page's HTML | the pages that use it |
| an image | the pages that show it |
| a stylesheet, a script (helpers, the content module, the config), a package, an option, one of Vite's or sinter's environment variables | every page |

Every build also compiles the first entry of each [page per entry](static-pages.md#a-page-per-entry), and the pages whose
data other pages request ahead ([navigation](navigation.md)).

A page per entry depends on its own entry only while its template reads nothing else of the list. One that does (`posts.filter(…)`
for related posts) is compiled again whenever any entry changes. Prepare such a list in the content module instead, so that each
entry carries what its page shows:

```ts
export const posts = collection({ key: 'slug', load: async () => {
  const all = await fetchPosts();
  return all.map((p) => ({ ...p, related: all.filter((q) => q.tag === p.tag && q !== p).slice(0, 3).map(({ slug, title }) => ({ slug, title })) }));
} });
```

With [another compiler](configuration.md#another-compiler), an edit of one entry compiles every page of its list again, unless the
compiler fills `track` in the options it is given with what a page read of its lists.

The loaders of the content module run in every build, and so do the checks that read the whole site: broken links to entries
(`SN343`), two pages at one URL, the sitemap, `_redirects`, languages. Warnings of a page that is reused are printed again.

## Pages left out of Vite

An unchanged page without JavaScript is not given to Vite at all: its finished HTML is written as it is, with the current names of
the stylesheets and other files it links. This is most of the gain on a large static site. Every page goes through Vite, from what
sinter kept of it, when

- another plugin has a `transformIndexHtml` hook, or makes CSS from the pages' classes (`@tailwindcss/vite`, UnoCSS);
- the build writes a manifest (`build.manifest`), sets `experimental.renderBuiltUrl`, `html.cspNonce` or `build.cssCodeSplit: false`.

A plugin that reads HTML modules in another way (`transform`, the module graph) does not see the pages left out.

## Where it is kept

In `node_modules/.cache/sinter/pages`. Delete the folder for a full build. A build that fails keeps nothing new.

In CI, the folder has to come back after the packages are installed (`npm ci` deletes `node_modules`), and the project has to be at
the same path. With GitHub Actions:

```yaml
- run: npm ci
- uses: actions/cache@v4
  with:
    path: node_modules/.cache/sinter
    key: sinter-${{ github.run_id }}
    restore-keys: sinter-
- run: npx vite build
```

## Checking it

`SN_INCREMENTAL_AUDIT=1 npx vite build` compiles every page it would reuse and fails on the first one that differs. If that
happens, please [open an issue](https://github.com/tiaforge/sinter/issues).
