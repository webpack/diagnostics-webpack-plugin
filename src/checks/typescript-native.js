// eslint-disable-next-line jsdoc/reject-any-type
/** @typedef {any} EXPECTED_ANY */

import { existsSync, readFileSync, statSync } from "node:fs";
import { mkdir, readFile, readdir, writeFile } from "node:fs/promises";
import { createRequire } from "node:module";
import { dirname, join, resolve } from "node:path";
import { pathToFileURL } from "node:url";

import { toPosixPath } from "../utils.js";

import { getTypeScriptOptions, writing } from "./typescript-program.js";

/** @typedef {import("../options.js").CheckOptions} Options */
/**
 * What the native compiler says of one problem.
 * @typedef {{ fileName?: string, code: number, category: number, text: string, messageChain?: NativeDiagnostic[] }} NativeDiagnostic
 */
/**
 * What a run answers with, described as a worker describes it.
 * @typedef {{ file?: string, code: string, severity: string, text: string, formatted: string }} Described
 */
/**
 * What a run found, what it read to find it, and where it writes.
 * @typedef {{ diagnostics: Described[], files: string[], directories: string[], writes: string[] }} Found
 */
/**
 * A client of the native compiler and what it last saw of the project: the
 * files its programs hold, the ones it was told appeared, the config files it was handed in place of the ones
 * on disk with what those are wrong about, and the projects it has open.
 * @typedef {{ loaded: EXPECTED_ANY, api: EXPECTED_ANY, snapshot: EXPECTED_ANY, files: Set<string>, told: Set<string>, layered: Map<string, NativeDiagnostic[]>, open: string[], turn: Promise<void> }} Native
 */

const nodeRequire = createRequire(import.meta.url);

/** What a file a program can hold ends in. */
const SCRIPT = /\.(?:[cm]?[jt]sx?|json)$/u;

/**
 * The API a TypeScript with a native compiler ships in place of a compiler
 * API in JavaScript, or nothing for a TypeScript checked in-process. Told by
 * what the package exports rather than by its version.
 * @param {string} specifier where TypeScript is found
 * @returns {Promise<EXPECTED_ANY>} the native API, if the package ships one
 */
async function loadNative(specifier) {
  let manifest;

  try {
    manifest = nodeRequire.resolve(`${specifier}/package.json`);
  } catch {
    // A path to a module rather than to a package, as a test's stand-in is.
    return undefined;
  }

  const { name, exports } = JSON.parse(readFileSync(manifest, "utf8"));

  if (!exports || !exports["./async"]) return undefined;

  // The package names itself, so its own exports resolve from inside it.
  const { resolve: find } = createRequire(manifest);
  const [api, { createFileSystemLayer }] = await Promise.all(
    [`${name}/async`, `${name}/fs`].map(
      (entry) => import(pathToFileURL(find(entry)).href),
    ),
  );

  return { ...api, createFileSystemLayer };
}

/**
 * The config file a check reads: the one named, or the nearest one above the
 * context, as `tsc` finds it.
 * @param {Options} options the options the check was configured with
 * @returns {string} the config file
 */
function findConfigFile(options) {
  const context = String(options.context);

  if (options.configFile) return resolve(context, String(options.configFile));

  for (let directory = context; ; directory = dirname(directory)) {
    const candidate = join(directory, "tsconfig.json");

    if (existsSync(candidate)) return candidate;

    if (dirname(directory) === directory) {
      throw new Error(
        `no 'tsconfig.json' was found above '${context}', and none was named by 'configFile'.`,
      );
    }
  }
}

/**
 * @param {NativeDiagnostic} diagnostic one of what a run found
 * @returns {string} its message with every message it chains
 */
function flatten(diagnostic) {
  return [
    diagnostic.text,
    ...(diagnostic.messageChain || []).map(flatten),
  ].join(" ");
}

/**
 * A path as the native compiler and webpack can both be matched by: webpack
 * spells one with the platform's separators, the compiler with forward
 * slashes, and Windows tells no case apart.
 * @param {string} file a path
 * @returns {string} what it is known by
 */
function keyOf(file) {
  const posix = toPosixPath(resolve(file));

  return process.platform === "win32" ? posix.toLowerCase() : posix;
}

/**
 * The config files to check: the one named and, for a solution, every one it
 * references, each after the ones it references itself, as `tsc -b` orders
 * them. One that is not there is reported by the project referencing it.
 * @param {Native} native the client
 * @param {string} configFile the config file describing the project
 * @param {boolean} build whether the projects it references are checked too
 * @returns {Promise<string[]>} the config files
 */
async function projectsOf(native, configFile, build) {
  if (!build) return [configFile];

  /** @type {Set<string>} */
  const seen = new Set();
  /** @type {string[]} */
  const order = [];

  /**
   * @param {string} file a config file of the solution
   * @returns {Promise<void>} once it and what it references are listed
   */
  const visit = async (file) => {
    if (seen.has(keyOf(file)) || !existsSync(file)) return;

    seen.add(keyOf(file));

    const { projectReferences } = await native.api.parseConfigFile(file);

    for (const { path } of projectReferences || []) {
      await visit(path.endsWith(".json") ? path : join(path, "tsconfig.json"));
    }

    order.push(file);
  };

  await visit(configFile);

  return order;
}

/**
 * The config files as the options written in the plugin leave them, laid over
 * the ones on disk: the native compiler reads a project's options from its
 * config file alone, so this is where they are overridden.
 * @param {Native} native the client, and the config files laid over before
 * @param {string[]} configFiles the config files to check
 * @param {{ [option: string]: EXPECTED_ANY }} overrides the options to override
 * @returns {Promise<[string, string][]>} what to lay over which config file
 */
async function layOver(native, configFiles, overrides) {
  /** @type {[string, string][]} */
  const layer = [];

  for (const file of configFiles) {
    const [{ config, error }, { options, errors }] = await Promise.all([
      native.api.readConfigFile(file),
      native.api.parseConfigFile(file),
    ]);
    const asked = Object.entries(overrides).every(
      ([option, value]) => options[option] === value,
    );

    // A snapshot keeps the layer of the one before it, so a file laid over
    // once is laid over from then on, or it would never be read again.
    if (!native.layered.has(keyOf(file)) && (error || asked)) continue;

    native.layered.set(keyOf(file), errors);
    layer.push([
      file,
      // One that cannot be read is left to say so, at the line it is wrong.
      error
        ? readFileSync(file, "utf8")
        : JSON.stringify({
            ...config,
            compilerOptions: { ...config.compilerOptions, ...overrides },
          }),
    ]);
  }

  return layer;
}

/**
 * The directories a file the config file covers can appear in. The folder the
 * config file is in covers them all, but it is not one a watcher can take
 * where it holds `node_modules` or what a build writes, so what each `include`
 * names ahead of its first wildcard is offered next to it.
 * @param {string} configFile the config file
 * @param {EXPECTED_ANY=} raw what it holds, with what it inherits
 * @returns {string[]} the directories
 */
function directoriesOf(configFile, raw = {}) {
  const root = dirname(configFile);
  /** @type {string[]} */
  const include = raw.include || [];

  return [
    root,
    ...include
      .map((pattern) => {
        const segments = pattern.replace(/^\$\{configDir\}/u, ".").split("/");
        const wildcard = segments.findIndex((one) => /[*?]/u.test(one));

        return resolve(
          root,
          segments.slice(0, wildcard === -1 ? undefined : wildcard).join("/") ||
            // A pattern from the root of the disk, which splits to nothing.
            (pattern.startsWith("/") ? "/" : "."),
        );
      })
      // An `include` can name a file as well, which is watched as one.
      .filter((path) => {
        const stat = statSync(path, { throwIfNoEntry: false });

        return stat !== undefined && stat.isDirectory();
      }),
  ];
}

/**
 * Writes what a project emits and the mode lets through. A file that already
 * says the same is left alone, so that a watcher is not told it changed.
 * @param {EXPECTED_ANY} program the program to emit
 * @param {(file: string) => boolean} keeps whether the mode writes a file
 * @returns {Promise<NativeDiagnostic[]>} what emitting it found
 */
async function emit(program, keeps) {
  const { outputFiles, diagnostics } = await program.emitToString();

  await Promise.all(
    [...outputFiles].map(async ([file, { text }]) => {
      if (!keeps(file)) return;

      const written = await readFile(file, "utf8").catch(() => undefined);

      if (written === text) return;

      await mkdir(dirname(file), { recursive: true });
      await writeFile(file, text);
    }),
  );

  return diagnostics;
}

/**
 * Tells the native compiler what changed since it last looked: webpack knows,
 * so nothing has to be read again to find out. The exception is a file that
 * appeared, which webpack answers for with the folder it is in.
 * @param {Native} native the client and what it last saw
 * @param {EXPECTED_ANY} compiler the compiler the check runs for
 * @returns {Promise<{ changed: string[], created: string[], deleted: string[] }>} the changes, in the shape `fileNotifications` takes
 */
async function changesSince(native, compiler) {
  /** @type {string[]} */
  const changed = [];
  /** @type {string[]} */
  const created = [];
  const deleted = [...(compiler.removedFiles || [])];

  /**
   * @param {string} file a file that is there now
   */
  const appeared = (file) => {
    if (native.files.has(keyOf(file)) || native.told.has(keyOf(file))) return;

    native.told.add(keyOf(file));
    created.push(file);
  };

  for (const file of deleted) native.told.delete(keyOf(file));

  for (const path of compiler.modifiedFiles || []) {
    if (native.files.has(keyOf(path)) || native.told.has(keyOf(path))) {
      changed.push(path);
      continue;
    }

    // Gone again, where there is nothing, which is what `removedFiles` says.
    const stat = statSync(path, { throwIfNoEntry: false });

    if (stat && stat.isFile()) {
      appeared(path);
    } else if (stat && stat.isDirectory()) {
      const entries = await readdir(path, {
        recursive: true,
        withFileTypes: true,
      });

      for (const entry of entries) {
        if (entry.isFile() && SCRIPT.test(entry.name)) {
          appeared(join(entry.parentPath, entry.name));
        }
      }
    }
  }

  return { changed, created, deleted };
}

/**
 * What one project says, asked kind by kind.
 * @param {EXPECTED_ANY} project the project
 * @param {{ [kind: string]: boolean }} kinds the kinds to ask for
 * @returns {Promise<NativeDiagnostic[]>} what it found
 */
async function ask({ program, parsedCommandLine }, kinds) {
  const { declaration, composite } = parsedCommandLine.options;
  /** @type {NativeDiagnostic[][]} */
  const found = await Promise.all([
    program.getConfigFileParsingDiagnostics(),
    program.getProgramDiagnostics(),
    kinds.syntactic ? program.getSyntacticDiagnostics() : [],
    kinds.global ? program.getGlobalDiagnostics() : [],
    kinds.declaration && (declaration || composite)
      ? program.getDeclarationDiagnostics()
      : [],
    kinds.semantic ? program.getSemanticDiagnostics() : [],
  ]);

  return found.flat();
}

/**
 * A problem as `tsc --pretty` prints it. One found in a config file laid over
 * is at a line of what was laid over it, which is not the line its author
 * would look at: it is printed where the file on disk has it, or without a
 * line where only what the plugin overrides brought it about.
 * @param {Native} native the client, and the config files it was handed
 * @param {NativeDiagnostic} diagnostic what a project said
 * @returns {string} what is printed of it
 */
function format(native, diagnostic) {
  const { formatDiagnosticsWithColorAndContext } = native.loaded;
  const { fileName, code, text } = diagnostic;
  const errors = fileName && native.layered.get(keyOf(fileName));

  if (!errors) {
    return formatDiagnosticsWithColorAndContext([diagnostic], native.api);
  }

  const placed = errors.find((one) => one.code === code && one.text === text);

  if (placed) {
    return formatDiagnosticsWithColorAndContext([placed], native.api);
  }

  return `${fileName}: ${formatDiagnosticsWithColorAndContext(
    [{ ...diagnostic, fileName: undefined, startPosition: undefined }],
    native.api,
  )}`;
}

/**
 * What a run found, as a worker describes it.
 * @param {Native} native the client, and the config files it was handed
 * @param {NativeDiagnostic[]} found what the projects said
 * @returns {Described[]} each of them once
 */
function describe(native, found) {
  const { DiagnosticCategory } = native.loaded;
  /** @type {Set<string>} */
  const seen = new Set();
  /** @type {Described[]} */
  const diagnostics = [];

  for (const diagnostic of found) {
    // One kind can repeat what another reported, and one project what another
    // reading the same file did, as `tsc` deduplicates.
    const key = JSON.stringify(diagnostic);

    if (seen.has(key)) continue;

    seen.add(key);

    diagnostics.push({
      file: diagnostic.fileName,
      // As `tsc` prints it, which is how `ignoreDiagnostics` names one too.
      code: `TS${diagnostic.code}`,
      // What is not an error is reported as a warning.
      severity:
        diagnostic.category === DiagnosticCategory.Error ? "error" : "warning",
      text: flatten(diagnostic),
      formatted: format(native, diagnostic),
    });
  }

  return diagnostics;
}

/**
 * One run of `checkNative`, with the snapshot to itself.
 * @param {Native} native the client and what it last saw
 * @param {Options} options the options the check was configured with
 * @param {EXPECTED_ANY} compiler the compiler the check runs for
 * @returns {Promise<Found>} what it found, and what it read to find it
 */
async function checkOnce(native, options, compiler) {
  if (options.mode === "write-tsbuildinfo") {
    throw new Error(
      'TypeScript 7 offers no way to write a `.tsbuildinfo` through its API, so `mode: "write-tsbuildinfo"` cannot be used with it.',
    );
  }

  const configFile = findConfigFile(options);

  if (!existsSync(configFile)) {
    const { error } = await native.api.readConfigFile(configFile);

    return {
      diagnostics: describe(native, [error]),
      files: [configFile],
      directories: [],
      writes: [],
    };
  }

  const { compilerOptions, keeps } = writing(options);
  const writes = Boolean(
    options.mode ? options.mode !== "readonly" : options.build,
  );
  const open = await projectsOf(native, configFile, Boolean(options.build));
  const layer = await layOver(native, open, {
    ...getTypeScriptOptions(options),
    ...options.compilerOptions,
    ...compilerOptions,
  });
  const changes = {
    openProjects: open,
    ...(layer.length > 0 && {
      fileSystem: native.loaded.createFileSystemLayer(layer),
    }),
  };
  const previous = native.snapshot;

  native.snapshot = previous
    ? await previous.update({
        ...changes,
        // One the solution no longer references.
        closeProjects: native.open.filter((file) => !open.includes(file)),
        fileNotifications: await changesSince(native, compiler),
        // Brought up to date now rather than on the first question asked.
        ensurePrograms: true,
      })
    : await native.api.createSnapshot(changes);
  native.open = open;

  if (previous) await previous.dispose();

  const kinds = {
    syntactic: true,
    semantic: true,
    declaration: true,
    global: true,
    // A solution is reported whole, as `tsc -b` does.
    ...(options.build ? {} : options.diagnosticOptions),
  };
  /** @type {NativeDiagnostic[]} */
  const found = [];
  /** @type {Set<string>} */
  const files = new Set();
  /** @type {Set<string>} */
  const directories = new Set();
  /** @type {Set<string>} */
  const written = new Set();

  native.files = new Set();

  for (const file of open) {
    const project = native.snapshot.getConfiguredProject(file);
    const { program, parsedCommandLine } = project;

    found.push(...(await ask(project, kinds)));

    if (writes) {
      found.push(...(await emit(program, keeps)));

      const { outDir, declarationDir } = parsedCommandLine.options;

      for (const path of [outDir, declarationDir]) {
        if (path) written.add(path);
      }
    }

    // The config file and every one it extends, which decide which files the
    // program holds, so that a change to one of them is told as a change too.
    const configs = await program.getConfigFileNames();

    for (const path of [...(await program.getSourceFileNames()), ...configs]) {
      native.files.add(keyOf(path));
    }

    for (const path of [...configs, ...parsedCommandLine.fileNames]) {
      files.add(path);
    }

    // Where a file the program has never held can appear.
    for (const path of directoriesOf(file, parsedCommandLine.raw)) {
      directories.add(path);
    }
  }

  return {
    diagnostics: describe(native, found),
    files: [...files],
    directories: [...directories],
    writes: [...written],
  };
}

/**
 * Checks the projects the config file describes with the native compiler, which
 * runs in a process of its own: webpack's thread only waits for the answer.
 * @param {Native} native the client and what it last saw
 * @param {Options} options the options the check was configured with
 * @param {EXPECTED_ANY} compiler the compiler the check runs for
 * @returns {Promise<Found>} what it found, and what it read to find it
 */
function checkNative(native, options, compiler) {
  // Compilers sharing the process take turns: a run replaces the snapshot and
  // disposes of the last, which another run may still be reading.
  const run = native.turn.then(() => checkOnce(native, options, compiler));

  native.turn = run.then(
    () => {},
    () => {},
  );

  return run;
}

/**
 * Starts a client of the native compiler, which spawns a process of its own.
 * @param {EXPECTED_ANY} loaded what `loadNative` loaded
 * @param {Options} options the options the check was configured with
 * @returns {Native} the client, with nothing seen yet
 */
function startNative(loaded, options) {
  return {
    loaded,
    api: new loaded.API({ cwd: String(options.context) }),
    snapshot: undefined,
    files: new Set(),
    told: new Set(),
    layered: new Map(),
    open: [],
    turn: Promise.resolve(),
  };
}

/**
 * @param {Native} native the client to stop, and the process it spawned
 * @returns {Promise<void>} once it is closed
 */
async function stopNative(native) {
  // A run still going is let finish rather than left reading a snapshot gone.
  await native.turn;

  if (native.snapshot) await native.snapshot.dispose();

  await native.api.close();
}

export { checkNative, loadNative, startNative, stopNative };
