# @willbooster/tree-sitter-cpp

[![npm version](https://img.shields.io/npm/v/@willbooster/tree-sitter-cpp.svg)](https://www.npmjs.com/package/@willbooster/tree-sitter-cpp)
[![license](https://img.shields.io/npm/l/@willbooster/tree-sitter-cpp.svg)](https://www.npmjs.com/package/@willbooster/tree-sitter-cpp)
[![Test](https://github.com/WillBooster/tree-sitter-cpp/actions/workflows/test.yml/badge.svg)](https://github.com/WillBooster/tree-sitter-cpp/actions/workflows/test.yml)
[![Test rust](https://github.com/WillBooster/tree-sitter-cpp/actions/workflows/test-rust.yml/badge.svg)](https://github.com/WillBooster/tree-sitter-cpp/actions/workflows/test-rust.yml)
[![semantic-release](https://img.shields.io/badge/%20%20%F0%9F%93%A6%F0%9F%9A%80-semantic--release-e10079.svg)](https://github.com/semantic-release/semantic-release)
[![wbfy](https://img.shields.io/badge/wbfy-22.13.0-1e90ff.svg)](https://github.com/WillBooster/shared/tree/main/packages/wbfy)
[![crates.io](https://img.shields.io/crates/v/willbooster-tree-sitter-cpp.svg)](https://crates.io/crates/willbooster-tree-sitter-cpp)

C++ grammar for [tree-sitter](https://github.com/tree-sitter/tree-sitter), forked from
[tree-sitter/tree-sitter-cpp](https://github.com/tree-sitter/tree-sitter-cpp). We are grateful
to its authors and contributors. This is not an official release of that project.

This fork fixes parsing bugs and raises conformance with the ISO C++ standard
([working draft](https://eel.is/c++draft/)).

## Language coverage

The parser uses one grammar across C++ editions and gives current C++ syntax priority where editions conflict.
It also supports syntax from the linked working draft. A `co_yield_expression` has a `head` field for the keyword
and an `operand` field for its complete operand. In `co_yield(i) + j`, the addition belongs to that operand.
Code that used `co_yield` as a name before C++20 may receive this keyword reading or a syntax diagnostic.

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

An `ambiguous_macro_declaration` spans a declaration whose interpretation depends on macro expansion.
For example, in the following source, the macros may supply a function body or annotate a declaration:

```cpp
int f() A(x)
    B(y);
```

A consumer counting function definitions can leave this range uncounted until the macro definitions are available.

A class member label such as `handlers:` or `public handlers:` preserves the colon and the following members.
A valid unnamed bit-field keeps its width expression. For example, `Count : sizeof(int);` is one field.
Qt expands `emit` during preprocessing. In written source, `emit changed();` can form a C++ declaration.
Formatters can use syntax ranges together with the original tokens to preserve the spelling.

A preprocessing conditional can supply a call argument after a comma. Its branches and closing `#endif` stay inside
the argument list. A conditional can also enclose catch handlers. A branch that includes a handler and a following
declaration keeps both in their enclosing scope.

Some directive placements still produce diagnostics, including splitting a `try` body's braces between conditional
groups or starting an `if` condition inside each branch and finishing it after `#endif`. Other omitted forms include
working-draft splices, function contracts and alternative tokens such as `bitand` in reference declarators.

## Support Scope

This fork maintains only full parsing of open-source code, optimized for binary size and parse speed. The goal is a
correct tree, in linear time, for the open-source files that `script/parse-examples` pins. Syntax that none of those
files contains is out of scope and may yield `ERROR` or `MISSING` nodes or an incorrect tree; to get it supported, open
an issue that cites open-source code using it (repository, commit, path, and line). Any input parses without crashing or
failing to terminate. Invalid input may parse without `ERROR` or `MISSING` nodes. Incremental parsing is not supported,
and no queries (highlights, locals, injections, tags) are shipped. Node types, field names, and the trees that error
recovery produces may change; such changes are released as new major versions.

## Usage

The npm package ships `tree-sitter-cpp.wasm` for
[@willbooster/web-tree-sitter](https://www.npmjs.com/package/@willbooster/web-tree-sitter), which runs in Node.js, Bun,
browsers, and Cloudflare Workers. Use `@willbooster/web-tree-sitter` in the range `^34.1.0 || ^36.0.3 || ^38.0.0 || ^52.0.2 || ^54.0.0`. The parser uses
WillBooster/tree-sitter ABI `0x57420015`, which upstream Tree-sitter runtimes reject; upgrade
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
fuzzed with. This crate requires `willbooster-tree-sitter` 54.0.0 exactly; upstream Tree-sitter runtimes reject ABI
`0x57420015`:

```sh
cargo add --rename tree-sitter 'willbooster-tree-sitter@=54.0.0'
cargo add --rename tree-sitter-cpp willbooster-tree-sitter-cpp
```

```rust
let mut parser = tree_sitter::Parser::new();
parser.set_language(&tree_sitter_cpp::LANGUAGE.into())?;
```

The crate ships the same `tree-sitter.json` as the npm package.

### Selecting a C++ build configuration

Use the same language for the written file and each selected build. In Rust, pass the view
directly to the parser. The original source stays available even when the tree skips a branch.

```rust
use tree_sitter_cpp::configuration::select;

let written = select(source, None)?;
let empty = select(source, Some(&[]))?;
let debug = select(source, Some(&["DEBUG", "LEVEL=2", "MAX(a,b)=((a)>(b)?(a):(b))"]))?;
let tree = parser.parse(&debug.view).unwrap();
let lines = debug.view.line_index();
let node = tree.root_node();
let original = &debug.view.source()[node.byte_range()];
let start = lines.point(node.start_byte()).unwrap();
```

With no configuration, `written.view.code()` returns the entire source. Use this view to inspect syntax and
round-trip the file. It has no exclusions and its branches, definitions and tested symbols are empty.

For a selected build, pass symbols to `select(source, Some(symbols))` in Rust or `project(source, symbols)` in
JavaScript. In Rust, `configuration::project(source, symbols)` is shorthand for the former. The list accepts
query answers beginning with `?` and macro definitions written as compiler `-D` arguments.
`NAME` defines `NAME` as `1`, `NAME=` defines it as empty, and `NAME=value` or
`NAME(params)=body` define it as written. An empty list selects a build with no supplied definitions; predefined
macros such as `__cplusplus` or `__GNUC__` are defined only when supplied. Use `projection.view.source()`,
`.code()` and `.excluded()` to access the source, parser input and masked ranges.

The selector evaluates `#if`, `#ifdef`, `#ifndef`, `#elif`, `#elifdef`, `#elifndef`, `#else` and `#endif` as the C++
standard specifies, with `defined`, object-like and function-like macro expansion (including `#`, `##` and
`__VA_OPT__`), and integer arithmetic in `intmax_t` and `uintmax_t`. Identifiers left after expansion evaluate to `0`
and `true` to `1`. The alternative tokens `and`, `or`, `not`, `bitand`, `bitor`, `xor`, `compl` and `not_eq` are
operators. Character constants follow GCC on x86-64 Linux, where `char` and `wchar_t` are signed. Active
`#define` and `#undef` directives apply in source order. Included files are not read, so supply the macros a
build gets from them, function-like ones included. Line splices, comments, string and raw string literals and the
`%:` digraph delimit directives as in translation phases 1 to 3, in active and skipped groups alike, so branch
boundaries do not depend on the build.

To answer individual compiler queries, include entries such as `?__has_include(<stdio.h>)` or
`?__has_embed("data.bin" limit(4))=2` in the symbols list. The optional value is an unsigned 64-bit decimal
integer and defaults to 1. Other queries yield 0. An explicit macro definition such as `__has_include(x)=1`
takes precedence for all operands. Invoking any other undefined name fails selection.

Use the expanded operand in each answer. Literal header names and strings stay intact, and embed parameters
expand like the rest of the condition. The selector matches embed parameters as tokens with balanced
parentheses. The compiler checks their meaning, including whether a `limit` expression is valid.
Copy a `?` entry from `external_symbols` to answer the exact query in
another build. The last answer for a query wins. Even a zero answer makes its operator visible to `defined`
and `#ifdef`. The standard operators `__has_include`, `__has_embed` and `__has_cpp_attribute` are always visible.

The selector masks conditional directives and inactive text with spaces, preserving line breaks and UTF-8 byte
offsets. Other active directives, including `#define`, `#undef` and `#include`, stay in the view, and `definitions`
lists the active `#define` and `#undef` lines. For each branch, `branches` holds the index of the first branch of its
group, its directive line (excluding the terminator), condition (absent for `#else`), body and selection. The body
stops at the next alternative or closing directive. Nested bodies overlap their parents.

`tested_symbols` (`testedSymbols` on the Web) collects the names consulted for that build, including
locally defined names. `external_symbols` (`externalSymbols` on the Web) contains expanded queries and names read
from the supplied configuration before a local override. Evaluate each candidate build with its own symbols and retain those symbols
with its results. Further builds can consult new symbols, and a different value of a name already read can select
other branches. Keep masked ranges intact when formatting and validate edits in every affected build before writing
them back.

The npm package includes an optional WebAssembly module built from the same Rust selector.
In a browser, serve its Wasm next to the JavaScript module or supply its URL to the initializer.
In Node.js, initialize it with the bytes.

```js
import { readFile } from 'node:fs/promises';

import { initSync, project } from '@willbooster/tree-sitter-cpp/configuration/index.js';

const url = import.meta.resolve('@willbooster/tree-sitter-cpp/configuration/index_bg.wasm');
initSync({ module: await readFile(new URL(url)) });
const written = project(source);
const empty = project(source, []);
const debug = project(source, ['DEBUG', 'LEVEL=2']);
const tree = parser.parse(debug.code);
const startByte = debug.byteOffsets[tree.rootNode.startIndex];
```

In JavaScript, `written.excluded` is `undefined`. A selected build has an array of excluded ranges and a Boolean
`active` on each branch. Web Tree-sitter uses UTF-16 indices. Use `byteOffsets` for both endpoints before slicing
UTF-8 bytes. All ranges are half-open offsets in the original UTF-8 text. `lineStarts` and Rust's `line_index()` count
CRLF as one break and also recognize CR, LF, NEL, LS and PS. Parser rows count only LF.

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
  paths refer to the C repository. `src/asciiWord.h`, `src/cppTrivia.h` and `src/macroLine.h` are maintained here.
  Review the C scanner dispatch and external-token order against `src/scanner.c` when updating the dependency;
- a check (`test/unit/runtimeVersion.test.ts`) that `@willbooster/web-tree-sitter` in `package.json` and
  `willbooster-tree-sitter` in `Cargo.lock` are the same version, since the Wasm tests run on the former and the Rust
  tests, the fuzzer, and the CLI on the latter;
- checks that the Wasm build parses in Chromium (`test/unit/browser/`) and in Cloudflare Workers with and without
  Node.js compatibility (`test/unit/workers.test.ts`). Run `bun run test/ci-setup` once to install Chromium.

CI also runs these tests on Linux arm64, and fuzzes the parser with libFuzzer and sanitizers (`.github/workflows/robustness.yml`).

### References

- [Hyperlinked C++ BNF Grammar](http://www.nongnu.org/hcb/)
- [EBNF Syntax: C++](http://www.externsoft.ch/download/cpp-iso.html)
