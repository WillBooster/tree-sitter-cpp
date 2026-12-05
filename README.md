# @willbooster/tree-sitter-cpp

[![npm version](https://img.shields.io/npm/v/@willbooster/tree-sitter-cpp.svg)](https://www.npmjs.com/package/@willbooster/tree-sitter-cpp)
[![license](https://img.shields.io/npm/l/@willbooster/tree-sitter-cpp.svg)](https://www.npmjs.com/package/@willbooster/tree-sitter-cpp)
[![Test](https://github.com/WillBooster/tree-sitter-cpp/actions/workflows/test.yml/badge.svg)](https://github.com/WillBooster/tree-sitter-cpp/actions/workflows/test.yml)
[![Test rust](https://github.com/WillBooster/tree-sitter-cpp/actions/workflows/test-rust.yml/badge.svg)](https://github.com/WillBooster/tree-sitter-cpp/actions/workflows/test-rust.yml)
[![semantic-release](https://img.shields.io/badge/%20%20%F0%9F%93%A6%F0%9F%9A%80-semantic--release-e10079.svg)](https://github.com/semantic-release/semantic-release)
[![wbfy](https://img.shields.io/badge/wbfy-22.4.1-1e90ff.svg)](https://github.com/WillBooster/shared/tree/main/packages/wbfy)
[![crates.io](https://img.shields.io/crates/v/willbooster-tree-sitter-cpp.svg)](https://crates.io/crates/willbooster-tree-sitter-cpp)

C++ grammar for [tree-sitter](https://github.com/tree-sitter/tree-sitter), forked from
[tree-sitter/tree-sitter-cpp](https://github.com/tree-sitter/tree-sitter-cpp). We are grateful
to its authors and contributors. This is not an official release of that project.

This fork fixes parsing bugs and raises conformance with the ISO C++ standard
([working draft](https://eel.is/c++draft/)).

## Language coverage

The parser uses one grammar for syntax from C++98 onward, including syntax from the linked working draft. It has no
compiler-style `-std` selection and does not guarantee complete conformance to any edition. A declaration can use
`co_yield` as a pre-C++20 name. When the same tokens admit a yield expression and an identifier expression, the
parser gives the C++20 keyword priority. The `head` field of `contextual_co_yield_expression` spans `co_yield` and
its `operand` field spans the complete C++20 operand. In `co_yield(i) + j` the addition belongs to that operand in
C++20. Before C++20, the same tokens can add `j` to the result of calling `co_yield(i)`. In `j + co_yield(i)`,
only the function call can be the right operand of `+`.

The same priority applies inside `decltype` and `sizeof`. For a C++17 namespace named `co_yield`, the tree for
`decltype(co_yield::value)` gives `head` the text `co_yield` and `operand` the text `::value`. A tool resolving
that older qualified reference can read both fields.

The corpus provides examples of the forms it accepts:

| Syntax                                                    | Examples                                          |
| --------------------------------------------------------- | ------------------------------------------------- |
| C++98/03 declarations and classes                         | [Declarations](test/corpus/declarations.txt)      |
| C++11 lambdas and C++14 generic lambdas                   | [Expressions](test/corpus/expressions.txt)        |
| C++17 structured bindings                                 | [Declarations](test/corpus/declarations.txt)      |
| C++20 concepts, requires clauses and requires expressions | [Concepts](test/corpus/concepts.txt)              |
| C++20 modules, partitions, imports and exports            | [Modules](test/corpus/modules.txt)                |
| C++23 consteval if statements                             | [Statements](test/corpus/statements.txt)          |
| Working-draft reflection operator and annotations         | [Reflection](test/corpus/reflection.txt)          |
| Microsoft declaration specifiers and calling conventions  | [Microsoft extensions](test/corpus/microsoft.txt) |

The tree describes the written source. Preprocessing branches remain in the tree; macro expansion, condition
evaluation and header inclusion are left to a preprocessor. Name lookup, type checking and other semantic validation
are left to a compiler. In ambiguous declaration and expression syntax, the chosen tree can therefore differ from
the compiler's interpretation. In `T x(N());`, `N` can name a type in a function declaration or a function called
to initialize `x`. In `T x(N(i) = value);`, it can introduce a defaulted parameter or a call whose result receives
an assignment. The `ambiguous_declarator` node retains the declared name. Its `parameter_or_argument_list`
spans the parentheses and contains each operand, including any value after `=`, until the consumer can resolve the name.
In `Box x(co_yield(i));`, the same range also admits a C++20 yield expression inside the initializer.

A class member label such as `handlers:` or `public handlers:` preserves the colon and the following members.
A valid unnamed bit-field keeps its width expression. For example, `Count : sizeof(int);` is one field.
Qt expands `emit` during preprocessing. In written source, `emit changed();` can form a C++ declaration.
Formatters can use syntax ranges together with the original tokens to preserve the spelling.

A preprocessing conditional can supply a call argument after a comma. Its branches and closing `#endif` stay inside
the argument list. A conditional can also enclose catch handlers. A branch that includes a handler and a following
declaration keeps both in their enclosing scope.

Some directive placements still produce diagnostics, including splitting a `try` body's braces between conditional
groups or starting an `if` condition inside each branch and finishing it after `#endif`. Other omitted forms include
working-draft splices, function contracts, pack indexing and alternative tokens such as `bitand` in reference declarators.

## Support Scope

This fork maintains only full parsing, optimized for binary size and parse speed: valid code as found in
real-world projects yields a correct tree, rare valid syntax whose support would noticeably grow the parser may instead
yield `ERROR` or `MISSING` nodes, and valid code never yields an incorrect tree without them. Any input parses without
crashing, hanging, or taking more than linear time. Invalid input may parse without `ERROR` or `MISSING` nodes.
Incremental parsing is not supported, and no queries (highlights, locals, injections, tags) are shipped. Node types,
field names, and the trees that error recovery produces may change; such changes are released as new major versions.

## Usage

The npm package ships `tree-sitter-cpp.wasm` for
[@willbooster/web-tree-sitter](https://www.npmjs.com/package/@willbooster/web-tree-sitter), which runs in Node.js, Bun,
browsers, and Cloudflare Workers. Use `@willbooster/web-tree-sitter` 28.0.1 or later in the 28.x series. The parser uses
WillBooster/tree-sitter ABI `0x5742000e`, which upstream Tree-sitter runtimes reject; upgrade
the grammar and runtime together. Install both:

```sh
npm install @willbooster/tree-sitter-cpp @willbooster/web-tree-sitter
```

In Node.js and Bun, load the `.wasm` file from its path:

```js
import { fileURLToPath } from 'node:url';

import { Language, Parser } from '@willbooster/web-tree-sitter';

await Parser.init();
const parser = new Parser();
const wasmPath = fileURLToPath(import.meta.resolve('@willbooster/tree-sitter-cpp/tree-sitter-cpp.wasm'));
parser.setLanguage(await Language.load(wasmPath));
const tree = parser.parse('int main() {}\n');
```

In browsers, serve both `.wasm` files and load them by URL. With Vite:

```js
import cppUrl from '@willbooster/tree-sitter-cpp/tree-sitter-cpp.wasm?url';
import { Language, Parser } from '@willbooster/web-tree-sitter';
import runtimeUrl from '@willbooster/web-tree-sitter/web-tree-sitter.wasm?url';

await Parser.init({ locateFile: () => runtimeUrl });
const parser = new Parser();
parser.setLanguage(await Language.load(cppUrl));
```

In Cloudflare Workers, which do not allow compiling Wasm at run time, import both `.wasm` files as modules:

```js
import cpp from '@willbooster/tree-sitter-cpp/tree-sitter-cpp.wasm';
import { Language, Parser } from '@willbooster/web-tree-sitter';
import runtime from '@willbooster/web-tree-sitter/web-tree-sitter.wasm';

await Parser.init({ wasmModule: runtime });
const parser = new Parser();
parser.setLanguage(await Language.load(cpp));
```

The package also ships the node types in `src/node-types.json`.

In Rust, depend on the [crate](https://crates.io/crates/willbooster-tree-sitter-cpp) and on
[willbooster-tree-sitter](https://crates.io/crates/willbooster-tree-sitter), the runtime this package is tested and
fuzzed with. Use `willbooster-tree-sitter` 28.0.1 or later in the 28.x series; upstream Tree-sitter runtimes reject ABI
`0x5742000e`:

```sh
cargo add --rename tree-sitter willbooster-tree-sitter@28.0.1
cargo add --rename tree-sitter-cpp willbooster-tree-sitter-cpp
```

```rust
let mut parser = tree_sitter::Parser::new();
parser.set_language(&tree_sitter_cpp::LANGUAGE.into())?;
```

The crate ships the same `tree-sitter.json` as the npm package.

## Development

```sh
mise install
bun install --frozen-lockfile
bun run build/ci
bun run test
script/parse-examples
cargo test --locked
```

The scripts and tests generate, build, test, and parse with `script/tree-sitter`, the tree-sitter CLI of the
WillBooster/tree-sitter runtime version locked in `Cargo.lock`, since the generator and the runtime of upstream's CLI are
not the ones this package ships with. Its first run downloads that CLI from the runtime's GitHub Release, or builds it
with `cargo` (whose build runs the CMake that `mise.toml` pins) when the download fails or the release has no binary
that runs here. Run other CLI commands through it as well (e.g. `script/tree-sitter parse file.cpp`).

`bun run generate` records a fresh generation profile from the applicable `test/corpus` cases and Git-tracked
C++ files in `examples/`, whose origins and licenses `examples/README.md` records, then generates compact parser tables. The parser also embeds metadata from `tree-sitter.json`. After changing a grammar, the pinned `@willbooster/tree-sitter-c` dependency,
`tree-sitter.json`, a corpus case, or a tracked example,
regenerate and commit `src/`. Stage added or removed examples with `git add -A examples` before generation so the profile uses the intended file list.
Profiles in `.tmp/generation-profiles/` are temporary and must not be committed. `bun run build-wasm`, `bun run build/ci`,
and the release build regenerate the parsers before compiling them.

`bun run test` runs:

- the corpus in `test/corpus`, with the native build and with the Wasm build (the first run downloads the WASI SDK);
- a check that the real-world C++ files in `examples/`, the checked-in ones and those of the cloned repositories,
  fail to parse exactly as listed in `script/known-failures.txt`. The first run clones the repositories. The example
  repositories are pinned to commits in `script/parse-examples`. After a grammar change or a moved pin alters that
  list, `script/parse-examples` rewrites it; review its diff before committing;
- a performance check (`test/unit/performance.test.ts`) that recovering from an error on each line takes linear
  time, since consumers parse files while they are being edited. It loads the Wasm build through
  @willbooster/web-tree-sitter, which `bun run build/ci` rebuilds after regenerating the parser;
- a check (`test/unit/expressionKeywordParameter.test.ts`) that every keyword that can start an expression but not a
  parameter is expected in parameter lists, so that the function reading of `Foo* p(nullptr);` loses to its
  initialization;
- a check (`test/unit/grammarPackage.test.ts`) that `tree-sitter.json` is published in the npm package and the crate,
  that the scanner headers are published in the crate, and that the vendored scanner headers match the installed
  @willbooster/tree-sitter-c. After updating that dependency, run `script/copy-c-scanner`.
  `script/copy-c-scanner` copies every header under the package's `src/`, which are verbatim copies; their generator
  paths refer to the C repository. `src/cppTrivia.h` is maintained here.
  Review the C scanner dispatch and external-token order against `src/scanner.c` when updating the dependency;
- a check (`test/unit/runtimeVersion.test.ts`) that `@willbooster/web-tree-sitter` in `package.json` and
  `willbooster-tree-sitter` in `Cargo.lock` are the same version, since the Wasm tests run on the former and the Rust
  tests, the fuzzer, and the CLI on the latter;
- checks that the Wasm build parses in Chromium (`test/unit/browser/`) and in Cloudflare Workers with and without
  Node.js compatibility (`test/unit/workers.test.ts`). Run `bun run test/ci-setup` once to install Chromium.

CI also runs these tests on Linux arm64 and macOS, where the parser and scanner are compiled natively against each
platform's C library, and fuzzes the parser with libFuzzer and sanitizers (`.github/workflows/robustness.yml`).

### References

- [Hyperlinked C++ BNF Grammar](http://www.nongnu.org/hcb/)
- [EBNF Syntax: C++](http://www.externsoft.ch/download/cpp-iso.html)
