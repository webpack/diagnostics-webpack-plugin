<div align="center">
  <a href="https://github.com/eslint/eslint"><img width="160" height="160" src="https://cdn.worldvectorlogo.com/logos/eslint.svg"></a>
  <a href="https://github.com/stylelint/stylelint"><img width="160" height="160" src="https://cdn.worldvectorlogo.com/logos/stylelint.svg"></a>
  <a href="https://github.com/webpack/webpack"><img width="160" height="160" src="https://webpack.js.org/assets/icon-square-big.svg"></a>
</div>

[![npm][npm]][npm-url]
[![node][node]][node-url]
[![tests][tests]][tests-url]
[![coverage][cover]][cover-url]
[![discussion][discussion]][discussion-url]
[![size][size]][size-url]

# diagnostics-webpack-plugin

> This plugin only supports webpack `>= 5.106.0` and Node.js `>= 22.12.0`.

This plugin runs linters, type checkers and other diagnostic tools over your sources during the webpack build and reports what they find as webpack errors and warnings.

It replaces `eslint-webpack-plugin`, `stylelint-webpack-plugin` and `fork-ts-checker-webpack-plugin`: one plugin, one place to configure how problems are reported, and one pass over your project. Today it runs [`ESLint`](https://eslint.org/), [`Stylelint`](https://stylelint.io/), [`oxlint`](https://oxc.rs/docs/guide/usage/linter.html), [`Biome`](https://biomejs.dev/) and [`TypeScript`](https://www.typescriptlang.org/); more linters and diagnostic tools are meant to be added the same way.

## Getting Started

To begin, you'll need to install `diagnostics-webpack-plugin`:

```console
npm install diagnostics-webpack-plugin --save-dev
```

or

```console
yarn add -D diagnostics-webpack-plugin
```

or

```console
pnpm add -D diagnostics-webpack-plugin
```

> [!NOTE]
>
> Install the tools you want to run as well — the plugin only requires the ones you enable. It supports `eslint >= 9`, `stylelint >= 17`, `oxlint >= 1`, `@biomejs/biome >= 2` and `typescript >= 5`:

```console
npm install eslint stylelint oxlint @biomejs/biome typescript --save-dev
```

Then add the plugin to your webpack configuration and enable a check for each language you want inspected:

```js
import DiagnosticsPlugin from "diagnostics-webpack-plugin";

export default {
  // ...
  plugins: [
    new DiagnosticsPlugin({
      checks: [
        { use: "eslint", extensions: ["js", "mjs"] },
        { use: "stylelint", extensions: ["css", "scss"] },
      ],
    }),
  ],
  // ...
};
```

The package ships an ECMAScript build next to a CommonJS one, so a CommonJS configuration works just as well:

```js
const DiagnosticsPlugin = require("diagnostics-webpack-plugin");
```

## Options

The plugin options have three layers:

| Layer                     | Where it goes                    | What it covers                                                                         |
| :------------------------ | :------------------------------- | :------------------------------------------------------------------------------------- |
| [Plugin](#plugin-options) | Top level only                   | How the plugin schedules its work, for every check at once.                            |
| [Shared](#shared-options) | Top level or in a `checks` entry | Which files are linted and how problems are reported. An entry overrides what it sets. |
| Check                     | In a `checks` entry              | Options only that tool understands, plus everything its own Node.js API accepts.       |

The options are checked against their schema from webpack's own [`validate`](https://webpack.js.org/configuration/other-options/#validate) hook, so a mistake is reported when webpack validates the rest of your configuration, and `validate: false` turns the check off along with webpack's.

Every check to run is an entry in `checks`, named by its `use`. The list may name the same tool more than once, so one instance can inspect two file sets under different configurations.

### Every option

| Option                                                                                                              | Layer  | What it decides                                                              |
| :------------------------------------------------------------------------------------------------------------------ | :----- | :--------------------------------------------------------------------------- |
| [`checks`](#checks)                                                                                                 | Plugin | Which checks run, and the options only each of them understands.             |
| [`context`](#context)                                                                                               | Plugin | The folder every relative `files` and `exclude` pattern is resolved against. |
| [`lintOnStart`](#lintonstart)                                                                                       | Plugin | Whether the first compilation checks everything it covers.                   |
| [`cache`](#cache)                                                                                                   | Shared | Whether the tool keeps a cache of its own between runs.                      |
| [`cacheLocation`](#cachelocation)                                                                                   | Shared | Where that cache is written.                                                 |
| [`exclude`](#exclude)                                                                                               | Shared | What is left out.                                                            |
| [`extensions`](#extensions)                                                                                         | Shared | Which extensions a named folder is walked for.                               |
| [`files`](#files)                                                                                                   | Shared | What to check: naming it checks every file it matches, built or not.         |
| [`fix`](#fix)                                                                                                       | Shared | Whether the tool writes back what it can fix.                                |
| [`formatter`](#formatter)                                                                                           | Shared | How results are turned into the message that is reported.                    |
| [`outputReport`](#outputreport)                                                                                     | Shared | A file the same results are written to.                                      |
| [`readsAcrossFiles`](#readsacrossfiles)                                                                             | Shared | Whether a file's results can turn on another, so a rebuild lints importers.  |
| [`reportAs`](#reportas)                                                                                             | Shared | What the build carries: an error, a warning, a log line, or nothing.         |
| [`resourceQueryExclude`](#resourcequeryexclude)                                                                     | Shared | Which module queries are left out.                                           |
| [`threads`](#threads)                                                                                               | Shared | How wide the work is spread.                                                 |
| [`configType`, `eslintPath`](#eslint)                                                                               | Check  | ESLint's own.                                                                |
| [`stylelintPath`](#stylelint)                                                                                       | Check  | Stylelint's own.                                                             |
| [`oxlintPath`, `configFile`, `args`](#oxlint)                                                                       | Check  | oxlint's own.                                                                |
| [`biomePath`, `command`, `configFile`, `args`](#biome)                                                              | Check  | Biome's own.                                                                 |
| [`typescriptPath`, `configFile`, `compilerOptions`, `build`, `diagnosticOptions`, `ignoreDiagnostics`](#typescript) | Check  | TypeScript's own.                                                            |

Anything else written in a `checks` entry is handed to the tool itself, so its
own Node.js API options go next to these.

```js
new DiagnosticsPlugin({
  // Plugin options
  context: "src",
  // Shared options, every check uses them unless it says otherwise
  reportAs: "warning", // report every check's results as warnings
  exclude: ["node_modules", "vendor"],
  // The checks to run, each with the options only it understands
  checks: [
    { use: "eslint", extensions: ["js", "ts"], fix: true },
    { use: "stylelint", extensions: ["css", "scss"], threads: true },
  ],
});
```

### Plugin options

#### `checks`

- Type:

```ts
type checks = (string | ({ use: string | CheckAdapter } & Options))[];
```

- Default: none — this is the one option the plugin requires

The checks to run. An entry is the name of a built-in check, or an object naming
it under `use` next to the options it takes, so these two are the same thing:

```js
new DiagnosticsPlugin({ checks: ["eslint", { use: "eslint" }] });
```

Naming the same tool twice runs it twice, which is how one build checks two file
sets under two configurations:

```js
new DiagnosticsPlugin({
  checks: [
    { use: "eslint", files: "src", fix: true },
    { use: "eslint", files: "scripts", reportAs: "warning" },
  ],
});
```

`use` also takes an adapter of your own rather than a built-in name — see
[Adding a check](#adding-a-check).

#### `context`

- Type:

```ts
type context = string;
```

- Default: `compiler.context`

Base directory for linting. Every relative `files` and `exclude` pattern is resolved against it.

#### `lintOnStart`

- Type:

```ts
type lintOnStart = boolean;
```

- Default: `true`

Whether the first compilation lints every file it covers. Leave it alone and a
build lints everything while a watch run lints everything once and then only
what webpack rebuilds.

Set it to `false` to start a watch run quiet: nothing is linted until you touch
a file, and only the modules webpack rebuilds are reported. A build is nothing
but a first compilation, so it lints either way — the option cannot silence one.

#### Running the checks in one mode only

There is no option for this and none is needed: `plugins` ignores a falsy entry,
so `&&` decides whether the plugin is there at all. A configuration function is
handed the `--env` values, and `webpack-cli` states the mode in them:

| Value                             | Set by                                |
| --------------------------------- | ------------------------------------- |
| `WEBPACK_SERVE`                   | `webpack serve`                       |
| `WEBPACK_WATCH`                   | `webpack watch` and `webpack --watch` |
| `WEBPACK_BUILD`, `WEBPACK_BUNDLE` | `webpack`, a build that runs once     |

```js
import DiagnosticsPlugin from "diagnostics-webpack-plugin";
import { defineConfig } from "webpack";

export default defineConfig((env) => ({
  plugins: [
    // Both values are read because each command sets only its own: `serve` sets
    // `WEBPACK_SERVE` and `--watch` sets `WEBPACK_WATCH`, so asking for one of
    // them misses the other way of watching. Read `WEBPACK_BUILD` instead to
    // check a build that runs once and leave a watch run alone.
    (env.WEBPACK_SERVE || env.WEBPACK_WATCH) &&
      new DiagnosticsPlugin({ checks: ["eslint", "stylelint"] }),
  ],
}));
```

This is worth doing when something else already lints the same files — a CI job
running `eslint .`, or an editor — and the release build need not pay for it
twice.

#### Two configurations at once

A client and a server configuration lint the same sources twice. Where two
compilers run a check configured the same way over the same files — the whole
of it for a check reading from the file system, whatever they both built for
one reading the module graph — the second joins the run the first is making
rather than starting its own, and both compilations report what it finds and
watch what it read.

Over three hundred files with the `typescript` check, two compilers build one
program rather than two: 1.52 s rather than 1.79 s, and 248 MB rather than
298 MB. What a compiler checks alone it still checks alone, and a check
configured differently in the second configuration runs on its own.

### Shared options

These can be set at the top level, where they apply to every check, or inside one check, where they apply to that check alone.

#### `cache`

- Type:

```ts
type cache = boolean;
```

- Default: `true`

The cache is enabled by default to decrease execution time.

An ESLint check doing [typed linting](#eslint) keeps its results in a cache of its own instead of ESLint's: a cache keyed on one file's own contents cannot answer for a rule that read another, so a file whose import changed would be reported from before the change. Each result is kept against the file and everything it imports, however indirectly, together with the TypeScript config, global declarations and the ESLint config it was linted under, and a later build — a watch rebuild or a fresh `webpack` run — reuses it while all of that is the same. It is written next to [`cacheLocation`](#cachelocation), as `<cacheLocation>.typed-results.json`. With `cache: false`, every build lints every file.

#### `cacheLocation`

- Type:

```ts
type cacheLocation = string;
```

- Default: `node_modules/.cache/diagnostics-webpack-plugin/.<tool>cache`, and
  the directory `node_modules/.cache/diagnostics-webpack-plugin/typescript` for
  the TypeScript check

Specify the path to the cache location. Can be a file or a directory.

#### `files`

- Type:

```ts
type files = string | string[];
```

- Default: `options.context`

Specify directories, files, or globs. Must be relative to `options.context`.
Directories are traversed recursively looking for files matching `options.extensions`.
File and glob patterns ignore `options.extensions`.

Naming them says what to check, so every file they match is checked whether or
not webpack built it — a module nothing imports yet, or one reached through a
loader webpack resolves differently, is checked all the same. Leave it unset and
a check reads whatever it reads by itself: ESLint the modules webpack built,
Stylelint a walk of the context.

In a watch run the folder a check takes its files from is watched, so a file
you add there is checked without anything else having to change — and for the
`typescript` check, so is every folder the `tsconfig.json` `include` covers. A
folder is only watched when the whole of it can be: webpack rebuilds on a
change anywhere under one, so a folder holding what the build writes
(`output.path`) or what the check itself leaves out
([`exclude`](#exclude), `node_modules` by default) is left alone rather than
turning every write into a rebuild. Pointing `files` at your sources rather
than leaving it at the project root is what makes it watchable.

#### `extensions`

- Type:

```ts
type extensions = string | string[];
```

- Default: `'js'` for ESLint, `['css', 'scss', 'sass']` for Stylelint

Specify file extensions that should be checked.

#### `exclude`

- Type:

```ts
type exclude = string | string[];
```

- Default: `'node_modules'`, plus `output.path` for Stylelint

Specify the files/directories to exclude. Must be relative to `options.context`.

#### `threads`

- Type:

```ts
type threads = boolean | number | "auto";
```

- Default: `"auto"`

How many threads a check spreads its work over. `"auto"` takes one fewer than the
machine has, leaving webpack the thread it builds on; a number asks for that
many; `false`, `0` or `1` keeps the work on webpack's own thread.

A check that threads its own work is asked to, and one that cannot is run in a
pool of workers — so the option means the same thing whatever is being checked,
and a check added later gets it for nothing. ESLint threads its own work from
9.34.0 under flat config; Stylelint threads none of its own, so it is pooled
once a batch is big enough to pay for the workers — see [Stylelint](#stylelint).
TypeScript reads a program whole rather than a file at a time, so it is run on
one worker: what a thread buys it is webpack's own thread back. The compilers of
a `MultiCompiler` whose TypeScript checks are configured alike share that worker
and the program it holds, rather than each building and keeping one of their
own. Over 600 files, two compilers built one after the other (`parallelism: 1`)
went through a watch with one rebuild in 5.6–5.8 s and 9.8–10.4 s of CPU at
467–483 MB, against 9.7–10.3 s, 18.7–20.0 s and 803–853 MB with a worker each.

Prefer `"auto"` over a count. A check sizes `"auto"` against the machine, where a
fixed number can end up competing with webpack for the same cores: over three
hundred modules on four of them, `"auto"` took about a fifth off the build while
asking for three was no better than asking for none. A count above what the
machine has is held to it, since asking for sixteen threads on four cores took
twice as long as asking for none — the ceiling cannot save a number written
against the tool itself, such as ESLint's `concurrency`, which is passed through
as written.

Anything written against the tool itself wins — ESLint's own `concurrency`, say —
and a check configured with a function, such as a formatter written in the
configuration, is run on webpack's thread, because a function cannot be handed
to a worker.

#### `readsAcrossFiles`

- Type:

```ts
type readsAcrossFiles = boolean;
```

- Default: read from the tool's configuration

Whether what a check reports of one file can turn on another — a type the file
imports, an import cycle through it. A rebuild otherwise lints only what webpack
rebuilt and reports every other file from its last run, which is wrong for such a
check: an edit to one file can change what is true of the files importing it. So
a rebuild of a check that reads across files lints the files that changed and
every file importing one of them, however indirectly, and keeps the rest.

Which file imports which is read with the project's own TypeScript, through the
`tsconfig.json` nearest each file, so an `import type` counts though a bundler
drops it before webpack sees it — and this holds for every check, whatever tool
it runs. A change that could reach files some other way — a declaration file
nothing imports, a `declare global`, a config file, an import that resolves to
nothing (a stylesheet, an image or another asset webpack bundles aside) — lints
every file again, as does a project without TypeScript, or with TypeScript 7,
whose native compiler has no JavaScript API to read imports through. There,
an ESLint check with `cache: true` written down keeps ESLint's own cache, which
answers for a file whose import changed from before the change.

A file changed while webpack watches reaches its importers only when what it
shows them changes: the declarations it emits and what it imports. Edit the
body of a function or a comment and only that file is linted again — told
apart by `ts.transpileDeclaration` (TypeScript 5.5 and later), which needs no
type checker and so answers only for a TypeScript file whose exports say their
own types. What each file held as the watch started is kept once the first
build is over, so the first edit of a file is told apart too; a file written
after webpack started reading the file system for that build is not kept, and
its first edit reaches every file importing it. Over three hundred modules in a
chain, editing one halfway along took a typed-linting rebuild from 1.1–1.4 s to
0.16–0.2 s, and the first edit of it from 2.0–2.2 s to 0.27–0.35 s.

Left out, each check reads it from its tool's configuration:

| Check      | Reads across files when                                                             |
| :--------- | :---------------------------------------------------------------------------------- |
| ESLint     | `parserOptions.project` or `projectService` is set — [typed linting](#eslint)       |
| oxlint     | `--type-aware`, `--type-check` or `--import-plugin`, or the config turns them on    |
| Biome      | always: which rules read the project is Biome's to say from one release to the next |
| Stylelint  | never                                                                               |
| TypeScript | does not apply: the program is checked whole                                        |

Written down, it answers for the check whatever its configuration says — `false`
for a Biome project using none of the rules that read other files, `true` for a
check of your own that does not say:

```js
new DiagnosticsPlugin({
  checks: [{ use: "biome", readsAcrossFiles: false }],
});
```

#### `resourceQueryExclude`

- Type:

```ts
type resourceQueryExclude = RegExp | RegExp[] | string | string[];
```

- Default: `[]`

Specify the resource query to exclude. A string is read as the source of a regular expression, so `"raw"` and `/raw/` mean the same thing. Only affects checks that read the module graph, such as ESLint.

#### `fix`

- Type:

```ts
type fix = boolean;
```

- Default: `false`

Will enable the autofix feature of the tool.

**Be careful: this option will modify source files.**

#### `formatter`

- Type:

```ts
type formatter = string | ((results: LintResult[]) => string);
```

- Default: the tool's own default formatter

Accepts the name of a formatter the tool ships, or a function that receives its results and returns the output as a string.

See the [ESLint formatters](https://eslint.org/docs/user-guide/formatters/) and the [Stylelint `formatter` option](https://stylelint.io/user-guide/usage/options#formatter).

### Errors and warnings

Every check reports its errors as webpack errors and its warnings as webpack warnings, which is what fails the build. `reportAs` overrides that.

#### `reportAs`

- Type:

```ts
type reportAs = Severity | { errors?: Severity; warnings?: Severity };
type Severity = "error" | "warning" | "log" | false;
```

- Default: unset — each result stays at the severity the check gave it

What a check reports its results as. One value covers its errors and its warnings alike; an object sets them apart, and a severity the object leaves out keeps its own:

| Value                   | Effect                                                     |
| :---------------------- | :--------------------------------------------------------- |
| unset                   | Errors fail the build, warnings do not.                    |
| `"error"`               | Everything fails the build, warnings included.             |
| `"warning"`             | Nothing fails the build; errors are reported as warnings.  |
| `"log"`                 | The terminal alone, through webpack's log.                 |
| `false`                 | Nothing is reported. An `outputReport` is still written.   |
| `{ warnings: false }`   | The errors alone, still failing the build.                 |
| `{ warnings: "error" }` | Warnings fail the build too, and errors keep failing it.   |
| `{ errors: "warning" }` | Errors stop failing the build, and warnings stay warnings. |

```js
new DiagnosticsPlugin({
  reportAs: { warnings: false }, // the errors alone
  checks: [{ use: "eslint" }],
});
```

`"log"` is for a check nobody should be stopped by yet. Its results reach
webpack's log — the terminal, and `stats.logging` — rather than
`compilation.errors` or `compilation.warnings`, so the build carries neither,
`stats.hasWarnings()` stays false and a dev server overlays nothing. An
`outputReport` is written either way.

```js
new DiagnosticsPlugin({
  // the whole project is linted, and only the new check is advisory
  checks: [{ use: "eslint" }, { use: "typescript", reportAs: "log" }],
});
```

A check nothing can be reported from is one a **watch** rebuild does not wait
for: every `reportAs` that leaves both errors and warnings off the compilation
— `"log"`, `false`, or an object spelling both out — with no
[`outputReport`](#outputreport) to write. The first build still waits, since it
is what tells the watcher which files the check reads. From the rebuild on, the
check is run once the build is over rather than beside it, and what it finds is
printed through webpack's infrastructure log rather than through
`stats.logging`.

The work is moved out of the rebuild rather than off the machine: an edit
arriving while such a check is still running waits for the rest of it, since a
check holds the thread the build runs on. A report a newer rebuild has already
overtaken is dropped, and a check never has two of its runs going at once — the
next starts when the last has reported.

#### `ignoreDiagnostics`

- Type:

```ts
type ignoreDiagnostics =
  IgnoreOne | IgnoreOne[] | ((message: Message) => boolean);

type IgnoreOne = number | string | IgnoreMatch;

interface IgnoreMatch {
  file?: string | undefined;
  code?: string | undefined;
  severity?: "error" | "warning" | undefined;
}

interface Message {
  file?: string | undefined;
  code?: string | undefined;
  severity: "error" | "warning";
  text: string;
}
```

- Default: unset

What not to report. A linter's rule can be turned off in its own configuration
and a TypeScript diagnostic cannot, so this is where one thing a check found is
left out whichever check found it — for adopting a check on a project that is
not clean yet, without turning the check off altogether.

| Written as                 | Leaves out                                             |
| :------------------------- | :----------------------------------------------------- |
| `2307`                     | The TypeScript code, as `tsc` prints it after `TS`.    |
| `"no-unused-vars"`         | The rule or code a check names.                        |
| `{ file, code, severity }` | What all three match; one left out matches everything. |
| `[…]`                      | Anything the list matches.                             |
| `(message) => boolean`     | Whatever the function answers `true` for.              |

```js
new DiagnosticsPlugin({
  checks: [
    // TS2307 is `Cannot find module`, TS7016 an untyped dependency
    { use: "typescript", ignoreDiagnostics: [2307, 7016] },
    // a rule that has not been dealt with in one folder yet
    {
      use: "eslint",
      ignoreDiagnostics: { code: "no-unused-vars", file: "src/legacy/**" },
    },
  ],
});
```

A `file` is a glob matched against the path relative to
[`context`](#context), as [`exclude`](#exclude) is. Something a check reported
of no file in particular — a configuration it could not read — is not a file's
to leave out, so a match naming one keeps it.

What is left out is left out of everything the check reports, an
[`outputReport`](#outputreport) included, and of the counts a formatter prints.
A check shipped outside this package answers for its own results, so it reads
this option once it says how (see [Adding a check](#adding-a-check)).

#### `outputReport`

- Type:

```ts
type outputReport =
  | boolean
  | {
      filePath?: string | undefined;
      formatter?: (string | ((results: LintResult[]) => string)) | undefined;
    };
```

- Default: `false`

Write the results to a file, for example a checkstyle xml file for use for reporting on Jenkins CI.

- `filePath`: path to the output report file, relative to `output.path` unless absolute.
- `formatter`: a different `formatter` for the output file; the default/configured formatter is used when none is passed in.

Set at the top level, every check appends its report to the same file. Set it inside a `checks` entry to give that check a file of its own.

```js
new DiagnosticsPlugin({
  checks: [
    {
      use: "eslint",
      outputReport: { filePath: "eslint.json", formatter: "json" },
    },
    {
      use: "stylelint",
      outputReport: { filePath: "stylelint.json", formatter: "json" },
    },
  ],
});
```

## ESLint

Run with `{ use: "eslint" }`. It lints the files webpack builds, so only the modules that end up in the bundle are checked.

Alongside the shared options you can pass any [ESLint Node.js API option](https://eslint.org/docs/latest/integrate/nodejs-api#-new-eslintoptions) — they are handed to the `ESLint` class as they are.

[`threads`](#threads) reaches ESLint as its own `concurrency` from 9.34.0 under flat config, and an older ESLint or an `eslintrc` one is pooled instead. Typed linting — a configuration with `parserOptions.project` or `projectService` — is the exception: every thread builds the whole TypeScript program again, and from cold on each rebuild, so it is linted on webpack's thread, where the program stays warm. Write `concurrency` yourself and that is what ESLint is given, whatever `threads` says. Threaded by ESLint, a check is handed every file at once when webpack is done building them rather than in batches while it builds: ESLint starts its workers and loads the configuration in each of them for every run, which over 1,500 files took a build from 13 s and 45 s of CPU to 8.5 s and 17 s. Note that webpack spells this idea `parallelism`, and uses the word concurrency for something else again — bounded work on one thread.

A rebuild lints only the files webpack rebuilt and reports the rest from the previous run, so [`lintOnStart`](#lintonstart) is only worth setting to start a watch run quiet.

**Typed linting is the exception, and it is read from your configuration rather than asked of you.** Where `parserOptions.project` or `parserOptions.projectService` is set, what a rule reports of one file can turn on another — a type it imported, a declaration file something regenerated — so a file that did not itself change is not one whose last result still holds. A rebuild then lints the files that changed and every file importing one of them, however indirectly — see [`readsAcrossFiles`](#readsacrossfiles) — and ESLint's own [`cache`](#cache) gives way to one keyed on everything a file imports, since ESLint's is keyed on each file's own contents and would answer for a type it never read. Over three hundred modules, an edit near the bottom of the import tree took a rebuild from 2.0 s to 0.35 s, and one halfway up to 1.2 s. Across separate runs, a thousand-file project that took 10 s every time now takes 4 s once nothing it imports has changed, as fast as `eslint-webpack-plugin`'s cache that can go stale.

### `configType`

- Type:

```ts
type configType = "flat" | "eslintrc";
```

- Default: `flat`

Specify the type of configuration to use with ESLint.

- `flat` is the current standard configuration format.
- `eslintrc` is the legacy configuration format and has been officially deprecated.

The new configuration format is explained in its [own documentation](https://eslint.org/docs/latest/use/configure/configuration-files).

`eslintrc` needs an ESLint that still reads one: ESLint 9 does, ESLint 10 removed
it, and the option stays for as long as this plugin supports 9. The check loads
ESLint the same way wherever it runs it, in the build's own thread and in a
worker of a [pool](#threads) alike, and the ESLint 9 job in CI checks both.

### `eslintPath`

- Type:

```ts
type eslintPath = string;
```

- Default: `eslint`

Path to the `eslint` instance that will be used for linting.

If the `eslintPath` is a folder like the official ESLint, or you specify a `formatter` option, you don't have to install `eslint`.

### Suppressions

[Bulk suppressions](https://eslint.org/docs/latest/use/suppressions) are supported: enable ESLint's own `applySuppressions`, and point `suppressionsLocation` at the file if it is not the default `eslint-suppressions.json`.

```js
new DiagnosticsPlugin({
  checks: [{ use: "eslint", applySuppressions: true }],
});
```

> [!IMPORTANT]
>
> ESLint resolves the suppressions file, and every path recorded inside it, against its own `cwd` — not against the plugin's [`context`](#context). Where the two differ, pass `cwd` to the check as well:
>
> ```js
> new DiagnosticsPlugin({
>   context: "src",
>   checks: [
>     { use: "eslint", applySuppressions: true, cwd: import.meta.dirname },
>   ],
> });
> ```

Suppressions need ESLint 9.24 or later. ESLint 10 takes both options itself; below that they reach its CLI alone, so the plugin applies the suppressions after linting instead — the same file, the same paths, the same result.

## Stylelint

Run with `{ use: "stylelint" }`, and requires `stylelint >= 17`. It lints every file matching `files` and `extensions` on disk, whether or not webpack imported it, so a stylesheet nothing imports yet is still checked.

Alongside the shared options you can pass any [Stylelint option](https://stylelint.io/user-guide/usage/node-api#options) — they are handed to `stylelint.lint()` as they are.

Under [`threads`](#threads), the stylesheets of a batch are linted over a pool
of workers only once they add up to 2 MB, and on webpack's thread below that:
each worker loads Stylelint and its config again, which costs more than small
stylesheets take to lint. Over 791 files with `stylelint-config-standard-scss`
on four cores, a pool was 1–2 s slower and 130–190 MB bigger up to 0.9 MB of
stylesheets, and 4 s faster at 4.5 MB.

### `stylelintPath`

- Type:

```ts
type stylelintPath = string;
```

- Default: `stylelint`

Path to the `stylelint` instance that will be used for linting.

## oxlint

Run with `{ use: "oxlint" }`, and requires `oxlint >= 1`. It lints the files
webpack builds, as the ESLint check does, and reads whatever `.oxlintrc.json`
oxlint finds for itself.

```js
new DiagnosticsPlugin({ checks: ["eslint", "oxlint"] });
```

oxlint is a binary behind a Node entry rather than a library, so this check runs
it and reads the JSON it answers with. Two things follow. Its severities are
oxlint's own — a rule set to `"error"` in `.oxlintrc.json` is reported as a
webpack error and one set to `"warn"` as a warning, and [`reportAs`](#reportas)
moves them from there as it does for every check. And the options this check does
not name are not guessed at: write them as [`args`](#args), the flags oxlint
itself documents.

Type-aware rules and the import plugin — `import/no-cycle` reports a file for
what the files it imports import — answer for a file from others, so where
`args` or the config turns them on, a rebuild lints again every file a change
reaches. See [`readsAcrossFiles`](#readsacrossfiles).

### `oxlintPath`

- Type:

```ts
type oxlintPath = string;
```

- Default: `oxlint`

Path to the `oxlint` instance that will be used for linting.

### `configFile`

- Type:

```ts
type configFile = string;
```

- Default: unset, leaving oxlint to find its own

Path to the `.oxlintrc.json` to lint with.

### `args`

- Type:

```ts
type args = string[];
```

- Default: `[]`

Arguments passed to oxlint as they are, for the flags this check does not name —
`["--deny", "correctness"]`, say. Not `--format`: the check asks for JSON and
formats the results itself, and oxlint declines being asked twice.

## Biome

Run with `{ use: "biome" }`, and requires `@biomejs/biome >= 2`. It checks the
files webpack builds and reads whatever `biome.json` Biome finds for itself,
reporting at Biome's own severities.

```js
new DiagnosticsPlugin({ checks: ["biome"] });
```

Like the oxlint check this runs a binary and reads the JSON it answers with,
which Biome calls an experimental reporter — a release of its own may move the
shape, and it is the only reporter carrying the severities this check needs.
A build hands it every file at once when webpack is done building them, rather
than in batches while webpack builds: each run reads the configuration and the
project again. Over 1,500 files that took the CPU of
the processes from 2.9 s to 2.2 s, and for oxlint from 1.2–1.7 s to 0.3 s.

Biome's project and types rules — `noImportCycles`, `noFloatingPromises` —
answer for a file from the files it imports, and which rules those are is not
something its config says, so a rebuild lints again every file a change reaches.
A project using none of them can write
[`readsAcrossFiles: false`](#readsacrossfiles) to lint only what webpack rebuilt.

### `biomePath`

- Type:

```ts
type biomePath = string;
```

- Default: `@biomejs/biome`

Path to the `@biomejs/biome` instance that will be used for checking.

### `command`

- Type:

```ts
type command = "lint" | "check";
```

- Default: `"lint"`

Which of Biome's commands to run. `"lint"` runs the linter; `"check"` adds its
formatting and assist diagnostics, so a badly formatted file is reported as well
as one breaking a rule.

### `configFile`

- Type:

```ts
type configFile = string;
```

- Default: unset, leaving Biome to find its own

Path to the `biome.json` to check with.

### `args`

- Type:

```ts
type args = string[];
```

- Default: `[]`

Arguments passed to Biome as they are, for the flags this check does not name.
Not `--reporter`: the check asks for JSON and formats the results itself.

## TypeScript

Run with `{ use: "typescript" }`, and requires `typescript >= 5` (see
[TypeScript 7](#typescript-7) for the native compiler). It type checks
the program a `tsconfig.json` describes, so every file that config includes is
checked whether or not webpack built it, and a type error in a module nothing
imports yet is still reported. Emit is forced off: webpack writes the output.

```js
new DiagnosticsPlugin({
  checks: [{ use: "typescript", configFile: "tsconfig.build.json" }],
});
```

Project references are read rather than built unless [`build`](#build) says
otherwise, which is what a `tsconfig.json` listing only `references` needs.

Two things differ from the linters. A diagnostic belongs to the program rather
than to one file, so there is nothing to report a single file from. And
`extensions` only decides which files make the check run at all; what is checked
is whatever the config file includes.

A program is read whole, so [`threads`](#threads) buys it webpack's own thread
back rather than a share of the work: the check runs on one worker while webpack
builds, and is read where it is reported. Over a three-hundred-file solution
beside three hundred modules that took the build from 2149 ms to 1920 ms and the
module graph from 2004 ms to 385 ms, and an edit-to-report in watch from 259 ms
to 203 ms. A small project pays the thread's start without much to hide behind
it; `threads: false` keeps the work where webpack is.

While webpack watches, the program is kept and handed to the build after it, so
a rebuild type checks what the change reaches rather than the project over
again — about 30 ms rather than 300 over three hundred files, for the memory the
program holds on to (some 50 MB there). A change to the config file, or to the
compiler options given here, starts a new one. A rebuild for a file the program
neither reads nor would pick up — a stylesheet, an image — reports what the last
run found without asking the program at all.

Between runs, what the program found is kept in the [`cache`](#cache): a
`.tsbuildinfo` for each config file under
`node_modules/.cache/diagnostics-webpack-plugin/typescript`, which the first
program of the next run starts from, checking again only the files whose
content changed and what they reach. Over three hundred modules a second
`webpack` run went from 4.7 s and 12 s of CPU to 2.0 s and 6 s. A `mode` that
writes keeps to the config file's own `incremental` instead, and `cache: false`
starts every run from nothing.

Alongside the shared options you can pass any
[compiler option](https://www.typescriptlang.org/tsconfig/) — they override what
the config file sets, as `--strict` would on the command line.

`skipLibCheck` is the one most worth knowing about. The check follows the config
file, so unless it says otherwise every declaration file the program reads is
type checked too — TypeScript's own `lib.*.d.ts` and every package's types.
Over three hundred modules that was 2.3 s of a 3.2 s check; with
`skipLibCheck: true` it was 0.55 s. `fork-ts-checker-webpack-plugin` turns it on
whatever the config file says, which is most of why it looks faster on a first
build:

```js
new DiagnosticsPlugin({
  checks: [{ use: "typescript", skipLibCheck: true }],
});
```

### TypeScript 7

TypeScript 7 is a native compiler with no compiler API in JavaScript, so the
check talks to it through the API it ships instead, `typescript/async`, from
TypeScript 7.1. TypeScript 7.0 shipped that API only as an unstable preview,
which the check does not use. The compiler runs in a process of its own, which
takes the place of [`threads`](#threads), and is kept open while webpack
watches: a rebuild tells it which files webpack saw change. Diagnostics are
printed by TypeScript's own formatter, as `tsc --pretty` prints them.

Every option of the check works as it does on earlier versions, but for these:

| Option                | Under TypeScript 7                                                                                                                                                                                                                                                                                               |
| :-------------------- | :--------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| [`build`](#build)     | Checks every referenced project, each against the sources of the ones it references, so nothing has to be written first. `mode: "readonly"` loses nothing here.                                                                                                                                                  |
| [`mode`](#mode)       | `write-tsbuildinfo` is reported as unsupported with `build` or project references, and so are compiler options only a config file can hold, such as `paths`. `write-dts` and `write-references` write a `.tsbuildinfo` only with `build`, on the first build, and with no compiler option written in the plugin. |
| [`cache`](#cache)     | Kept by `tsc`, run next to the API, and used by watch rebuilds as well. Not kept with `build` or project references, nor with compiler options only a config file can hold.                                                                                                                                      |
| [`threads`](#threads) | Not used: the compiler is a process of its own.                                                                                                                                                                                                                                                                  |

The API writes no state and checks the whole project again after every change,
so TypeScript's own `tsc` runs beside it: it keeps the state and says which
files have an error, and the API is asked only about those. Over 1,500 files
that take TypeScript a while to check, on four cores:

|                          | API alone | With `tsc` beside it |
| :----------------------- | :-------- | :------------------- |
| First build              | 5.3 s     | 2.7 s                |
| Later build              | 5.4 s     | 0.9–1.0 s            |
| Edit to report, watching | 4.5 s     | 0.6–0.8 s            |

`cache: false` leaves checking a project to the API alone. `tsc` still runs
where it is what writes: for `mode: "write-tsbuildinfo"`, and for the first
[`build`](#build) whose [`mode`](#mode) writes and which has no compiler option
written in the plugin.

### `typescriptPath`

- Type:

```ts
type typescriptPath = string;
```

- Default: `typescript`

Path to the `typescript` instance that will be used for checking.

### `configFile`

- Type:

```ts
type configFile = string;
```

- Default: the nearest `tsconfig.json` at or above [`context`](#context)

Path to the `tsconfig.json` that describes the program.

### `compilerOptions`

- Type:

```ts
type compilerOptions = object;
```

- Default: unset

Compiler options overriding the ones the config file sets. The same as writing
them at the top level of the check, and useful when a name collides with one of
the plugin's own.

### `build`

- Type:

```ts
type build = boolean;
```

- Default: `false`

Build the projects the config file references before reporting, the way
`tsc -b` does. A `tsconfig.json` that only lists `references` describes an
empty program of its own, so without this a solution reports nothing at all;
with it, every project in the graph is checked in the order its references
say.

```js
new DiagnosticsPlugin({
  checks: [{ use: "typescript", build: true }],
});
```

A reference is read through the declarations the referenced project publishes,
so building one is how the next is checked at all — the build therefore writes
each project's `.d.ts` and its `.tsbuildinfo`, and nothing else. The JavaScript
stays webpack's to write: a later `tsc -b` of your own still emits it.
[`mode`](#mode) says so in full, and can say otherwise.

The cost is a `tsc -b` pass rather than the kept program the check uses
otherwise. Over five projects and 205 files: 573 ms with nothing built yet,
4–8 ms when the solution is up to date, 258 ms after one file changed, and
around 200 ms on every rebuild for as long as an error stands, since a project
that fails is never up to date. Pair it with
[`reportAs: "log"`](#reportas) if you would rather a watch rebuild did not wait
for that.

### `mode`

- Type:

```ts
type mode = "readonly" | "write-tsbuildinfo" | "write-dts" | "write-references";
```

- Default: `"write-dts"` under [`build`](#build), `"readonly"` otherwise

What the check writes as well as reports. A check reports, so by default a
program writes nothing at all and a solution writes only what the next project
has to read.

| Mode                | What reaches the disk                                   |
| :------------------ | :------------------------------------------------------ |
| `readonly`          | Nothing.                                                |
| `write-tsbuildinfo` | Only `.tsbuildinfo`, which a later build resumes from.  |
| `write-dts`         | `.tsbuildinfo`, `.d.ts` and `.d.ts.map`.                |
| `write-references`  | Everything the compiler emits, the JavaScript included. |

```js
new DiagnosticsPlugin({
  checks: [{ use: "typescript", build: true, mode: "write-references" }],
});
```

`readonly` under `build` is not the compiler's `noEmit`, which `tsc -b` refuses
with TS6310: the build runs and its output is kept where only that build can
read it, so a project still finds the declarations of the one it references
while your working tree is left alone.

### `diagnosticOptions`

- Type:

```ts
interface diagnosticOptions {
  syntactic?: boolean | undefined;
  semantic?: boolean | undefined;
  declaration?: boolean | undefined;
  global?: boolean | undefined;
}
```

- Default: every kind reported

Which kinds of diagnostic to report. Turning one off asks TypeScript for less
rather than dropping what it answered, so it is also the one filter that saves
the work — `semantic: false` is what makes a check that only wants syntax errors
cheap.

`declaration` is asked of a project compiled with `declaration` or `composite`,
and a rebuild works it out again only for the files a change reached — the ones
TypeScript type checks again — rather than emitting the declarations of the
whole program each time: over 300 files, a rebuild went from 360–490 ms to
150 ms.

```js
new DiagnosticsPlugin({
  // webpack's own parser reports a syntax error in a file it builds
  checks: [{ use: "typescript", diagnosticOptions: { syntactic: false } }],
});
```

What the `tsconfig.json` itself is wrong about is reported whatever is turned
off here: with the config file misread, nothing below it would be answering the
right question. [`build`](#build) reports the whole of what it finds either way,
since a solution is built rather than asked kind by kind.

`fork-ts-checker-webpack-plugin` spells this option the same way, with
`semantic` alone on by default.

## Making it faster

Most of what a check costs is its tool's, and a few settings outside the
plugin decide how much of it is paid again. Each was measured on four cores.

**`skipLibCheck` for the TypeScript check.** Type checking every declaration
file the program reads is most of a first build; see
[TypeScript](#typescript).

**`transpileOnly` for `ts-loader` beside the TypeScript check.** Otherwise the
program is type checked twice; see
[From `fork-ts-checker-webpack-plugin`](#from-fork-ts-checker-webpack-plugin).

**`cacheStrategy: "content"` where CI restores the cache.** ESLint keys its
cache on each file's time and size by default, and a fresh checkout gives every
file a new time, so a cache restored in CI answers for nothing. Keyed on what
the files hold, it does:

```js
new DiagnosticsPlugin({
  checks: [{ use: "eslint", cacheStrategy: "content" }],
});
```

Over 1,500 files, a build after touching every one of them took 9.9 s with the
default and 5.9 s with `content`, the same as a build with nothing touched.
Typed linting keeps its results against what files hold already.

**`NODE_COMPILE_CACHE` for Node 22.1 and later.** ESLint, typescript-eslint
and TypeScript are a lot of JavaScript for Node to compile on every start;
the environment variable keeps what it compiled on disk:

```sh
NODE_COMPILE_CACHE=node_modules/.cache/node-compile webpack
```

A typed-linting build of three hundred modules that found its results in the
cache went from 2.34–2.60 s and 3.7–4.0 s of CPU to 2.18–2.20 s and 3.5–3.6 s.

## Adding a check

A `use` may also be an adapter of its own rather than a built-in name, so a check can ship as its own package without an entry in this one:

```js
new DiagnosticsPlugin({
  checks: [
    { use: require("diagnostics-webpack-plugin-typescript"), strict: true },
  ],
});
```

Such an adapter is an object with a `name`, and a `create` returning the five functions the plugin drives it through — what to lint, what came back, which results are errors and which warnings, how to format them, and what to release afterwards. It splits its results by their own severity and nothing else; [`reportAs`](#reportas) is applied to what it returns:

```js
module.exports = {
  name: "made-up",
  // "modules" lints the files webpack built, "glob" every file matching `files`
  filesSource: "glob",
  // Merged under the options the user passes, and under the shared options
  defaults: { extensions: ["ts"] },
  async create({ key, options, compilation }) {
    return {
      lintFiles: async (files) => runTheTool(files),
      getResults: async (results) => results,
      splitResults: (results) => ({ errors: results, warnings: [] }),
      getFormatter: async (formatter) => async (results) => format(results),
      cleanup: async () => {},
    };
  },
};
```

`label`, `filesSource`, `defaults`, `defaultExclude` and `schema` are optional; the plugin fills in the defaults of a module-scanning check that excludes `node_modules`.

An adapter whose results come per file says which file with `resultPath(result)`, and a rebuild then lints only what changed. One whose tool reads other files to answer for one says so with `readsAcrossFiles(compiler, options)`, and the plugin lints again every file a change reaches through its own import graph — or through the adapter's `affectedFiles(compiler, files, changed)`, where it knows better. An adapter is handed files in batches while webpack builds, so that its tool starts early; one whose tool pays for every run it starts — workers, configuration — says `lintsOnce(options)` and is handed them all at once instead.

## Migrating

Both plugins become one, and every option they had is still here. What changed is where an option is written and how the four that decided severity are spelled.

**Where an option goes.** `context`, `lintOnStart` and `checks` are the plugin's own and stay at the top level. Everything else is shared: write it at the top level to cover every check, or inside a `checks` entry to cover that one. `configType`, `eslintPath` and `stylelintPath` belong to a single check and go in its entry.

**Severity is one option.** `emitError`, `emitWarning`, `failOnError`, `failOnWarning` and `quiet` are [`reportAs`](#reportas), because reporting a result as a webpack error is what fails the build:

| Was                                         | Is                                |
| :------------------------------------------ | :-------------------------------- |
| `quiet: true`, `emitWarning: false`         | `reportAs: { warnings: false }`   |
| `emitError: false`                          | `reportAs: { errors: false }`     |
| `emitError: false` and `emitWarning: false` | `reportAs: false`                 |
| `failOnError: true`                         | the default                       |
| `failOnError: false`                        | `reportAs: "warning"`             |
| `failOnWarning: true`                       | `reportAs: { warnings: "error" }` |

**The build is no longer aborted from inside the plugin.** A result reported as a webpack error fails the build the way every other webpack error does — `stats.hasErrors()` is true and the CLI exits non-zero — and the assets are still written. Nothing about severity depends on `mode` any more.

**Requirements.** Node `>= 22.12`, webpack `>= 5.106`, and ESLint 9 or 10 / Stylelint 17 or 18 for whichever checks you run.

### From `eslint-webpack-plugin`

```diff
-const ESLintPlugin = require("eslint-webpack-plugin");
+const DiagnosticsPlugin = require("diagnostics-webpack-plugin");

 module.exports = {
   plugins: [
-    new ESLintPlugin({ extensions: ["js"], fix: true }),
+    new DiagnosticsPlugin({
+      checks: [{ use: "eslint", extensions: ["js"], fix: true }],
+    }),
   ],
 };
```

Every option `eslint-webpack-plugin` accepted, and where it is now:

| Option                 | Now                                                                                                              |
| :--------------------- | :--------------------------------------------------------------------------------------------------------------- |
| `cache`                | Unchanged, shared.                                                                                               |
| `cacheLocation`        | Unchanged, shared. The default moved to `node_modules/.cache/diagnostics-webpack-plugin/.eslintcache`.           |
| `configType`           | Unchanged, in the `eslint` entry.                                                                                |
| `context`              | Unchanged, top level.                                                                                            |
| `emitError`            | [`reportAs`](#reportas), see the table above.                                                                    |
| `emitWarning`          | [`reportAs`](#reportas), see the table above.                                                                    |
| `eslintPath`           | Unchanged, in the `eslint` entry.                                                                                |
| `exclude`              | Unchanged, shared.                                                                                               |
| `extensions`           | Unchanged, shared. Still defaults to `js`.                                                                       |
| `failOnError`          | [`reportAs`](#reportas). It defaulted to on outside `development` mode; the default no longer depends on `mode`. |
| `failOnWarning`        | [`reportAs`](#reportas), see the table above.                                                                    |
| `files`                | Unchanged, shared.                                                                                               |
| `fix`                  | Unchanged, shared.                                                                                               |
| `formatter`            | Unchanged, shared.                                                                                               |
| `lintDirtyModulesOnly` | [`lintOnStart`](#lintonstart), inverted: `lintDirtyModulesOnly: true` is `lintOnStart: false`. Top level.        |
| `outputReport`         | Unchanged, shared. It is still written even when `reportAs` is `false`.                                          |
| `quiet`                | `reportAs: { warnings: false }`.                                                                                 |
| `resourceQueryExclude` | Unchanged, shared.                                                                                               |

Any other option is passed to ESLint itself, as before.

### From `stylelint-webpack-plugin`

```diff
-const StylelintPlugin = require("stylelint-webpack-plugin");
+const DiagnosticsPlugin = require("diagnostics-webpack-plugin");

 module.exports = {
   plugins: [
-    new StylelintPlugin({ extensions: ["css"], threads: true }),
+    new DiagnosticsPlugin({
+      checks: [{ use: "stylelint", extensions: ["css"], threads: true }],
+    }),
   ],
 };
```

Every option `stylelint-webpack-plugin` accepted, and where it is now:

| Option                 | Now                                                                                                       |
| :--------------------- | :-------------------------------------------------------------------------------------------------------- |
| `cache`                | Unchanged, shared.                                                                                        |
| `cacheLocation`        | Unchanged, shared. The default moved to `node_modules/.cache/diagnostics-webpack-plugin/.stylelintcache`. |
| `context`              | Unchanged, top level.                                                                                     |
| `emitError`            | [`reportAs`](#reportas), see the table above.                                                             |
| `emitWarning`          | [`reportAs`](#reportas), see the table above.                                                             |
| `exclude`              | Unchanged, shared.                                                                                        |
| `extensions`           | Unchanged, shared. Still defaults to `css`, `scss` and `sass`.                                            |
| `failOnError`          | [`reportAs`](#reportas). It defaulted to on in every mode, and the default is still to fail on an error.  |
| `failOnWarning`        | [`reportAs`](#reportas), see the table above.                                                             |
| `files`                | Unchanged, shared.                                                                                        |
| `formatter`            | Unchanged, shared.                                                                                        |
| `lintDirtyModulesOnly` | [`lintOnStart`](#lintonstart), inverted: `lintDirtyModulesOnly: true` is `lintOnStart: false`. Top level. |
| `outputReport`         | Unchanged, shared. It is still written even when `reportAs` is `false`.                                   |
| `quiet`                | `reportAs: { warnings: false }`.                                                                          |
| `stylelintPath`        | Unchanged, in the `stylelint` entry.                                                                      |
| `threads`              | Shared now, and `"auto"` by default rather than off. Every check honours it.                              |

Any other option is passed to Stylelint itself, as before. Two more things changed for Stylelint alone:

- **Stylelint 17 or later is required.** `stylelint-webpack-plugin` accepted `13` through `17`; the merged plugin drops the older majors rather than carrying their compatibility branches forward. Stylelint 17 itself needs Node `>= 20.19`.
- **Errors and warnings are no longer swapped.** `failOnError: false` used to report errors as webpack warnings, and `failOnWarning: true` to report warnings as webpack errors. Each result now keeps its own severity unless [`reportAs`](#reportas) says otherwise — which is what those two spellings in the table above do, explicitly.

[`fix`](#fix) is a documented option now rather than one passed through to Stylelint unnamed. [`resourceQueryExclude`](#resourcequeryexclude) is shared but has no effect here: it reads the query of a module webpack built, and Stylelint is given the files matching `files` instead.

### Running both

The two plugins become one instance, and options they had in common are written once:

```diff
 module.exports = {
   plugins: [
-    new ESLintPlugin({ context: "src", failOnError: true, extensions: ["js"] }),
-    new StylelintPlugin({ context: "src", failOnError: true, extensions: ["css"] }),
+    new DiagnosticsPlugin({
+      context: "src",
+      checks: [
+        { use: "eslint", extensions: ["js"] },
+        { use: "stylelint", extensions: ["css"] },
+      ],
+    }),
   ],
 };
```

### From `fork-ts-checker-webpack-plugin`

The `typescript` check does what that plugin does — type check the program a
`tsconfig.json` describes, rather than the files webpack happens to build — and
is written as one entry in `checks`:

```diff
-const ForkTsCheckerWebpackPlugin = require("fork-ts-checker-webpack-plugin");
+const DiagnosticsPlugin = require("diagnostics-webpack-plugin");

 module.exports = {
   plugins: [
-    new ForkTsCheckerWebpackPlugin({
-      typescript: { configFile: "tsconfig.build.json", build: true },
-    }),
+    new DiagnosticsPlugin({
+      checks: [
+        { use: "typescript", configFile: "tsconfig.build.json", build: true },
+      ],
+    }),
   ],
 };
```

**The check runs on a worker thread rather than in a process of its own.** That
plugin forks one, which is why it has a `memoryLimit` and a `profile`; a thread
shares the build's heap and its copy of TypeScript, so neither is needed here.
The program is kept between rebuilds either way. What that costs and saves is
under [the TypeScript check](#typescript).

Over a generated 300-file project, three runs of each:

|                                        | Build   | Edit to report, watching | Peak memory, process tree |
| :------------------------------------- | :------ | :----------------------- | :------------------------ |
| `fork-ts-checker-webpack-plugin@9.1.0` | 2232 ms | 138 ms                   | 429–488 MB                |
| Here                                   | 2227 ms | 131 ms                   | **269–301 MB**            |

The time is the same within the run-to-run spread; the memory is not, and that
is the thread rather than anything clever.

**It works on TypeScript 7, which that plugin does not.** TypeScript 7 has no
compiler API in JavaScript, and `fork-ts-checker-webpack-plugin@9.2.4` fails on
it with `typescript.readConfigFile is not a function`. Here
[TypeScript 7.1 and later](#typescript-7) is checked through the API it ships.

**It is a drop-in, and was checked as one** against a project neither of us
wrote — the `fork-ts-checker-webpack-plugin` example that `ts-loader` ships,
which is React and TSX through `ts-loader`. Swapping the plugin for
`{ use: "typescript" }` and nothing else reported the same `TS2322` at the same
line and column.

#### Step by step

1. **Check the versions.** webpack `>= 5.106`, Node.js `>= 22.12` and TypeScript
   5, 6 or `>= 7.1`. An ESLint in the project has to be 9 or 10 even when no
   ESLint check is configured: npm resolves an optional peer it can see, so with
   ESLint 8 it refuses to install without `--legacy-peer-deps`.

2. **Swap the package.**

   ```console
   npm uninstall fork-ts-checker-webpack-plugin
   npm install diagnostics-webpack-plugin --save-dev
   ```

   <!-- TODO: drop this step once `ts-loader` turns `transpileOnly` on for this plugin as well. To be reported to TypeStrong/ts-loader. -->

3. **Set `transpileOnly: true` on `ts-loader`.** `ts-loader` turns it on by
   itself when it sees `ForkTsCheckerWebpackPlugin` in the config, so a config
   that never wrote it starts type checking the whole program inside the build
   again once that plugin is gone — next to the check, which does the same work
   — and reports every type error twice. Over 859 files of React and SCSS, with
   typed ESLint and Stylelint beside it, writing it took a cold build from
   24.5–25.2 s and 1.56 GB to 19.1–19.2 s and 1.3–1.4 GB, where the build with
   that plugin took 17.6–20.3 s and 1.28–1.39 GB before the migration:

   ```js
   module.exports = {
     module: {
       rules: [
         {
           test: /\.tsx?$/,
           loader: "ts-loader",
           options: { transpileOnly: true },
         },
       ],
     },
   };
   ```

4. **Move the options**, by the table below. To report exactly what that plugin
   does by default, write its defaults down:

   ```js
   new DiagnosticsPlugin({
     checks: [
       {
         use: "typescript",
         skipLibCheck: true,
         diagnosticOptions: {
           syntactic: false,
           declaration: false,
           global: false,
         },
       },
     ],
   });
   ```

5. **Moving to TypeScript 7 as well?** Do it after the swap, so that one change
   is looked at at a time. `ts-loader` 10 requires TypeScript 7.1, and
   `ts-loader` 9 is for the versions before it. To check with TypeScript 7 while
   the loader stays on an earlier one, install it under another name and point
   the check at it:

   ```console
   npm install typescript7@npm:typescript@7 --save-dev
   ```

   ```js
   new DiagnosticsPlugin({
     checks: [
       {
         use: "typescript",
         typescriptPath: path.dirname(
           require.resolve("typescript7/package.json"),
         ),
       },
     ],
   });
   ```

#### Where each option went

| `fork-ts-checker-webpack-plugin`    | Here                                                                                                                                                                                                                                                      |
| :---------------------------------- | :-------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `async`                             | Not an option, see [what works differently](#what-works-differently).                                                                                                                                                                                     |
| `typescript.configFile`             | [`configFile`](#configfile-2), in the entry.                                                                                                                                                                                                              |
| `typescript.context`                | None. Files are found from the folder of the config file; to keep one elsewhere, put a `tsconfig.json` that `extends` it in the project.                                                                                                                  |
| `typescript.build`                  | [`build`](#build).                                                                                                                                                                                                                                        |
| `typescript.mode`                   | [`mode`](#mode), the same four values. The default under `build` is `write-dts` rather than `write-tsbuildinfo`, because a referenced project is read through the declarations it publishes. [TypeScript 7](#typescript-7) has limits of its own.         |
| `typescript.configOverwrite`        | [`compilerOptions`](#compileroptions) for its `compilerOptions`. For `include`, `exclude`, `files`, `references` or `extends`, write a config file that `extends` yours and name it in `configFile`.                                                      |
| `typescript.diagnosticOptions`      | [`diagnosticOptions`](#diagnosticoptions), spelled the same way. Every kind is reported here unless you turn one off; there, only `semantic` is on to begin with.                                                                                         |
| `typescript.typescriptPath`         | [`typescriptPath`](#typescriptpath).                                                                                                                                                                                                                      |
| `typescript.memoryLimit`, `profile` | Nothing to set — the check is not a forked process.                                                                                                                                                                                                       |
| `skipLibCheck: true`, forced        | Whatever the config file says. Write [`skipLibCheck: true`](#typescript) in the entry to skip type checking declaration files the way that plugin does.                                                                                                   |
| `issue.exclude`                     | [`ignoreDiagnostics`](#ignorediagnostics), which takes the same match of a file, a code and a severity, a list of them, or a function. A list holds matches only: put a function you had in a list into one function.                                     |
| `issue.include`                     | [`ignoreDiagnostics`](#ignorediagnostics) turned around: a function answering `true` for everything else, as below.                                                                                                                                       |
| `formatter`                         | [`formatter`](#formatter), if it is a function; it is handed every result at once rather than one issue. `"basic"` and `"codeframe"` have no counterpart and change nothing: TypeScript's own formatter is used, with color and the source line.          |
| `logger`                            | Webpack's logger is what the plugin writes to; `reportAs: "log"` is what sends results there rather than onto the compilation.                                                                                                                            |
| `devServer: false`                  | `reportAs: "log"`, while watching or serving only: it logs the errors of a one-off build as well, which then no longer fails, where `devServer: false` leaves that build failing. Otherwise results reach the compilation, so a dev server overlays them. |

An `include` and an `exclude` together become one function. That plugin matches
a path relative to webpack's `context`, which is the folder of the
configuration below, and a match of a file covers what is of no file as well,
so its `exclude` drops that too:

```diff
-new ForkTsCheckerWebpackPlugin({
-  issue: {
-    include: [{ file: "**/src/**/*" }],
-    exclude: [{ file: "**/*.spec.ts" }],
-  },
-});
+new DiagnosticsPlugin({
+  checks: [
+    {
+      use: "typescript",
+      ignoreDiagnostics: ({ file }) => {
+        // Answer `false` to hear of what is wrong with no file in particular.
+        if (file === undefined) return true;
+
+        const relative = path.relative(__dirname, file);
+
+        return !/(?:^|[\\/])src[\\/]/.test(relative) || relative.endsWith(".spec.ts");
+      },
+    },
+  ],
+});
```

#### What works differently

- **A rebuild waits for the check.** That plugin sets `async` in development, so
  webpack is done first and type errors follow. Here the check runs beside the
  build on a thread or a process of its own, and its results are part of the
  compilation. To have a watch rebuild not wait, set
  [`reportAs: "log"`](#reportas): the check runs once the rebuild is over and is
  written to webpack's logger, which a dev server does not overlay.
- **There are no plugin hooks.** `getCompilerHooks` and its `start`, `waiting`,
  `canceled`, `error` and `issues` have no counterpart. `ignoreDiagnostics` and
  `formatter` cover what `issues` is mostly tapped for, and
  `fork-ts-checker-notifier-webpack-plugin`, which taps them, goes when that
  plugin does.
- **Options are read from the webpack configuration only.** A
  `.fork-ts-checkerrc`, a `fork-ts-checker.config.js` or a `fork-ts-checker`
  field in `package.json` is not looked for, so move what it holds.

Running it next to a linter is one plugin rather than two, with one place to say
how what they find is reported:

```js
new DiagnosticsPlugin({
  checks: [{ use: "eslint" }, { use: "typescript" }],
});
```

## Changelog

[Changelog](CHANGELOG.md)

## Contributing

We welcome all contributions!

If you're new here, please take a moment to review our contributing guidelines.

[CONTRIBUTING](https://github.com/webpack/diagnostics-webpack-plugin?tab=contributing-ov-file#contributing)

## License

[MIT](./LICENSE)

[npm]: https://img.shields.io/npm/v/diagnostics-webpack-plugin.svg
[npm-url]: https://npmjs.com/package/diagnostics-webpack-plugin
[node]: https://img.shields.io/node/v/diagnostics-webpack-plugin.svg
[node-url]: https://nodejs.org
[tests]: https://github.com/webpack/diagnostics-webpack-plugin/actions/workflows/nodejs.yml/badge.svg
[tests-url]: https://github.com/webpack/diagnostics-webpack-plugin/actions/workflows/nodejs.yml
[cover]: https://codecov.io/gh/webpack/diagnostics-webpack-plugin/branch/main/graph/badge.svg
[cover-url]: https://codecov.io/gh/webpack/diagnostics-webpack-plugin
[discussion]: https://img.shields.io/github/discussions/webpack/webpack
[discussion-url]: https://github.com/webpack/webpack/discussions
[size]: https://packagephobia.now.sh/badge?p=diagnostics-webpack-plugin
[size-url]: https://packagephobia.now.sh/result?p=diagnostics-webpack-plugin
