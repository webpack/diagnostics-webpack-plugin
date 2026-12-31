---
"diagnostics-webpack-plugin": minor
---

Support `build`, `mode: "write-dts"`, `mode: "write-references"` and compiler options written in the plugin under TypeScript 7.1, which reported them as unsupported. Only `mode: "write-tsbuildinfo"` still is, since TypeScript's API has no way to write one. Under TypeScript 7 a file that appears while webpack watches is now checked, where before it was not noticed; `allowJs` without an `outDir` no longer reports TS5055 for files the check never writes; and a `configFile` that is not there is reported as such. The README has a step-by-step guide for moving from `fork-ts-checker-webpack-plugin`.
