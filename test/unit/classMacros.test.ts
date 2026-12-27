import fs from 'node:fs';

import { type Node, Parser } from '@willbooster/web-tree-sitter';
import { expect, test } from 'vitest';

import { childrenOfType, fieldChild, fieldChildren } from '../helpers/ast';
import { loadCurrentWasmBuild } from './wasmBuild';

await Parser.init();
const language = await loadCurrentWasmBuild();
const source = fs.readFileSync(new URL('../fixtures/classMacros.cpp', import.meta.url), 'utf8');

test('preserves macro class definitions and ordinary declarators', () => {
  const parser = new Parser().setLanguage(language);
  const tree = parser.parse(source)!;
  try {
    expect(tree.rootNode.hasError, tree.rootNode.toString()).toBe(false);
    expect(
      tree.rootNode
        .descendantsOfType(['class_specifier', 'struct_specifier', 'union_specifier'])
        .filter((node) => node.childForFieldName('body'))
        .map((node) => node.childForFieldName('name')?.text)
    ).toEqual(['Base', 'Derived', 'Plain', 'Payload', 'Value', 'Type', 'Member']);
    expect(
      tree.rootNode.descendantsOfType('init_declarator').map((node) => node.childForFieldName('declarator')?.text)
    ).toEqual(['object', 'copied']);
    expect(
      tree.rootNode.descendantsOfType('function_definition').map((node) => {
        const declarator = node.childForFieldName('declarator')!;
        return declarator.type === 'identifier' ? declarator.text : declarator.descendantsOfType('identifier')[0]?.text;
      })
    ).toEqual([
      'parenthesized',
      'nested',
      'returnPointer',
      'returnReference',
      'returnArrayPointer',
      'memberPointer',
      'PRIMITIVE_FUNCTION',
      'USER_FUNCTION',
      'ELABORATED_FUNCTION',
      'ordinaryFunction',
      'ordinaryElaboratedFunction',
    ]);
    const renamed = parser.parse(source.replace('Derived', 'Renamed'))!;
    try {
      expect(renamed.rootNode.hasError, renamed.rootNode.toString()).toBe(false);
    } finally {
      renamed.delete();
    }
  } finally {
    tree.delete();
    parser.delete();
  }
});

test('keeps access specifiers and the annotated constructor in the exported class', () => {
  const input = `class LIB_API Visitor {
public:
  API
  virtual ~Visitor();
protected:
  API
  Visitor();
  API
  void visit(GRAPH_NS::Item& item, int& result);
};`;
  const parser = new Parser().setLanguage(language);
  const tree = parser.parse(input)!;
  try {
    expect(tree.rootNode.hasError, tree.rootNode.toString()).toBe(false);
    const [visitor] = childrenOfType(tree.rootNode, 'class_specifier');
    expect(fieldChild(visitor, 'name')?.text).toBe('Visitor');
    const body = fieldChild(visitor, 'body', 'field_declaration_list');
    expect(childrenOfType(body, 'access_specifier').map((node) => node.text)).toEqual(['public', 'protected']);
    expect(body?.namedChildren.map((node) => node.text)).toContain('API\n  Visitor();');
  } finally {
    tree.delete();
    parser.delete();
  }
});

test('keeps a long list of exported methods in a class body', () => {
  const methods = Array.from({ length: 256 }, (_, i) => `API const Row& row${i}() const;`);
  const parser = new Parser().setLanguage(language);
  const tree = parser.parse(`class LIB_API Matrix { public:\n${methods.join('\n')}\n};`)!;
  try {
    const [matrix] = childrenOfType(tree.rootNode, 'class_specifier');
    const body = fieldChild(matrix, 'body', 'field_declaration_list');
    expect(childrenOfType(body, 'field_declaration')).toHaveLength(methods.length);
  } finally {
    tree.delete();
    parser.delete();
  }
});

test('retains macro function fields and ranges with changed bodies', () => {
  const parser = new Parser().setLanguage(language);
  const tree = parser.parse(source)!;
  try {
    expect(tree.rootNode.hasError, tree.rootNode.toString()).toBe(false);
    const functions = macroFunctions(tree.rootNode);
    expect(
      functions.map((node) => ['type', 'declarator', 'body'].map((field) => node.childForFieldName(field)?.text))
    ).toEqual([
      ['int', 'PRIMITIVE_FUNCTION', '{ return 1; }'],
      ['Type', 'USER_FUNCTION', '{ return Type{}; }'],
      ['class Type', 'ELABORATED_FUNCTION', '{ return Type{}; }'],
    ]);
    for (const node of functions) {
      const type = node.childForFieldName('type')!;
      const declarator = node.childForFieldName('declarator')!;
      const body = node.childForFieldName('body')!;
      const start = source.indexOf(`${type.text} ${declarator.text} ${body.text}`);
      expect(node.startIndex).toBe(start);
      expect(declarator.startIndex).toBe(start + type.text.length + 1);
      expect(declarator.endIndex).toBe(declarator.startIndex + declarator.text.length);
      expect(body.startIndex).toBe(declarator.endIndex + 1);
      expect(node.endIndex).toBe(body.startIndex + body.text.length);
    }
    const changed = parser.parse(source.replace('return 1;', 'return 2;'))!;
    try {
      expect(changed.rootNode.hasError, changed.rootNode.toString()).toBe(false);
      expect(
        macroFunctions(changed.rootNode).map((node) => fieldChild(node, 'body', 'compound_statement')?.text)
      ).toEqual(['{ return 2; }', '{ return Type{}; }', '{ return Type{}; }']);
    } finally {
      changed.delete();
    }
  } finally {
    tree.delete();
    parser.delete();
  }
});

test('retains nested template argument types inside function bodies', () => {
  const nestedSource = fs.readFileSync(new URL('../fixtures/nestedTemplateStatements.cpp', import.meta.url), 'utf8');
  const parser = new Parser().setLanguage(language);
  const tree = parser.parse(nestedSource)!;
  try {
    expect(tree.rootNode.hasError, tree.rootNode.toString()).toBe(false);
    const nested = tree.rootNode
      .descendantsOfType('template_argument_list')
      .flatMap((node) => childrenOfType(node, 'type_descriptor'))
      .flatMap(
        (descriptor) =>
          fieldChild(fieldChild(descriptor, 'type', 'qualified_identifier'), 'name', 'template_type') ?? []
      );
    expect(nested.map((node) => node.text)).toEqual([
      'vector<std::string>',
      'set<std::string>',
      'unordered_set<std::string>',
      'bar<baz::qux>',
    ]);
  } finally {
    tree.delete();
    parser.delete();
  }
});

test('keeps nonempty elaborated-type variable initializers as declarations', () => {
  const input = fs.readFileSync(new URL('../fixtures/elaboratedInitializers.cpp', import.meta.url), 'utf8');
  const parser = new Parser().setLanguage(language);
  const tree = parser.parse(input)!;
  try {
    expect(tree.rootNode.hasError, tree.rootNode.toString()).toBe(false);
    const variables = tree.rootNode
      .descendantsOfType('declaration')
      .filter((node) => Boolean(fieldChild(node, 'type', 'class_specifier')))
      .flatMap((node) => fieldChildren(node, 'declarator', 'init_declarator'))
      .filter((init) => Boolean(fieldChild(init, 'value', 'initializer_list')))
      .flatMap((init) => fieldChild(init, 'declarator', 'identifier') ?? []);
    expect(variables.map((node) => node.text)).toEqual([
      'object',
      'defaultItem',
      'designated',
      'nested',
      'invoked',
      'parenthesized',
      'innerDesignated',
      'copied',
      'empty',
    ]);
    expect(tree.rootNode.descendantsOfType('class_specifier').some((node) => node.childForFieldName('body'))).toBe(
      false
    );
  } finally {
    tree.delete();
    parser.delete();
  }
});

test('retains nested template expression types and ranges inside function bodies', () => {
  const input = fs.readFileSync(new URL('../fixtures/nestedTemplateExpressions.cpp', import.meta.url), 'utf8');
  const first = 'std::cout << std::is_same<Plain, A<Nested<C>>>::value;';
  const second = 'std::cout << std::is_same<ns::A<std::vector<std::uint8_t>>, Plain>::value;';
  const parser = new Parser().setLanguage(language);
  try {
    for (const [removed, expected] of [
      [second, ['A<Nested<C>>', 'Nested<C>']],
      [first, ['A<std::vector<std::uint8_t>>']],
    ] as const) {
      const current = input.replace(removed, '');
      const tree = parser.parse(current)!;
      try {
        expect(tree.rootNode.hasError, tree.rootNode.toString()).toBe(false);
        expect(tree.rootNode.descendantsOfType('binary_expression')).toHaveLength(1);
        expect(tree.rootNode.descendantsOfType('comma_expression')).toHaveLength(0);
        const nested = nestedTemplateTypes(tree.rootNode);
        expect(nested.map((node) => node.text)).toEqual(expect.arrayContaining([...expected]));
        for (const node of nested) {
          const start = current.indexOf(node.text, current.indexOf('int main()'));
          expect(node.startIndex).toBe(start);
          expect(node.endIndex).toBe(start + node.text.length);
        }
      } finally {
        tree.delete();
      }
    }
  } finally {
    parser.delete();
  }
});

test.each(['std::string_view', 'std::pmr::string'])(
  'preserves braced arguments after nested qualified templates with %s',
  (type) => {
    const input = fs
      .readFileSync(new URL('../fixtures/nestedTemplateInitializers.cpp', import.meta.url), 'utf8')
      .replace('std::string_view', type);
    const parser = new Parser().setLanguage(language);
    const tree = parser.parse(input)!;
    try {
      expect(tree.rootNode.hasError, tree.rootNode.toString()).toBe(false);
      const call = tree.rootNode.descendantsOfType('call_expression')[0]!;
      expect(call.childForFieldName('function')?.childForFieldName('name')?.childForFieldName('name')?.text).toBe(
        'to_array'
      );
      const argumentsNode = call.childForFieldName('arguments')!;
      expect(argumentsNode.namedChildren.map((node) => node.type)).toEqual(['initializer_list']);
      expect(argumentsNode.namedChildren[0]!.namedChildren.map((node) => node.text)).toEqual([
        '{1, {"first"}}',
        '{2, {"second"}}',
        '{3, {"third"}}',
      ]);
      expect(tree.rootNode.descendantsOfType('compound_literal_expression')).toHaveLength(0);
      const scopedType = tree.rootNode.descendantsOfType('type_descriptor').find((node) => node.text === type)!;
      expect(scopedType.childForFieldName('type')?.type).toBe('qualified_identifier');
      expect(scopedType.childForFieldName('type')?.text).toBe(type);
    } finally {
      tree.delete();
      parser.delete();
    }
  }
);

function macroFunctions(root: Node): Node[] {
  return root
    .descendantsOfType('function_definition')
    .filter(
      (node) =>
        Boolean(fieldChild(node, 'type')) &&
        Boolean(fieldChild(node, 'declarator', 'identifier')) &&
        Boolean(fieldChild(node, 'body', 'compound_statement'))
    );
}

function nestedTemplateTypes(root: Node): Node[] {
  return root
    .descendantsOfType('template_argument_list')
    .flatMap((node) => childrenOfType(node, 'type_descriptor'))
    .flatMap(
      (descriptor) =>
        fieldChild(descriptor, 'type', 'template_type') ??
        fieldChild(fieldChild(descriptor, 'type', 'qualified_identifier'), 'name', 'template_type') ??
        []
    );
}
