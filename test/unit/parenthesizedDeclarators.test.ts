import fs from 'node:fs';
import path from 'node:path';

import { type Node, Parser } from '@willbooster/web-tree-sitter';
import { expect, test } from 'vitest';

import { fieldChild } from '../helpers/ast.js';
import { loadCurrentWasmBuild } from './wasmBuild.js';

const source = fs.readFileSync(path.join(import.meta.dirname, '../fixtures/parenthesizedDeclarators.cpp'), 'utf8');
await Parser.init();

test('exposes enclosed declarators through parentheses in declarations and abstract types', async () => {
  const language = await loadCurrentWasmBuild();
  const parser = new Parser().setLanguage(language);
  const tree = parser.parse(source)!;
  try {
    expect(tree.rootNode.hasError, tree.rootNode.toString()).toBe(false);
    const parenthesized = tree.rootNode.descendantsOfType([
      'parenthesized_declarator',
      'abstract_parenthesized_declarator',
    ]);
    expect(parenthesized.length).toBeGreaterThan(10);
    expect(enclosedDeclarators(tree.rootNode).map((node) => [node.type, node.text])).toEqual(
      parenthesized.map((node) => {
        const enclosed = node.childForFieldName('declarator');
        expect(enclosed?.equals(node.firstNamedChild!)).toBe(true);
        expect(enclosed!.startIndex).toBeGreaterThan(node.startIndex);
        expect(enclosed!.endIndex).toBeLessThan(node.endIndex);
        return [enclosed!.type, enclosed!.text];
      })
    );
    expect(parenthesized.map((node) => node.childForFieldName('declarator')!.text)).toContain('*pointer');
    expect(parenthesized.map((node) => node.childForFieldName('declarator')!.text)).toContain('Owner::*');

    const index = source.indexOf('pointer');
    const renamed = parser.parse(source.slice(0, index) + 'renamedPointer' + source.slice(index + 'pointer'.length))!;
    try {
      expect(renamed.rootNode.hasError).toBe(false);
      expect(enclosedDeclarators(renamed.rootNode).some((node) => node.text === '*renamedPointer')).toBe(true);
    } finally {
      renamed.delete();
    }
  } finally {
    tree.delete();
    parser.delete();
  }
});

function enclosedDeclarators(root: Node): Node[] {
  return root
    .descendantsOfType(['parenthesized_declarator', 'abstract_parenthesized_declarator'])
    .flatMap((node) => fieldChild(node, 'declarator') ?? []);
}

test('preserves assignment expressions as GNU variable-length array sizes', async () => {
  const parser = new Parser().setLanguage(await loadCurrentWasmBuild());
  const tree = parser.parse(`void read(int n) {
    char buffer[n += 1];
    using Buffer = char[n = n < 1 ? 1 : n];
    auto bytes = sizeof(char[n += 2]);
    int following;
  }`)!;
  try {
    expect(tree.rootNode.hasError, tree.rootNode.toString()).toBe(false);
    const arrays = tree.rootNode.descendantsOfType(['array_declarator', 'abstract_array_declarator']);
    expect(
      arrays.map((node) => {
        const size = fieldChild(node, 'size');
        return [size?.type, size?.text];
      })
    ).toEqual([
      ['assignment_expression', 'n += 1'],
      ['assignment_expression', 'n = n < 1 ? 1 : n'],
      ['assignment_expression', 'n += 2'],
    ]);
    expect(tree.rootNode.descendantsOfType('declaration').at(-1)?.text).toBe('int following;');
  } finally {
    tree.delete();
    parser.delete();
  }
});
