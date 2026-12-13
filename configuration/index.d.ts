export type ByteRange = { start: number; end: number };

export interface Projection {
  source: string;
  code: string;
  excluded: ByteRange[] | undefined;
  definitions: ByteRange[];
  branches: {
    group: number;
    directive: ByteRange;
    condition: ByteRange | undefined;
    body: ByteRange;
    active: boolean;
  }[];
  testedSymbols: string[];
  externalSymbols: string[];
  lineStarts: number[];
  byteOffsets: Uint32Array;
}

/**
 * Omit symbols to round-trip written source without build metadata.
 * Pass symbols for exact branch ranges. Use [] for a build with no supplied definitions.
 * Each symbol is a `-D` option argument: `NAME` (defined as 1), `NAME=value` or `NAME(params)=body`.
 * A `__has_*` query no macro defines yields 0 unless answered with an entry spelled as externalSymbols reports it,
 * such as `?__has_include(<version>)` or `?__has_cpp_attribute(nodiscard)=201907L`.
 * Explicit selection throws an Error synchronously for invalid symbols,
 * unmatched groups, invalid active definitions or invalid conditions it evaluates.
 * It records skipped conditions without evaluating them.
 * Parse code with web-tree-sitter and use byteOffsets[node.startIndex] for UTF-8.
 * All ranges and lineStarts use original UTF-8 bytes. A surrogate pair maps
 * both code units to the start of the corresponding source character.
 */
export function project(source: string, symbols?: string[]): Projection;

type WasmExports = typeof globalThis extends { WebAssembly: { Instance: { prototype: { exports: infer E } } } }
  ? E
  : Record<string, unknown>;
type WasmModule = typeof globalThis extends { WebAssembly: { Module: { prototype: infer M } } } ? M & object : never;
// DOM Module has no members. A plain union would also admit URLs, DataViews and promises of paths.
type Compiled<T> = T extends WasmModule ? (keyof T extends keyof WasmModule ? T : never) : never;
type Binary<T> = ArrayBuffer | Uint8Array | Compiled<NoInfer<T>>;
type Payload<T> = Response | Binary<T>;
type Input<T> = string | Request | URL | Payload<T> | Promise<Payload<T>>;

export function initSync<T>(options: { module: T & Binary<T> }): WasmExports;
/** Await a URL before passing it in. Only responses, bytes and compiled modules may be promised. */
export default function init<T>(options?: { module_or_path: T & Input<Awaited<T>> }): Promise<WasmExports>;
