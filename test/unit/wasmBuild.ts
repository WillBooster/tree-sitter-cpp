import fs from 'node:fs';
import path from 'node:path';

import { Language } from '@willbooster/web-tree-sitter';

const Root = path.join(import.meta.dirname, '../..');

// Call `Parser.init()` before loading the package’s Wasm build. Source freshness is checked because tests load the existing build.
export async function loadCurrentWasmBuild(): Promise<Language> {
  const wasmPath = path.join(Root, 'tree-sitter-cpp.wasm');
  const sources = [
    'grammar.js',
    'tree-sitter.json',
    'src/tree_sitter/parser.h',
    ...fs
      .readdirSync(path.join(Root, 'src'))
      .filter((name) => name.endsWith('.c') || name.endsWith('.h'))
      .map((name) => `src/${name}`),
  ].map((name) => fs.statSync(path.join(Root, name)).mtimeMs);
  if (Math.max(...sources) > fs.statSync(wasmPath).mtimeMs) {
    throw new Error('generation inputs or src/ changed after the Wasm build was built; run `bun run build/ci`');
  }
  return Language.load(wasmPath);
}
