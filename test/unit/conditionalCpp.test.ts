import fs from 'node:fs';

import { Parser } from '@willbooster/web-tree-sitter';
import { expect, test } from 'vitest';

import { fieldChild } from '../helpers/ast';
import { loadCurrentWasmBuild } from './wasmBuild';

await Parser.init();
const language = await loadCurrentWasmBuild();
const fixture = (name: string): string =>
  fs.readFileSync(new URL(`../fixtures/conditionalCpp/${name}`, import.meta.url), 'utf8');

test('keeps function boundaries when directives split a call or close an if body', () => {
  const parser = new Parser().setLanguage(language);
  try {
    for (const body of [
      `if (ready) {
  start();
#ifdef DETAIL
  log();
} else {}
#else
} else return;
#endif
use();
#ifdef DETAIL
if (done) { finish(); }
#endif`,
      `if (ready) {
#ifdef DETAIL
  log();
} else {
  start();
#endif
}
use();`,
      `if (ready) {
  if (active) {
#if A
    value = first(
#else
    value = second(
#endif
      a ? b : c);
  }
}
Item result = read();`,
    ]) {
      const first = `void load() {\n${body}\n}`;
      const next = 'void next() { run(); }';
      const tree = parser.parse(`${first}\n\n${next}`)!;
      try {
        expect(
          tree.rootNode.children.filter((node) => node.type === 'function_definition').map((node) => node.text)
        ).toEqual([first, next]);
      } finally {
        tree.delete();
      }
    }
  } finally {
    parser.delete();
  }
});

test('keeps the opening brace of an empty if block before a conditional else', () => {
  const parser = new Parser().setLanguage(language);
  const source = 'void f() { if (a) {\n#ifdef B\n} else if (b) { run();\n#endif\n} }';
  const tree = parser.parse(source)!;
  try {
    expect(tree.rootNode.hasError, tree.rootNode.toString()).toBe(false);
    const [statement] = tree.rootNode.descendantsOfType('if_statement');
    const block = statement!.childForFieldName('consequence')!;
    expect(block.children.map((child) => child.type)).toEqual(['{']);
  } finally {
    tree.delete();
    parser.delete();
  }
});

test('preserves physical guards and the scopes of their surrounding C++ constructs', () => {
  const parser = new Parser().setLanguage(language);
  const source = fixture('guardedFragments.cpp');
  const tree = parser.parse(source)!;
  try {
    expect(tree.rootNode.hasError, tree.rootNode.toString()).toBe(false);
    const guards = tree.rootNode.descendantsOfType('preproc_if');
    expect(guards.map((guard) => guard.parent?.type)).toEqual([
      'field_declaration_list',
      'alias_declaration',
      'template_argument_list',
      'argument_list',
    ]);
    expect(guards.map((guard) => guard.children.find((child) => child?.type === '#endif')?.startIndex)).toEqual(
      [...source.matchAll(/^#endif/gm)].map((match) => match.index)
    );
    expect(guards[0]?.nextNamedSibling?.text).toBe('int next;');
  } finally {
    tree.delete();
    parser.delete();
  }
});

test('preserves canonical C++ declarations after conditional annotation blocks', () => {
  const parser = new Parser().setLanguage(language);
  const cases: [string, string[]][] = [
    [
      'declarations.cppm',
      ['export module conditional_cpp;', 'namespace n { int z; }', 'using namespace n;', 'export int exported();'],
    ],
    ['implementation.cpp', ['module reserved_api;']],
    ['consumer.cpp', ['import reserved_api;']],
  ];
  try {
    for (const [file, expected] of cases) {
      const source = fixture(file);
      const tree = parser.parse(source)!;
      try {
        const declarations = tree.rootNode.descendantsOfType([
          'namespace_definition',
          'using_declaration',
          'export_declaration',
          'module_declaration',
          'import_declaration',
        ]);
        expect(
          declarations.map((node) => node.text),
          file
        ).toEqual(expected);
        for (const node of declarations) {
          expect(node.startIndex).toBe(source.indexOf(node.text));
          expect(node.endIndex).toBe(node.startIndex + node.text.length);
        }
        expect(tree.rootNode.descendantsOfType('function_definition').map((node) => node.type)).toHaveLength(
          file === 'declarations.cppm' ? 0 : 1
        );
      } finally {
        tree.delete();
      }
    }
  } finally {
    parser.delete();
  }
});

test('retains return types, templates, and contextual module/import type names', () => {
  const parser = new Parser().setLanguage(language);
  const cases: [string, string[][]][] = [
    [
      'returnTypes.cpp',
      [
        ['int', 'primitive()'],
        ['Alias', 'opaque()'],
        ['NS::Type', 'qualified()'],
        ['NS::Box<int>', 'templated()'],
        ['class Object', 'elaborated()'],
        ['typename T::Type', 'dependent()'],
        ['int', 'method()'],
        ['int', 'immediate()'],
      ],
    ],
    ['templateClass.cpp', [['class Object', 'object()']]],
    [
      'contextualTypes.cpp',
      [
        ['::module', 'moduleValue()'],
        ['::import', 'importValue()'],
      ],
    ],
  ];
  try {
    for (const [file, expected] of cases) {
      const source = fixture(file);
      const tree = parser.parse(source)!;
      try {
        const functions = tree.rootNode.descendantsOfType('function_definition');
        expect(
          functions.map((node) => ['type', 'declarator'].map((field) => node.childForFieldName(field)?.text)),
          file
        ).toEqual(expected);
        const parts = functions.flatMap((fn) => {
          const type = fieldChild(fn, 'type');
          const declarator = fieldChild(fn, 'declarator');
          const body = fieldChild(fn, 'body');
          return type && declarator && body ? [type, declarator, body] : [];
        });
        expect(parts).toHaveLength(expected.length * 3);
        for (const node of parts) {
          expect(source.slice(node.startIndex, node.endIndex)).toBe(node.text);
          expect(
            node.parent?.childForFieldName(
              node.type === 'compound_statement' ? 'body' : node.type === 'function_declarator' ? 'declarator' : 'type'
            )?.id
          ).toBe(node.id);
        }
        if (file === 'contextualTypes.cpp') {
          expect(
            tree.rootNode
              .descendantsOfType('field_declaration')
              .map((node) => ['type', 'declarator'].map((field) => node.childForFieldName(field)?.text))
          ).toEqual([
            ['module', 'value'],
            ['import', 'other'],
          ]);
        }
      } finally {
        tree.delete();
      }
    }
  } finally {
    parser.delete();
  }
});

test('captures namespace name ranges after a conditional marker', () => {
  const parser = new Parser().setLanguage(language);
  const original = fixture('declarations.cppm');
  const start = original.indexOf('namespace n') + 'namespace '.length;
  const tree = parser.parse(original.slice(0, start) + 'm' + original.slice(start + 1))!;
  try {
    const names = tree.rootNode
      .descendantsOfType('namespace_definition')
      .flatMap((node) => fieldChild(node, 'name') ?? []);
    expect(names.map((node) => [node.text, node.startIndex, node.endIndex])).toEqual([['m', start, start + 1]]);
  } finally {
    tree.delete();
    parser.delete();
  }
});

test('validates #ifdef, #elifdef, #else, and #endif line ends across comments, pragmas, UCNs, and markers', () => {
  const parser = new Parser().setLanguage(language);
  const valid = [
    '#ifdef /* c */ ENABLED /* c */\nATTR\n#endif\n_Pragma("once") int annotated();',
    '#ifdef _Pragma("once") E _Pragma("once")\nint x;\n#elifndef\v/* c */ \\u00e9 \\\n\nint y;\n#else /* m\nl */\nint z;\n#endif\f// end\n',
    '#ifdef _Pragma\\\n("once") E _Pragma(\\\n"once")\nint wrappedPragma;\n#elifdef _Pragma\\\n("once") F\nint wrappedElifdef;\n#endif\n',
    '#ifdef _Pragma\nint guardedByPragmaName;\n#endif\n',
  ];
  const invalid = [
    'void a() {\n#ifndef E /* m\nl */ int x;\n#endif\n}',
    'void b() {\n#ifdef _Pragma("once") E int x;\n#endif\n}',
    'void c() {\n#ifdef E _Pragma(\n"once")\nint x;\n#endif\n}',
    'void d() {\n#ifdef E\nint x;\n#else _Pragma(\n"once")\nint y;\n#endif\n}',
  ];
  try {
    for (const input of valid) {
      const tree = parser.parse(input)!;
      expect(tree.rootNode.hasError, `${input}\n${tree.rootNode.toString()}`).toBe(false);
      tree.delete();
    }
    for (const input of invalid) {
      const tree = parser.parse(input)!;
      expect(tree.rootNode.hasError, `${input}\n${tree.rootNode.toString()}`).toBe(true);
      tree.delete();
    }
    const spliced = parser.parse('#ifdef FOO\\\nBAR\nint spliced;\n#endif\n')!;
    expect(spliced.rootNode.hasError, spliced.rootNode.toString()).toBe(false);
    expect(spliced.rootNode.descendantsOfType('preproc_ifdef')[0]?.childForFieldName('name')?.text).toBe('FOO\\\nBAR');
    expect(spliced.rootNode.descendantsOfType('macro_specifier')).toHaveLength(0);
    spliced.delete();
    const withHeaderPragma = parser.parse('#ifdef FOO _Pragma("once")\nATTR\n#endif\nint f();\n')!;
    expect(withHeaderPragma.rootNode.namedChildren.map((node) => node.type)).toEqual(['preproc_ifdef', 'declaration']);
    withHeaderPragma.delete();
  } finally {
    parser.delete();
  }
});

test('keeps declarations inside nested handler guards at their physical scope', () => {
  const parser = new Parser().setLanguage(language);
  try {
    for (const nested of ['catch (float) {}', '#define C 1']) {
      const branch = `#if A
#pragma message("nested handlers")
#if B
${nested}
#endif
catch (double) {}
int next = 0;
#endif`;
      const tree = parser.parse(`void read() {
try {} catch (int) {}
${branch}
int after = 1;
}`)!;
      try {
        expect(tree.rootNode.hasError, tree.rootNode.toString()).toBe(false);
        const [outer, inner] = tree.rootNode.descendantsOfType('preproc_if');
        expect(outer?.text).toBe(branch);
        expect(inner?.text).toBe(`#if B\n${nested}\n#endif`);
        expect(outer?.lastNamedChild?.text).toBe('int next = 0;');
        expect(outer?.nextNamedSibling?.text).toBe('int after = 1;');
      } finally {
        tree.delete();
      }
    }
  } finally {
    parser.delete();
  }
});
