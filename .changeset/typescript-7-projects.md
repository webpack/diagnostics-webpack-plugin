---
"diagnostics-webpack-plugin": minor
---

Support `build`, `mode: "write-dts"`, `mode: "write-references"` and compiler options written in the plugin under TypeScript 7.1, which reported them as unsupported. `mode: "write-tsbuildinfo"` works for a project without references. What TypeScript 7 found is now kept in the `cache` between runs, and watch rebuilds start from it too: over 1,500 files, a later build went from 5.4 s to 0.9–1.0 s and an edit was reported in 0.6–0.8 s rather than 4.5 s. Under TypeScript 7 a file that appears while webpack watches is now checked, where before it was not noticed; `allowJs` without an `outDir` no longer reports TS5055 for files the check never writes; and a `configFile` that is not there is reported as such. The README has a step-by-step guide for moving from `fork-ts-checker-webpack-plugin`. `mode: "write-dts"` now writes the declarations of `.mts` and `.cts` files under every version of TypeScript.
