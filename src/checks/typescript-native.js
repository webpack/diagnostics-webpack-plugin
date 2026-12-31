// eslint-disable-next-line jsdoc/reject-any-type
/** @typedef {any} EXPECTED_ANY */

import { execFile } from "node:child_process";
import { existsSync, readFileSync, statSync } from "node:fs";
import { mkdir, readFile, readdir, writeFile } from "node:fs/promises";
import { createRequire } from "node:module";
import { dirname, join, resolve } from "node:path";
import { pathToFileURL } from "node:url";

import { toPosixPath } from "../utils.js";

import {
  getTypeScriptOptions,
  stateFileFor,
  writing,
} from "./typescript-program.js";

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
 * files its programs hold, the ones it was told appeared, what changed since it
 * last looked and whether that is gone, the config files it was handed in place of the ones
 * on disk with what those are wrong about, and the projects it has open.
 * @typedef {{ loaded: EXPECTED_ANY, api: EXPECTED_ANY, snapshot: EXPECTED_ANY, files: Set<string>, told: Set<string>, missed: Map<string, boolean>, layered: Map<string, NativeDiagnostic[]>, open: string[], turn: Promise<void> }} Native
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

  const { name, version, bin, exports } = JSON.parse(
    readFileSync(manifest, "utf8"),
  );

  if (!exports || !exports["./async"]) return undefined;

  // The package names itself, so its own exports resolve from inside it.
  const { resolve: find } = createRequire(manifest);
  const [api, { createFileSystemLayer }] = await Promise.all(
    [`${name}/async`, `${name}/fs`].map(
      (entry) => import(pathToFileURL(find(entry)).href),
    ),
  );

  return {
    ...api,
    createFileSystemLayer,
    version,
    tsc: join(dirname(manifest), bin.tsc),
  };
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
 * Notes what webpack saw change. It says so once, so this is kept until the
 * native compiler was told of it: a run can fail before it gets there.
 * @param {Native} native the client and what it last saw
 * @param {EXPECTED_ANY} compiler the compiler the check runs for
 * @returns {void}
 */
function note(native, compiler) {
  for (const path of compiler.modifiedFiles || []) {
    native.missed.set(path, false);
  }

  for (const path of compiler.removedFiles || []) {
    native.missed.set(path, true);
  }
}

/**
 * What the native compiler is to be told changed since it last looked: webpack
 * knows, so nothing has to be read again to find out. The exception is a file
 * that appeared, which webpack answers for with the folder it is in.
 * @param {Native} native the client and what it last saw
 * @returns {Promise<{ changed: string[], created: string[], deleted: string[] }>} the changes, in the shape `fileNotifications` takes
 */
async function changesSince(native) {
  /** @type {string[]} */
  const changed = [];
  /** @type {Set<string>} */
  const created = new Set();
  /** @type {string[]} */
  const deleted = [];

  /**
   * @param {string} file a file
   * @returns {boolean} whether the compiler knows of it
   */
  const known = (file) =>
    native.files.has(keyOf(file)) || native.told.has(keyOf(file));

  for (const [path, gone] of native.missed) {
    const stat = statSync(path, { throwIfNoEntry: false });

    // Noted by a run that failed, it can be there again by now.
    if (gone && !stat) {
      deleted.push(path);
      continue;
    }

    if (known(path)) {
      changed.push(path);
      continue;
    }

    // Gone again, where there is nothing, which is what `removedFiles` says.
    if (stat && stat.isFile()) {
      created.add(path);
    } else if (stat && stat.isDirectory()) {
      const entries = await readdir(path, {
        recursive: true,
        withFileTypes: true,
      });

      for (const entry of entries) {
        const file = join(entry.parentPath, entry.name);

        if (!entry.isFile() || !SCRIPT.test(entry.name)) continue;

        // One that appeared can have been read before it was all written, and
        // the rest of it is told as a change to the folder as well.
        if (native.told.has(keyOf(file))) changed.push(file);
        else if (!known(file)) created.add(file);
      }
    }
  }

  // Spelled with forward slashes, as the compiler spells what a config file
  // includes: a file it has yet to see is only told apart by that.
  return {
    changed: changed.map(toPosixPath),
    created: [...created].map(toPosixPath),
    deleted: deleted.map(toPosixPath),
  };
}

/**
 * Whether a project was left without a file that appeared and its config file
 * covers. The native compiler matches the path it is told against `include`
 * rather than reading the folder again, and can miss one that way.
 * @param {Native} native the client, with the snapshot that was told
 * @param {string[]} created the files it was told appeared
 * @returns {Promise<boolean>} whether one is missing
 */
async function misses(native, created) {
  if (created.length === 0) return false;

  for (const file of native.open) {
    const { fileNames } = await native.api.parseConfigFile(file);
    const covered = new Set(fileNames.map(keyOf));
    const { parsedCommandLine } = native.snapshot.getConfiguredProject(file);
    const held = new Set(parsedCommandLine.fileNames.map(keyOf));

    if (
      created.some((one) => covered.has(keyOf(one)) && !held.has(keyOf(one)))
    ) {
      return true;
    }
  }

  return false;
}

/**
 * Options as `tsc` takes them on its command line, or nothing where one of
 * them can only be written in a config file.
 * @param {{ [option: string]: EXPECTED_ANY }} options the options
 * @returns {string[] | undefined} the arguments
 */
function toArguments(options) {
  /** @type {string[]} */
  const args = [];

  for (const [option, value] of Object.entries(options)) {
    const values = Array.isArray(value) ? value : [value];

    if (
      values.length === 0 ||
      values.some(
        (one) => !["boolean", "number", "string"].includes(typeof one),
      )
    ) {
      return undefined;
    }

    args.push(`--${option}`, values.join(","));
  }

  return args;
}

/**
 * Runs `tsc`, which keeps its state in a `.tsbuildinfo` and checks on as many
 * threads as it likes, neither of which the API does. It answers with where
 * the errors are, and the API is asked what they say.
 * @param {Native} native the client, and the TypeScript it is one of
 * @param {string} configFile the config file, whose folder paths are read from
 * @param {string[]} args what to run it with
 * @returns {Promise<Set<string> | undefined>} the files it found an error in, or nothing where it did not say
 */
function runTsc(native, configFile, args) {
  // TODO in the next major release: ask the API alone, if TypeScript lets it
  // read and write a `.tsbuildinfo` and an updated snapshot keeps what a change
  // does not reach by then. To be reported to microsoft/TypeScript.
  const cwd = dirname(configFile);

  return new Promise((settle) => {
    execFile(
      process.execPath,
      [native.loaded.tsc, ...args, "--pretty", "false"],
      {
        cwd,
        // Which `tsc` names files from, where it is a link to the same folder.
        env: { ...process.env, PWD: cwd },
        maxBuffer: Infinity,
        windowsHide: true,
      },
      (error, stdout) => {
        /** @type {Set<string>} */
        const files = new Set();

        for (const line of stdout.split(/\r?\n/u)) {
          // What a message goes on to say is indented under it.
          if (!/^(?:\S.*)?error TS\d+:/u.test(line)) continue;

          const placed = /^(.+?)\(\d+,\d+\): error TS\d+:/u.exec(line);

          if (!placed) {
            settle(undefined);

            return;
          }

          files.add(keyOf(resolve(cwd, placed[1])));
        }

        // Failing without an error to show for it is not an answer.
        settle(error && files.size === 0 ? undefined : files);
      },
    );
  });
}

/**
 * What one project says, asked kind by kind.
 * @param {EXPECTED_ANY} project the project
 * @param {{ [kind: string]: boolean }} kinds the kinds to ask for
 * @param {Set<string>=} failing the files `tsc` found an error in, if it said
 * @returns {Promise<NativeDiagnostic[]>} what it found
 */
async function ask({ program, parsedCommandLine }, kinds, failing) {
  const [config, options, syntactic] = await Promise.all([
    program.getConfigFileParsingDiagnostics(),
    program.getProgramDiagnostics(),
    program.getSyntacticDiagnostics(),
  ]);
  const found = [...config, ...options, ...(kinds.syntactic ? syntactic : [])];
  // `tsc` goes no further than any of these, so it did not say the rest.
  const said =
    config.length + options.length + syntactic.length === 0
      ? failing
      : undefined;

  if (said && said.size === 0) return found;

  const files =
    said &&
    /** @type {string[]} */ (await program.getSourceFileNames()).filter(
      (file) => said.has(keyOf(file)),
    );
  const { declaration, composite } = parsedCommandLine.options;
  /** @type {NativeDiagnostic[][]} */
  const rest = await Promise.all([
    kinds.global && !said ? program.getGlobalDiagnostics() : [],
    // `tsc` says these only of a project with no other error.
    kinds.declaration && (declaration || composite)
      ? program.getDeclarationDiagnostics()
      : [],
    kinds.semantic && (!files || files.length > 0)
      ? program.getSemanticDiagnostics(files)
      : [],
  ]);

  return [...found, ...rest.flat()];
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
 * What to run `tsc` with next to the API: a solution whose outputs are wanted
 * is built, and a project is checked from the state the last run of it left.
 * @param {Native} native the client and what it last saw
 * @param {Options} options the options the check was configured with
 * @param {{ configFile: string, open: string[], overrides: { [option: string]: EXPECTED_ANY }, semantic: boolean }} run what is checked, and how
 * @returns {Promise<string[] | undefined>} the arguments, or nothing where the API is to answer alone
 */
async function argumentsFor(
  native,
  options,
  { configFile, open, overrides, semantic },
) {
  const { mode, build } = options;
  const onlyState = mode === "write-tsbuildinfo";

  if (build) {
    // TODO in the next major release: build through the API, if
    // `createBuildOrchestrator` is public by then, for `write-tsbuildinfo`,
    // overridden options and watch rebuilds as well. To be reported to
    // microsoft/TypeScript.
    if (onlyState) {
      throw new Error(
        'TypeScript 7 builds a solution with its declarations, so `mode: "write-tsbuildinfo"` cannot be used with `build` under it: use `mode: "write-dts"`, which writes both.',
      );
    }

    // `tsc -b` takes no other option, and tells what is out of date by time,
    // which an edit made while the last build was running is wrong about.
    if (
      mode === "readonly" ||
      native.snapshot ||
      Object.keys(overrides).length > 0
    ) {
      return undefined;
    }

    for (const file of open) {
      const parsed = await native.api.parseConfigFile(file);

      if (parsed.options.noEmit) return undefined;
    }

    return [
      "-b",
      configFile,
      "--declaration",
      ...(mode === "write-references" ? [] : ["--emitDeclarationOnly"]),
    ];
  }

  const { projectReferences } = await native.api.parseConfigFile(configFile);
  const args = toArguments({ ...overrides, noEmit: true, incremental: true });
  const stateFile = stateFileFor(options, configFile, {
    ...overrides,
    typescript: native.loaded.version,
  });

  // `tsc` reads a referenced project through declarations that may not have
  // been written, where the API reads its sources.
  // TODO in the next major release: keep a state for these as well, if the API
  // can write one by then.
  if (!args || (projectReferences && projectReferences.length > 0)) {
    if (!onlyState) return undefined;

    throw new Error(
      'TypeScript 7 writes a `.tsbuildinfo` from its command line, so `mode: "write-tsbuildinfo"` cannot be used under it with project references, or with a compiler option that only a config file can hold.',
    );
  }

  if (!onlyState && (!stateFile || !semantic)) return undefined;

  return [
    "-p",
    configFile,
    ...args,
    ...(onlyState ? [] : ["--tsBuildInfoFile", String(stateFile)]),
  ];
}

/**
 * One run of `checkNative`, with the snapshot to itself.
 * @param {Native} native the client and what it last saw
 * @param {Options} options the options the check was configured with
 * @param {EXPECTED_ANY} compiler the compiler the check runs for
 * @returns {Promise<Found>} what it found, and what it read to find it
 */
async function checkOnce(native, options, compiler) {
  note(native, compiler);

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

  // The state is written by `tsc`, so the API is left with nothing to write.
  const { compilerOptions, keeps } = writing(
    options.mode === "write-tsbuildinfo"
      ? { ...options, mode: "readonly" }
      : options,
  );
  const writes = Boolean(
    options.mode ? options.mode !== "readonly" : options.build,
  );
  const open = await projectsOf(native, configFile, Boolean(options.build));
  const overrides = {
    ...getTypeScriptOptions(options),
    ...options.compilerOptions,
  };
  const layer = await layOver(native, open, {
    ...overrides,
    ...compilerOptions,
  });
  const changes = {
    openProjects: open,
    ...(layer.length > 0 && {
      fileSystem: native.loaded.createFileSystemLayer(layer),
    }),
  };
  const previous = native.snapshot;
  const kinds = {
    syntactic: true,
    semantic: true,
    declaration: true,
    global: true,
    // A solution is reported whole, as `tsc -b` does.
    ...(options.build ? {} : options.diagnosticOptions),
  };
  const args = await argumentsFor(native, options, {
    configFile,
    open,
    overrides,
    semantic: kinds.semantic,
  });
  // Nothing is known to have changed for the first snapshot, which reads all.
  const seen = previous
    ? await changesSince(native)
    : { changed: [], created: [], deleted: [] };
  const running = args && runTsc(native, configFile, args);

  native.snapshot = previous
    ? await previous.update({
        ...changes,
        // One the solution no longer references.
        closeProjects: native.open.filter((file) => !open.includes(file)),
        fileNotifications: seen,
        // Brought up to date now rather than on the first question asked.
        ensurePrograms: true,
      })
    : await native.api.createSnapshot(changes);
  native.open = open;

  if (previous) await previous.dispose();

  if (await misses(native, seen.created)) {
    const told = native.snapshot;

    native.snapshot = await told.update({
      ...changes,
      fileNotifications: { invalidateAll: true },
      ensurePrograms: true,
    });
    await told.dispose();
  }

  native.missed.clear();

  for (const file of seen.deleted) native.told.delete(keyOf(file));
  for (const file of seen.created) native.told.add(keyOf(file));

  // TODO in the next major release: ask the API alone, if it keeps a state by
  // then. `tsc` and the API read the files each on their own, so an error saved
  // between the two reads is left out until the rebuild that save starts.
  let failing = await running;

  // An error of a file no project holds is one that would be left out, so
  // what `tsc` said is only gone by where all of it can be found.
  if (failing && failing.size > 0) {
    /** @type {Set<string>} */
    const held = new Set();

    for (const file of open) {
      const { program } = native.snapshot.getConfiguredProject(file);

      for (const path of await program.getSourceFileNames()) {
        held.add(keyOf(path));
      }
    }

    if ([...failing].some((file) => !held.has(file))) failing = undefined;
  }

  /** @type {NativeDiagnostic[]} */
  const found = [];
  /** @type {Set<string>} */
  const files = new Set();
  /** @type {Set<string>} */
  const directories = new Set();
  /** @type {Set<string>} */
  const written = new Set();

  const before = native.files;

  native.files = new Set();

  for (const file of open) {
    const project = native.snapshot.getConfiguredProject(file);
    const { program, parsedCommandLine } = project;

    found.push(...(await ask(project, kinds, failing)));

    if (writes) {
      // Built by `tsc -b`, a solution is written already.
      if (
        options.mode !== "write-tsbuildinfo" &&
        (!options.build || !failing)
      ) {
        found.push(...(await emit(program, keeps)));
      }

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

      // One the compiler came upon itself appeared as much as one it was told.
      if (previous && !before.has(keyOf(path))) native.told.add(keyOf(path));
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
    missed: new Map(),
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
