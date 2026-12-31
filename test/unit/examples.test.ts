import { readFileSync } from 'node:fs';

import { Parser } from '@willbooster/web-tree-sitter';
import { expect } from 'vitest';

import { testCommand } from './run.js';
import { loadCurrentWasmBuild } from './wasmBuild.js';

await Parser.init();
const language = await loadCurrentWasmBuild();

testCommand(
  'matches the known failures and keeps the Boost range overload after a macro return type',
  ['script/parse-examples', '--check', '--private-process-group'],
  1_800_000,
  { check: checkRangeOverload }
);

function checkRangeOverload(): void {
  const parser = new Parser().setLanguage(language);
  const source = readFileSync('examples/boost-container/include/boost/container/flat_map.hpp', 'utf8');
  const tree = parser.parse(source)!;
  try {
    const overload = tree.rootNode
      .descendantsOfType('function_definition')
      .find((node) => node.startPosition.row === 1677);
    expect(overload?.hasError).toBe(false);
    expect(overload?.endPosition.row).toBe(1678);
    expect(overload?.parent?.type).toBe('template_declaration');
  } finally {
    tree.delete();
    parser.delete();
  }
}
