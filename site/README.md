# AVA website

The site uses Next.js App Router with static export (`site/out/`).

```bash
pnpm install
pnpm dev
pnpm build
```

The production build is a static export. Serve `out/` with a static web server; it does not use `next start`.

Use Node.js 22.13 or newer. From a fresh checkout, build the root `@antv/ava` package before building the site.

## Local uploads and tests

The AI playground accepts CSV, JSON and XLSX uploads for local preview without a model API key. XLSX worksheets are kept as separate named tables with individual previews; analysis and suggested questions require model configuration and an explicit request. Uploading a file or editing semantics never automatically requests suggestions.

The XLSX importer expects a single header row with nonempty, unique column names. Empty/header-only worksheets and worksheet names that collide after trimming/case normalization are rejected explicitly; the previous dataset is retained when an upload fails. It does not infer merged or multilevel headers.

After building the root package, run `npm test` and `npx tsc --noEmit` in `site/`, then `npm run build`. The site tests use synthetic/local fixtures and session spies; they do not call an external model. Browser layout and live-model behavior require separate verification.

## Documentation

Every topic is an independent MDX file in `content/docs/en/`:

```text
content/docs/en/
├── introduction.mdx
├── quickstart.mdx
├── configuration.mdx
├── browser.mdx
├── data/              # Sources and parameters; schema and profiling
├── analysis/          # Analysis workflow and advanced strategies
├── visualization/     # One visualization guide: recommend and render
├── engines/           # Engine selection, runtime behavior, source extensions
└── reference/         # API, events, CLI, architecture
```

To add a chapter:

1. Add an MDX file in the appropriate folder. Use `##` / `###` headings; the page title comes from the navigation metadata.
2. Add its title, description, group, and slug to `lib/docs.ts`. Order controls the sidebar and previous/next links.
3. Add an explicit MDX import to `content/docs/index.ts`.
4. Add the route to `public/sitemap.xml` and `public/llms.txt`.
5. Run `pnpm build` and verify the generated chapter, links, and navigation.

`/documentation/` serves the introduction. Every other URL follows the MDX file path, for example `data/sources.mdx` becomes `/documentation/data/sources/`. All routes are statically generated for GitHub Pages.

`mdx-components.tsx` supplies shared headings, tables, callouts, and code blocks. Fenced code is highlighted at build time; only the copy control is a client component. The page outline is derived from rendered headings, so it stays synchronized with MDX content. Presentation lives in `app/documentation/docs.css` and `components/docs/`.

Use `<Callout>...</Callout>` for contextual notes. Link to other chapters with their full `/documentation/.../` path. Keep examples aligned with `src/`, and keep secrets out of snippets.

The reading order is introduction → quickstart → data → analysis → visualization → advanced usage → execution engines → API Reference. Keep each workflow self-contained: source parameter tables live with the source guide; analysis includes suggestions and direct queries, with advanced strategies in their own chapter; visualization includes recommendation and rendering. The API reference lists constructor fields directly. Use in-page anchors for related sections rather than splitting each option into its own chapter.

## Languages

English keeps `/`, `/ai/`, and `/documentation/`. Chinese uses the corresponding `/zh/` paths. Both are exported as real HTML without middleware. Only `/` checks the browser's primary language before hydration: Chinese (`zh` or `zh-*`) opens `/zh/`, while other languages use English. An explicit choice from the language switch takes precedence and is saved in localStorage. If storage is blocked, skip automatic redirection so both languages remain reachable. Direct links to `/zh/`, documentation, or the AI playground keep their specified language; query strings and anchors survive homepage redirection.

- Shared presentation lives in `components/Home.tsx`, `ai/ui/AIPage.tsx`, and `components/docs/`; route files only choose the language.
- `messages/en.json` and `messages/zh.json` hold UI copy. Use `useTranslations` in client components and `getTranslator` for server-rendered text. Keep matching keys; write Chinese copy for Chinese readers.
- `content/docs/en/` and `content/docs/zh/` use matching slugs, heading levels, examples, tables, callouts, and custom layouts. Write Chinese explanations for Chinese readers rather than matching English sentences; preserve the information, API names, units, and behavior. Preserve stable heading IDs even when wording differs.
- Use `LocaleLink` for internal navigation. Assets and external URLs keep their original paths. Language switching opens the matching page, reloads the document, and starts a new AI conversation.
- When adding a chapter, normally update both locales, explicit MDX imports, `public/sitemap.xml`, and `public/llms.txt`. Run `pnpm build` and verify both languages.
