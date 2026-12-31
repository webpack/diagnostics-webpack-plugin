export type EXPECTED_ANY = any;
export type Options = import("../options.js").CheckOptions;
/**
 * What the native compiler says of one problem.
 */
export type NativeDiagnostic = {
  fileName?: string;
  code: number;
  category: number;
  text: string;
  messageChain?: NativeDiagnostic[];
};
/**
 * What a run answers with, described as a worker describes it.
 */
export type Described = {
  file?: string;
  code: string;
  severity: string;
  text: string;
  formatted: string;
};
/**
 * What a run found, what it read to find it, and where it writes.
 */
export type Found = {
  diagnostics: Described[];
  files: string[];
  directories: string[];
  writes: string[];
};
/**
 * A client of the native compiler and what it last saw of the project: the
 * files its programs hold, the ones it was told appeared, what changed since it
 * last looked and whether that is gone, the config files it was handed in place of the ones
 * on disk with what those are wrong about, and the projects it has open.
 */
export type Native = {
  loaded: EXPECTED_ANY;
  api: EXPECTED_ANY;
  snapshot: EXPECTED_ANY;
  files: Set<string>;
  told: Set<string>;
  missed: Map<string, boolean>;
  layered: Map<string, NativeDiagnostic[]>;
  open: string[];
  turn: Promise<void>;
};
/**
 * Checks the projects the config file describes with the native compiler, which
 * runs in a process of its own: webpack's thread only waits for the answer.
 * @param {Native} native the client and what it last saw
 * @param {Options} options the options the check was configured with
 * @param {EXPECTED_ANY} compiler the compiler the check runs for
 * @returns {Promise<Found>} what it found, and what it read to find it
 */
export function checkNative(
  native: Native,
  options: Options,
  compiler: EXPECTED_ANY,
): Promise<Found>;
/**
 * The API a TypeScript with a native compiler ships in place of a compiler
 * API in JavaScript, or nothing for a TypeScript checked in-process. Told by
 * what the package exports rather than by its version.
 * @param {string} specifier where TypeScript is found
 * @returns {Promise<EXPECTED_ANY>} the native API, if the package ships one
 */
export function loadNative(specifier: string): Promise<EXPECTED_ANY>;
/**
 * Starts a client of the native compiler, which spawns a process of its own.
 * @param {EXPECTED_ANY} loaded what `loadNative` loaded
 * @param {Options} options the options the check was configured with
 * @returns {Native} the client, with nothing seen yet
 */
export function startNative(loaded: EXPECTED_ANY, options: Options): Native;
/**
 * @param {Native} native the client to stop, and the process it spawned
 * @returns {Promise<void>} once it is closed
 */
export function stopNative(native: Native): Promise<void>;
