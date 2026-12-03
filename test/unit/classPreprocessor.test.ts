import fs from 'node:fs';

import { type Node, Parser } from '@willbooster/web-tree-sitter';
import { expect, test } from 'vitest';

import { fieldChildren } from '../helpers/ast';
import { loadCurrentWasmBuild } from './wasmBuild';

await Parser.init();
const language = await loadCurrentWasmBuild();
const fixtures = new URL('../fixtures/directiveInitializers/', import.meta.url);

test('preserves members nested in conditional macro class bodies and after renaming one', () => {
  const input = fs.readFileSync(new URL('macroClasses.cpp', fixtures), 'utf8');
  const parser = new Parser().setLanguage(language);
  const tree = parser.parse(input)!;
  try {
    expect(tree.rootNode.hasError, tree.rootNode.toString()).toBe(false);
    expect(
      tree.rootNode
        .descendantsOfType(['class_specifier', 'struct_specifier'])
        .filter((node) => node.childForFieldName('body'))
        .map((node) => node.childForFieldName('name')?.text)
    ).toEqual(['Conditional', 'Nested', 'Methods', 'Mixed']);
    const members = fieldMembers(tree.rootNode);
    expect(members.map((node) => node.text)).toEqual([
      'first',
      'other',
      'nested',
      'alternate',
      'another',
      'last',
      'visible',
    ]);
    for (const node of members) {
      expect(node.startIndex).toBe(input.indexOf(`int ${node.text};`) + 'int '.length);
      expect(node.endIndex).toBe(node.startIndex + node.text.length);
    }
    const changed = input.replace('nested;', 'renamed;');
    const renamed = parser.parse(changed)!;
    try {
      expect(renamed.rootNode.hasError, renamed.rootNode.toString()).toBe(false);
      expect(fieldMembers(renamed.rootNode).map((node) => node.text)).toContain('renamed');
    } finally {
      renamed.delete();
    }
  } finally {
    tree.delete();
    parser.delete();
  }
});

function fieldMembers(root: Node): Node[] {
  return root
    .descendantsOfType('field_declaration')
    .flatMap((node) => fieldChildren(node, 'declarator', 'field_identifier'));
}
