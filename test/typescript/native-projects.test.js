import assert from "node:assert/strict";
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  readdirSync,
  realpathSync,
  rmSync,
  statSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { afterEach, beforeEach, describe, it } from "node:test";

import {
  checkNative,
  loadNative,
  startNative,
  stopNative,
} from "../../src/checks/typescript-native.js";

import pack from "./utils/pack.js";

const require = createRequire(import.meta.url);
// TypeScript 7, installed beside the TypeScript the rest of the suite runs on.
const typescriptPath = dirname(require.resolve("typescript7/package.json"));

const composite = {
  composite: true,
  strict: true,
  target: "es2022",
  module: "preserve",
  outDir: "dist",
  rootDir: "src",
  skipLibCheck: true,
};

describe("typescript 7 projects", () => {
  let context;
  let watch;

  /**
   * @param {{ [file: string]: string | object }} files what to write, by path
   */
  const write = (files) => {
    for (const [file, content] of Object.entries(files)) {
      const path = join(context, file);

      mkdirSync(dirname(path), { recursive: true });
      writeFileSync(
        path,
        typeof content === "string" ? content : JSON.stringify(content),
      );
    }
  };

  const writeSolution = () => {
    write({
      "tsconfig.json": {
        files: [],
        references: [{ path: "./lib" }, { path: "./app/tsconfig.json" }],
      },
      "lib/tsconfig.json": { compilerOptions: composite, include: ["src"] },
      "lib/src/index.ts": "export const shared: number = 1;\n",
      "app/tsconfig.json": {
        compilerOptions: composite,
        include: ["src/**/*"],
        references: [{ path: "../lib" }],
      },
      "app/src/index.ts":
        'import { shared } from "../../lib/src/index.js";\n\nexport const wrong: string = shared;\n',
    });
  };

  const start = (options = {}) =>
    pack(
      "good",
      { typescriptPath, ...options },
      { context, output: { path: join(context, "bundle") } },
    );

  /**
   * @param {object=} options options of the check
   * @returns {Promise<string>} what it reported, without color
   */
  const report = async (options) => {
    const { compilation } = await start(options).runAsync();

    return [...compilation.errors, ...compilation.warnings]
      .map(({ message }) => message.replaceAll(/\u001B\[\d+m/gu, ""))
      .join("\n");
  };

  beforeEach(() => {
    context = realpathSync.native(mkdtempSync(join(tmpdir(), "typescript-7-")));
    write({ "index.js": "export default 1;\n" });
  });

  afterEach(async () => {
    if (watch) {
      await new Promise((resolve) => {
        watch.close(resolve);
      });
      watch = undefined;
    }

    rmSync(context, { force: true, recursive: true });
  });

  it("should override what the config file sets", async () => {
    write({
      "tsconfig.json": {
        compilerOptions: { strict: true, skipLibCheck: true },
        include: ["*.ts"],
      },
      "loose.ts": "export function same(value) {\n  return value;\n}\n",
    });

    assert.match(await report(), /TS7006/u);
    // Next to the options of the check, and under `compilerOptions`.
    assert.strictEqual(await report({ noImplicitAny: false }), "");
    assert.strictEqual(
      await report({ compilerOptions: { noImplicitAny: false } }),
      "",
    );
    // One the config file spells by name rather than by value.
    assert.strictEqual(
      await report({ noImplicitAny: false, module: "esnext", lib: ["es2022"] }),
      "",
    );
  });

  it("should say an option written in the plugin is not one", async () => {
    write({
      "tsconfig.json": { include: ["*.ts"] },
      "fine.ts": "export const fine = 1;\n",
    });

    assert.match(
      await report({ compilerOptions: { bogus: true } }),
      /tsconfig\.json: error TS5023: Unknown compiler option 'bogus'/u,
    );
  });

  it("should say where the config file is wrong", async () => {
    write({
      "tsconfig.json":
        '{\n  "compilerOptions": {\n    "bogus": true\n  },\n  "include": ["*.ts"]\n}\n',
      "fine.ts": "export const fine = 1;\n",
    });

    assert.match(
      await report({ strict: false }),
      /tsconfig\.json:3:5 - error TS5023/u,
    );

    write({ "tsconfig.json": '{\n  "include": ["*.ts"\n}\n' });

    assert.match(
      await report({ strict: false }),
      /tsconfig\.json:3:1 - error TS1005/u,
    );
  });

  it("should say the config file named is not there", async () => {
    write({ "fine.ts": "export const fine = 1;\n" });

    assert.match(
      await report({ configFile: "tsconfig.nowhere.json" }),
      /TS5083: Cannot read file .*tsconfig\.nowhere\.json/u,
    );
  });

  it("should not report JavaScript webpack writes as written over", async () => {
    write({
      "tsconfig.json": {
        compilerOptions: { allowJs: true, skipLibCheck: true },
        include: ["*.js"],
      },
    });

    // TS5055, which only a compiler that writes has to say.
    assert.strictEqual(await report(), "");
  });

  it("should check every project of a solution it is asked to build", async () => {
    writeSolution();

    assert.strictEqual(await report(), "");

    const found = await report({ build: true });

    assert.match(found, /app\/src\/index\.ts:3:14 - error TS2322/u);
    assert.strictEqual(existsSync(join(context, "lib/dist/index.d.ts")), true);
    assert.strictEqual(existsSync(join(context, "lib/dist/index.js")), false);
  });

  it("should report an error of a project once, however many read it", async () => {
    writeSolution();
    write({ "lib/src/index.ts": "export const shared: number = 'one';\n" });

    const found = await report({ build: true, mode: "readonly" });

    assert.strictEqual(
      found.match(/lib\/src\/index\.ts:1:14 - error/gu).length,
      1,
    );
  });

  it("should write nothing of a solution it is asked to keep to itself", async () => {
    writeSolution();

    assert.match(await report({ build: true, mode: "readonly" }), /TS2322/u);
    assert.deepStrictEqual(readdirSync(join(context, "lib")), [
      "src",
      "tsconfig.json",
    ]);
  });

  it("should write what the compiler emits where the references are wanted", async () => {
    writeSolution();
    await report({ build: true, mode: "write-references" });

    assert.strictEqual(existsSync(join(context, "lib/dist/index.d.ts")), true);
    assert.strictEqual(existsSync(join(context, "lib/dist/index.js")), true);
  });

  it("should leave alone a declaration that says the same", async () => {
    writeSolution();
    await report({ build: true });

    const file = join(context, "lib/dist/index.d.ts");
    const { mtimeMs } = statSync(file);

    assert.match(readFileSync(file, "utf8"), /shared: number/u);

    await report({ build: true });

    assert.strictEqual(statSync(file).mtimeMs, mtimeMs);
  });

  it("should write the declarations of a program that is not a solution", async () => {
    write({
      "tsconfig.json": {
        compilerOptions: { skipLibCheck: true },
        include: ["*.ts"],
      },
      "ok.ts": "export const ok = 1;\n",
    });

    assert.strictEqual(
      await report({ mode: "write-dts", outDir: "written" }),
      "",
    );
    assert.deepStrictEqual(readdirSync(join(context, "written")), ["ok.d.ts"]);
  });

  it("should start a later run from what the last one kept", async () => {
    write({
      "tsconfig.json": {
        compilerOptions: { skipLibCheck: true },
        include: ["src"],
      },
      "src/first.ts": "export const first: number = 1;\n",
      "src/(group)/second.ts":
        'import { first } from "../first.js";\n\nexport const second: number = first;\n',
    });

    const cacheLocation = join(context, "state");
    const options = { cacheLocation, strict: true, lib: ["es2022", "dom"] };

    assert.strictEqual(await report(options), "");

    const [state] = readdirSync(cacheLocation);

    assert.match(state, /\.tsbuildinfo$/u);

    // A file the change did not touch is what it breaks.
    write({ "src/first.ts": "export const first: string = 'one';\n" });

    const found = await report(options);

    assert.match(found, /second\.ts:3:14 - error TS2322/u);
    // An error stands for as long as nothing fixes it.
    assert.strictEqual(await report(options), found);
    assert.deepStrictEqual(readdirSync(cacheLocation), [state]);

    write({ "src/first.ts": "export const first: number = 2;\n" });

    assert.strictEqual(await report(options), "");
  });

  it("should report the same with the cache and without it", async () => {
    write({
      "tsconfig.json": {
        compilerOptions: { declaration: true, skipLibCheck: true },
        include: ["src"],
      },
      "src/types.ts":
        "export const wrong: string = 1;\nexport const long: { a: { b: string } } = { a: { b: 1 } };\n",
      "src/declared.ts":
        "export default class {\n  static y = class {\n    private z = 1;\n  };\n}\n",
    });

    const sorted = (text) => text.split("\n").toSorted();

    for (const change of [
      {},
      // Nothing but what its declarations say.
      { "src/types.ts": "export const right = 1;\n" },
      // `tsc` says no more than this, though there is more to say.
      {
        "src/types.ts": "export const wrong: string = 1;\n",
        "src/syntax.ts": "export const = 1;\n",
      },
    ]) {
      write(change);

      const found = await report();

      assert.match(found, /TS\d+/u);
      assert.deepStrictEqual(
        sorted(found),
        sorted(await report({ cache: false })),
      );
    }
  });

  it("should report an error of no file next to one of a file", async () => {
    write({
      // Without a library, the global types are missing from the program.
      "tsconfig.json": { compilerOptions: { noLib: true }, include: ["*.ts"] },
      "wrong.ts": "export const wrong: string = 1;\n",
    });

    const found = await report();

    assert.match(found, /error TS2318: Cannot find global type 'Array'/u);
    assert.match(found, /wrong\.ts:1:14 - error TS2322/u);
  });

  it("should check without a state where a command line cannot say the options", async () => {
    write({
      "tsconfig.json": { include: ["*.ts"] },
      "aliased.ts": 'export { away } from "@/away.js";\n',
      "away.ts": "export const away: string = 1;\n",
    });

    const cacheLocation = join(context, "state");

    assert.match(
      await report({
        cacheLocation,
        compilerOptions: { paths: { "@/*": ["./*"] } },
      }),
      /away\.ts:1:14 - error TS2322/u,
    );
    assert.strictEqual(existsSync(cacheLocation), false);
  });

  it("should write only what a build is resumed from", async () => {
    write({
      "tsconfig.json": { compilerOptions: composite, include: ["src"] },
      "src/index.ts": "export const fine = 1;\n",
    });

    assert.strictEqual(await report({ mode: "write-tsbuildinfo" }), "");
    assert.strictEqual(existsSync(join(context, "tsconfig.tsbuildinfo")), true);
    assert.strictEqual(existsSync(join(context, "dist")), false);

    write({
      "lib/tsconfig.json": { compilerOptions: composite, include: ["src"] },
      "lib/src/index.ts": "export const lib = 1;\n",
      "tsconfig.json": {
        compilerOptions: composite,
        include: ["src"],
        references: [{ path: "./lib" }],
      },
    });

    assert.match(
      await report({ mode: "write-tsbuildinfo" }),
      /cannot be used under it with project references/u,
    );
  });

  it("should write the state of a solution, but not where options are overridden", async () => {
    writeSolution();

    const state = join(context, "lib/tsconfig.tsbuildinfo");

    assert.match(await report({ build: true, strict: true }), /TS2322/u);
    assert.strictEqual(existsSync(join(context, "lib/dist/index.d.ts")), true);
    assert.strictEqual(existsSync(state), false);

    const found = await report({ build: true });

    assert.match(found, /TS2322/u);
    assert.strictEqual(existsSync(state), true);
    // Up to date but for the error, which stands.
    assert.strictEqual(await report({ build: true }), found);
  });

  it("should build a solution holding a project that emits nothing", async () => {
    writeSolution();
    write({
      "tsconfig.json": {
        files: [],
        references: [{ path: "./lib" }, { path: "./quiet" }],
      },
      "quiet/tsconfig.json": {
        compilerOptions: { noEmit: true, skipLibCheck: true },
        include: ["*.ts"],
      },
      "quiet/index.ts": "export const wrong: string = 1;\n",
    });

    assert.match(await report({ build: true }), /quiet\/index\.ts:1:14/u);
  });

  it("should report a project of the solution that is not there", async () => {
    write({
      "fine.ts": "export const fine = 1;\n",
      "tsconfig.json": { files: [], references: [{ path: "./nowhere" }] },
    });

    assert.match(await report({ build: true }), /TS6053: .*nowhere/u);
  });

  it("should watch what a project holds and not what the build writes", async () => {
    writeSolution();

    const { compilation } = await start({ build: true }).runAsync();
    const directories = [...compilation.contextDependencies];

    assert.ok(
      [...compilation.fileDependencies].includes(
        join(context, "lib/src/index.ts"),
      ),
    );
    assert.ok(directories.includes(join(context, "lib", "src")));
    assert.ok(directories.includes(join(context, "app", "src")));
    assert.ok(!directories.includes(join(context, "lib")));
    assert.ok(!directories.includes(context));
  });

  it("should check a file that appears beside `node_modules`", async () => {
    write({
      "node_modules/some/index.js": "",
      "tsconfig.json": {
        compilerOptions: { skipLibCheck: true },
        // eslint-disable-next-line no-template-curly-in-string
        include: ["${configDir}/src/**/*.ts", "typed.d.ts"],
      },
      "typed.d.ts": "declare const typed: number;\n",
      "src/fine.ts": "export const fine = 1;\n",
    });

    let written = false;
    /** What webpack said of each build, to tell a missed file by. */
    const builds = [];

    await new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        reject(new Error(`not reported after ${JSON.stringify(builds)}`));
      }, 20000);

      watch = start().watch({}, (err, stats) => {
        if (err) {
          clearTimeout(timer);
          reject(err);

          return;
        }

        const { compiler, contextDependencies } = stats.compilation;

        const wrong = join(context, "src/wrong.ts");

        builds.push({
          at: Date.now(),
          size: existsSync(wrong) ? statSync(wrong).size : undefined,
          errors: stats.compilation.errors.map(({ message }) => message),
          modified: [...(compiler.modifiedFiles || [])],
          watched: [...contextDependencies],
        });

        if (!written) {
          written = true;
          setTimeout(() => {
            write({ "src/wrong.ts": "export const wrong: string = 1;\n" });
          }, 500);
        } else if (stats.hasErrors()) {
          clearTimeout(timer);
          assert.match(stats.compilation.errors[0].message, /wrong\.ts/u);
          resolve();
        }
      });
    });
  });

  it("should write the declarations of every kind of module", async () => {
    write({
      "tsconfig.json": {
        compilerOptions: { module: "nodenext", outDir: "dist", rootDir: "src" },
        include: ["src"],
      },
      "src/a.mts": "export const a: number = 1;\n",
      "src/b.ts": "export const b: number = 1;\n",
      "src/c.cts": "export const c: number = 1;\n",
    });

    for (const compiler of [typescriptPath, "typescript"]) {
      rmSync(join(context, "dist"), { force: true, recursive: true });

      assert.strictEqual(
        await report({ typescriptPath: compiler, mode: "write-dts" }),
        "",
      );
      assert.deepStrictEqual(
        readdirSync(join(context, "dist"), { recursive: true })
          .filter((file) => file.includes(".d."))
          .toSorted(),
        ["a.d.mts", "b.d.ts", "c.d.cts"],
      );
    }
  });

  it("should not report JavaScript a state is written of as written over", async () => {
    write({
      "tsconfig.json": {
        compilerOptions: { allowJs: true, tsBuildInfoFile: "state/kept" },
        include: ["index.js", "good.ts"],
      },
      "good.ts": "export const good: number = 1;\n",
    });

    assert.strictEqual(await report({ mode: "write-tsbuildinfo" }), "");
    assert.ok(existsSync(join(context, "state/kept")));
  });

  it("should read again a file it first saw while it was being written", async () => {
    write({
      "tsconfig.json": { compilerOptions: { strict: true }, include: ["src"] },
      "src/good.ts": "export const good: number = 1;\n",
    });

    const options = { context, configFile: join(context, "tsconfig.json") };
    const native = startNative(await loadNative(typescriptPath), options);
    const seen = (...paths) => ({
      modifiedFiles: new Set(paths.map((path) => join(context, path))),
    });

    try {
      await checkNative(native, options, {});

      // Told of by its folder, and come upon with the config file read again.
      for (const [file, first] of [
        ["src/told.ts", "src"],
        ["src/found.ts", "tsconfig.json"],
      ]) {
        write({
          [file]: "",
          "tsconfig.json": {
            compilerOptions: { strict: true, noUnusedLocals: first !== "src" },
            include: ["src"],
          },
        });
        await checkNative(native, options, seen(first));
        write({ [file]: "export const wrong: string = 1;\n" });

        // It is under no watch of its own yet, so its folder is what changed.
        const { diagnostics } = await checkNative(native, options, seen("src"));

        assert.ok(
          diagnostics.some((one) => one.file.endsWith(file)),
          file,
        );
      }
    } finally {
      await stopNative(native);
    }
  });

  it("should check a new file however `include` covers it", async () => {
    const loaded = await loadNative(typescriptPath);

    /** A compiler that does not match a file it is told of to `include`. */
    class Unmatched extends loaded.API {
      async createSnapshot(params) {
        const snapshot = await super.createSnapshot(params);
        const update = snapshot.update.bind(snapshot);

        snapshot.update = ({ fileNotifications, ...rest }) =>
          update({
            ...rest,
            fileNotifications: fileNotifications.invalidateAll
              ? fileNotifications
              : { ...fileNotifications, created: [] },
          });

        return snapshot;
      }
    }

    for (const API of [loaded.API, Unmatched]) {
      // eslint-disable-next-line no-template-curly-in-string
      for (const include of ["src", "src/**/*.ts", "${configDir}/src/**/*"]) {
        rmSync(join(context, "src"), { force: true, recursive: true });
        write({
          "tsconfig.json": {
            compilerOptions: { strict: true },
            include: [include],
          },
          "src/good.ts": "export const good: number = 1;\n",
        });

        const options = { context, configFile: join(context, "tsconfig.json") };
        const native = startNative({ ...loaded, API }, options);

        try {
          await checkNative(native, options, {});
          write({ "src/wrong.ts": "export const wrong: string = 1;\n" });

          const { diagnostics } = await checkNative(native, options, {
            modifiedFiles: new Set([join(context, "src")]),
          });
          const { parsedCommandLine } = native.snapshot.getConfiguredProject(
            options.configFile,
          );
          const { fileNames } = await native.api.parseConfigFile(
            options.configFile,
          );

          assert.deepStrictEqual(
            diagnostics.map(({ code }) => code),
            ["TS2322"],
            `${API.name}, ${include}: holds ${parsedCommandLine.fileNames}, covers ${fileNames}`,
          );
        } finally {
          await stopNative(native);
        }
      }
    }
  });

  it("should report what `tsc` names in another way than the API does", async () => {
    write({
      "real/tsconfig.json": {
        compilerOptions: { strict: true },
        include: ["src"],
      },
      "real/src/wrong.ts": "export const wrong: string = 1;\n",
      // Names a file that is no part of the project.
      "tsc.js":
        'console.log("elsewhere.ts(1,1): error TS2322: Wrong.");\nprocess.exitCode = 2;\n',
    });
    // Deeper than the project, so that a path relative to it leads elsewhere.
    mkdirSync(join(context, "some/where"), { recursive: true });
    symlinkSync(
      join(context, "real"),
      join(context, "some/where/link"),
      "junction",
    );

    const loaded = await loadNative(typescriptPath);
    const real = join(context, "real");
    const options = { context: real, configFile: join(real, "tsconfig.json") };
    const { PWD } = process.env;

    try {
      // What a shell leaves behind that went to the project through a link.
      process.env.PWD = join(context, "some/where/link");

      for (const tsc of [loaded.tsc, join(context, "tsc.js")]) {
        const native = startNative({ ...loaded, tsc }, options);

        try {
          const { diagnostics } = await checkNative(native, options, {});

          assert.deepStrictEqual(
            diagnostics.map(({ code }) => code),
            ["TS2322"],
            tsc,
          );
        } finally {
          await stopNative(native);
        }
      }
    } finally {
      if (PWD === undefined) delete process.env.PWD;
      else process.env.PWD = PWD;
    }
  });

  it("should not say a file is gone that is there again after a failed run", async () => {
    write({
      "tsconfig.json": { compilerOptions: { strict: true }, include: ["src"] },
      "src/back.ts": "export const back: string = 1;\n",
      "src/good.ts": "export const good: number = 1;\n",
    });

    const options = { context, configFile: join(context, "tsconfig.json") };
    const native = startNative(await loadNative(typescriptPath), options);
    const back = join(context, "src/back.ts");

    try {
      await checkNative(native, options, {});
      rmSync(back);
      await assert.rejects(
        checkNative(
          native,
          { ...options, build: true, mode: "write-tsbuildinfo" },
          { removedFiles: new Set([back]) },
        ),
      );
      write({ "src/back.ts": "export const back: string = 1;\n" });

      const { diagnostics } = await checkNative(native, options, {
        modifiedFiles: new Set([join(context, "src")]),
      });

      assert.deepStrictEqual(
        diagnostics.map(({ code }) => code),
        ["TS2322"],
      );
    } finally {
      await stopNative(native);
    }
  });

  it("should tell the next run what changed before one that failed", async () => {
    write({
      "tsconfig.json": { compilerOptions: { strict: true }, include: ["src"] },
      "src/gone.ts": "export const gone: string = 1;\n",
      "src/good.ts": "export const good: number = 1;\n",
    });

    const options = { context, configFile: join(context, "tsconfig.json") };
    const native = startNative(await loadNative(typescriptPath), options);

    try {
      const reported = async () => {
        const { diagnostics } = await checkNative(native, options, {});

        return diagnostics.map(({ file }) => file.split("/").pop()).toSorted();
      };

      assert.deepStrictEqual(await reported(), ["gone.ts"]);

      rmSync(join(context, "src/gone.ts"));
      write({
        "src/good.ts": "export const good: number = '';\n",
        "src/wrong.ts": "export const wrong: string = 1;\n",
      });
      await assert.rejects(
        checkNative(
          native,
          { ...options, build: true, mode: "write-tsbuildinfo" },
          {
            modifiedFiles: new Set([
              join(context, "src"),
              join(context, "src/good.ts"),
            ]),
            removedFiles: new Set([join(context, "src/gone.ts")]),
          },
        ),
        /cannot be used with `build`/u,
      );

      assert.deepStrictEqual(await reported(), ["good.ts", "wrong.ts"]);
    } finally {
      await stopNative(native);
    }
  });

  it("should follow a watched solution as it changes", async () => {
    writeSolution();

    const steps = [
      {
        // An error the last build did not have, in the project read by another.
        change: {
          "lib/src/index.ts": "export const shared: string = 'one';\n",
        },
        done: (stats) => !stats.hasErrors(),
      },
      {
        // The config file laid over is read again when it changes.
        change: {
          "lib/tsconfig.json": {
            compilerOptions: { ...composite, noUnusedLocals: true },
            include: ["src"],
          },
          "lib/src/index.ts":
            "const unused = 1;\nexport const shared: string = 'one';\n",
        },
        done: (stats) =>
          stats.hasErrors() &&
          /TS6133/u.test(stats.compilation.errors[0].message),
      },
      {
        // The project no longer referenced is no longer checked.
        change: {
          "app/src/index.ts": "export const right = 1;\n",
          "app/tsconfig.json": {
            compilerOptions: composite,
            include: ["src/**/*"],
          },
          "tsconfig.json": {
            files: [],
            references: [{ path: "./app/tsconfig.json" }],
          },
        },
        done: (stats) => !stats.hasErrors(),
      },
    ];

    await new Promise((resolve, reject) => {
      let step = -1;

      watch = start({ build: true }).watch({}, (err, stats) => {
        if (err) {
          reject(err);
          return;
        }

        if (step >= 0 && !steps[step].done(stats)) return;

        if (step === -1) assert.strictEqual(stats.hasErrors(), true);

        step++;

        if (step === steps.length) {
          resolve();
          return;
        }

        const { change } = steps[step];

        setTimeout(() => write(change), 500);
      });
    });
  });
});
