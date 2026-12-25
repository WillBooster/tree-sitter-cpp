import fs from 'node:fs';

import { Parser, type Tree } from '@willbooster/web-tree-sitter';
import { expect, test } from 'vitest';

import { captureNodes, childrenOfType, collectCaptures, fieldChild } from '../helpers/ast';
import { testCommand } from './run';
import { loadCurrentWasmBuild } from './wasmBuild';

await Parser.init();
const language = await loadCurrentWasmBuild();

test('keeps standalone macro calls and their neighboring C++ declarations', () => {
  const source = fs.readFileSync(new URL('../fixtures/macroLines.cpp', import.meta.url), 'utf8');
  const parser = new Parser().setLanguage(language);
  const tree = parser.parse(source)!;
  try {
    expect(tree.rootNode.hasError, tree.rootNode.toString()).toBe(false);
    const captures = collectCaptures(tree.rootNode, (node, emit) => {
      if (node.type !== 'expression_statement') return;
      for (const call of childrenOfType(node, 'call_expression')) {
        const macro = fieldChild(call, 'function');
        const args = fieldChild(call, 'arguments');
        if (macro && args) {
          emit('macro', macro);
          emit('arguments', args);
        }
      }
    });
    expect(captureNodes(captures, 'arguments').map((node) => node.text)).toEqual([
      '(detail::Item)',
      '(detail::Item)',
      '(detail::Item)',
      '(Neighbour)',
      '(tag)',
      '(\n  detail::Item,\n  (1 + 2)\n)',
    ]);
    expect(captureNodes(captures, 'macro').map((node) => node.text)).toEqual([
      'REGISTER',
      'REGISTER',
      'REGISTER',
      'REGISTER',
      'ANNOTATE',
      'REGISTER',
    ]);
    let cursor = source.indexOf('REGISTER(detail::Item)');
    for (const { node } of captures) {
      const start = source.indexOf(node.text, cursor);
      expect(node.startIndex).toBe(start);
      expect(node.endIndex).toBe(start + node.text.length);
      cursor = node.endIndex;
    }
    expect(tree.rootNode.descendantsOfType('template_declaration').map((node) => node.text)).toEqual([
      'template<class T> void preserved();',
    ]);
    expect(
      tree.rootNode
        .descendantsOfType('function_definition')
        .map((node) => ['type', 'declarator', 'body'].map((field) => node.childForFieldName(field)?.text))
    ).toEqual([
      ['decltype(1)', 'hidden()', '{ return 1; }'],
      ['int', 'ordinary(int value)', '{ return value; }'],
    ]);
    expect(
      tree.rootNode.descendantsOfType('declaration').map((node) => node.childForFieldName('declarator')?.text)
    ).toEqual(['value', 'following', 'preserved()', 'annotated()', 'prefix()', 'multilineType()']);
    expect(
      tree.rootNode.descendantsOfType('class_specifier').map((node) => node.childForFieldName('name')?.text)
    ).toEqual(['Final']);
  } finally {
    tree.delete();
    parser.delete();
  }
});

test('does not split ordinary multiline declarations or calls at macro boundaries', () => {
  const sources = [
    'using Item = int;\nItem\nfactory();\nint following;',
    'using Item = int;\nItem\nobject;\nint following;',
    'int\nordinary(int value)\n{ return value; }\nint following;',
    'void function(int);\nfunction\n(1);\nint following;',
    'int (*\nfunctionPointer\n)(int);\nint following;',
  ];
  const parser = new Parser().setLanguage(language);
  try {
    for (const source of sources) {
      const tree = parser.parse(source)!;
      try {
        expect(tree.rootNode.hasError, tree.rootNode.toString()).toBe(false);
        expect(tree.rootNode.descendantsOfType('declaration').at(-1)?.text).toBe('int following;');
        expect(tree.rootNode.descendantsOfType('expression_statement').map((node) => node.text)).toEqual(
          source.includes('function\n(1)') ? ['function\n(1);'] : []
        );
        expect(tree.rootNode.descendantsOfType('function_definition')).toHaveLength(
          source.includes('ordinary') ? 1 : 0
        );
      } finally {
        tree.delete();
      }
    }
  } finally {
    parser.delete();
  }
});

test('keeps macro EOF source ranges with and without a trailing semicolon', () => {
  const source = '#define REGISTER(...)\nREGISTER(Item)';
  const parser = new Parser().setLanguage(language);
  const tree = parser.parse(source)!;
  const terminated = parser.parse(`${source};`)!;
  try {
    expect(tree.rootNode.hasError).toBe(false);
    const calls = tree.rootNode
      .descendantsOfType('expression_statement')
      .flatMap((node) => childrenOfType(node, 'call_expression'));
    expect(calls.map((node) => [node.text, node.startIndex, node.endIndex])).toEqual([
      ['REGISTER(Item)', source.indexOf('REGISTER(Item)'), source.length],
    ]);
    expect(terminated.rootNode.hasError).toBe(false);
  } finally {
    terminated.delete();
    tree.delete();
    parser.delete();
  }
});

testCommand(
  'keeps native macro call boundaries before Unicode identifiers',
  ['script/tree-sitter', 'parse', '--no-ranges', 'test/fixtures/unicodeMacroLines.cpp'],
  60_000,
  {
    check(output) {
      expect(output.match(/\(expression_statement\s/g)).toHaveLength(12);
      expect(output.match(/\(call_expression\s/g)).toHaveLength(12);
      expect(output.match(/\(declaration\s/g)).toHaveLength(1);
    },
  }
);

test('keeps Unicode neighboring calls and source ranges for each identifier spelling', () => {
  const source = fs.readFileSync(new URL('../fixtures/unicodeMacroLines.cpp', import.meta.url), 'utf8');
  const parser = new Parser().setLanguage(language);
  const tree = parser.parse(source)!;
  const originalCaptures = unicodeCallCaptures(tree);
  try {
    expect(tree.rootNode.hasError, tree.rootNode.toString()).toBe(false);
    expect(originalCaptures.filter(([name]) => name === 'function').map(([, text]) => text)).toEqual([
      'REGISTER',
      '本体',
      'REGISTER',
      'Ļentry',
      'REGISTER',
      'Ĩentry',
      'REGISTER',
      '𐐨entry',
      'REGISTER',
      '数',
      'REGISTER',
      'ordinary',
    ]);
    let cursor = source.indexOf('REGISTER(Item)');
    for (const [, text, start, end] of originalCaptures) {
      const expected = source.indexOf(text, cursor);
      expect([start, end]).toEqual([expected, expected + text.length]);
      cursor = end;
    }
    expect(tree.rootNode.descendantsOfType('declaration').map((node) => node.text)).toEqual(['int following;']);
    const start = source.indexOf('本体();');
    for (const replacement of ['数体', '𐐨entry']) {
      const variant = parser.parse(source.slice(0, start) + replacement + source.slice(start + '本体'.length))!;
      try {
        expect(variant.rootNode.hasError, variant.rootNode.toString()).toBe(false);
        expect(unicodeCallCaptures(variant).filter(([name]) => name === 'function')[1]?.[1]).toBe(replacement);
      } finally {
        variant.delete();
      }
    }
  } finally {
    tree.delete();
    parser.delete();
  }
});

function unicodeCallCaptures(parsed: Tree): [string, string, number, number][] {
  return collectCaptures(parsed.rootNode, (node, emit) => {
    if (node.type !== 'expression_statement') return;
    for (const call of childrenOfType(node, 'call_expression')) {
      const fn = fieldChild(call, 'function', 'identifier');
      const args = fieldChild(call, 'arguments', 'argument_list');
      if (fn && args) {
        emit('function', fn);
        emit('arguments', args);
      }
    }
  }).map(({ name, node }) => [name, node.text, node.startIndex, node.endIndex]);
}

// The CLI reads UTF-8, so only a parse of a JavaScript string measures the columns in UTF-16.
test('tells split declarations from bare macro lines by their indentation', () => {
  const parser = new Parser().setLanguage(language);
  const tree = parser.parse(`void f() {
  DWORD_PTR
    style = extended;
  BOOL
    first, second;
  DWORD
    *pointer = address;
  UPDATE_LOCK
  style = extended;
}
`)!;
  try {
    expect(tree.rootNode.descendantsOfType('compound_statement')[0]?.namedChildren.map((node) => node?.type)).toEqual([
      'declaration',
      'declaration',
      'declaration',
      'identifier',
      'expression_statement',
    ]);
  } finally {
    tree.delete();
    parser.delete();
  }
});
