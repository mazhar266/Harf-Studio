# Dependency licences

Engineering review, not legal advice. Checked 2026-12-25 against the installed packages: `pnpm licenses list` for `node_modules`, and distribution metadata in `engines/font-compiler/.venv`. These are the packages' own declarations; individual source files were not audited.

No installed licence was found that conflicts with distributing Harf Studio under GPLv3.

## Shipped with the web application

| Package           | Version | Licence                                                          |
| ----------------- | ------- | ---------------------------------------------------------------- |
| react, react-dom  | 19.3.1  | MIT                                                              |
| scheduler         | 0.28.0  | MIT                                                              |
| fflate            | 0.8.4   | MIT                                                              |
| polygon-clipping  | 0.15.7  | MIT (Mike Fogel; portions Alexander Milevski)                    |
| splaytree         | 3.2.4   | MIT, declared in `package.json`; the package has no licence file |
| robust-predicates | 3.0.3   | Unlicense                                                        |

MIT requires its copyright and permission notice in copies. A minified bundle may lose them, so releases need a generated third-party notices file. The splaytree notice must be taken from its upstream repository.

## Python engine

| Package                           | Version                     | Licence                                              | Use         |
| --------------------------------- | --------------------------- | ---------------------------------------------------- | ----------- |
| fonttools                         | 4.69.1                      | MIT; its test fonts are OFL-1.1 (`LICENSE.external`) | runtime     |
| uharfbuzz                         | 0.57.0                      | Apache-2.0                                           | runtime     |
| HarfBuzz, compiled into uharfbuzz | not checked                 | "Old MIT" per upstream `COPYING`                     | runtime     |
| pytest, iniconfig, pluggy, ruff   | 9.2.0, 2.3.1, 1.7.0, 0.17.8 | MIT                                                  | development |
| packaging                         | 26.4                        | Apache-2.0 or BSD-2-Clause                           | development |
| Pygments                          | 2.21.1                      | BSD-2-Clause                                         | development |

Apache-2.0 code can be combined into a GPLv3 work, but not a GPLv2 one. Preserve its licence and any NOTICE. The uharfbuzz wheel ships only its own licence file, so a bundled engine must add the HarfBuzz notice.

## JavaScript build and test tools

These are not shipped. The 210 installed packages, including the runtime ones above, declare:

| Licence       | Packages                                |
| ------------- | --------------------------------------- |
| MIT           | 162                                     |
| Apache-2.0    | 20                                      |
| ISC           | 10                                      |
| BSD-2-Clause  | 7                                       |
| BSD-3-Clause  | 3                                       |
| MPL-2.0       | 3 (lightningcss and its Linux binaries) |
| BlueOak-1.0.0 | 3                                       |
| CC-BY-4.0     | 1 (caniuse-lite data)                   |
| Unlicense     | 1 (robust-predicates)                   |

MPL-2.0 and CC-BY-4.0 are the two to watch. Both are used only while building. Review again before shipping lightningcss or caniuse-lite, for example in a desktop package.

## Repeat at each release

```sh
pnpm licenses list --prod -r
cd engines/font-compiler && uv run python -c "import importlib.metadata as m; [print(d.name, d.version, d.metadata.get('License-Expression') or d.metadata.get('License')) for d in m.distributions()]"
```

Re-check whenever a runtime dependency, a Tauri shell or a bundled Python engine is added.
