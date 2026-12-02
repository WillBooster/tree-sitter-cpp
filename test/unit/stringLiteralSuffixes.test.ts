import { Parser } from '@willbooster/web-tree-sitter';
import { expect, test } from 'vitest';

import { loadCurrentWasmBuild } from './wasmBuild';

test('keeps escaped and spliced suffix spellings on static assertion messages', async () => {
  await Parser.init();
  const parser = new Parser().setLanguage(await loadCurrentWasmBuild());
  const suffixes = [
    String.raw`_\u03C0`,
    String.raw`_\U000003C0`,
    String.raw`_\u{3C0}`,
    String.raw`_\N{GREEK SMALL LETTER PI}`,
    '\\\n_π',
    '_\\\nπ',
  ];
  const components = suffixes.map((suffix) => `"x"${suffix}`);
  const tree = parser.parse(`static_assert(true, ${components.join(' ')});\nstatic_assert(true, ${components[0]});`)!;
  try {
    expect(tree.rootNode.hasError).toBe(false);
    const [sequence, single] = tree.rootNode
      .descendantsOfType('static_assert_declaration')
      .map((assertion) => assertion.childForFieldName('message'));
    expect(sequence?.type).toBe('concatenated_string');
    expect(sequence?.descendantsOfType('literal_suffix').map((suffix) => suffix.text)).toEqual(suffixes);
    expect(single?.type).toBe('user_defined_literal');
    expect(single?.text).toBe(components[0]);
  } finally {
    tree.delete();
    parser.delete();
  }
});
