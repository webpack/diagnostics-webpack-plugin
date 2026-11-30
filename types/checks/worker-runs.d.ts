/**
 * The value a worker entry built for one run of a check, built on first use.
 * A thread of webpack's shared pool is not started for one check as a
 * jest-worker one is, so it is handed the setup with every call and keeps
 * what it built from it for the run that handed it over: a later run, which
 * may follow a change to the configuration, builds its own and replaces it.
 * One value per setup is kept, so two compilers linting on the same threads
 * at once keep one each, and a run that is over holds nothing.
 * @template T
 * @param {Map<string, { run: number, value: T }>} cache the entry's own cache
 * @param {number} run the run that handed the call over
 * @param {unknown[]} setupArgs what the entry needs to load its tool
 * @param {() => T} create builds the value for this run
 * @returns {T} the value for this run
 */
export function forRun<T>(
  cache: Map<
    string,
    {
      run: number;
      value: T;
    }
  >,
  run: number,
  setupArgs: unknown[],
  create: () => T,
): T;
