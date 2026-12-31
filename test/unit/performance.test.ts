import { Buffer } from 'node:buffer';

import { Parser, type Tree } from '@willbooster/web-tree-sitter';
import { expect, test } from 'vitest';

import { loadCurrentWasmBuild } from './wasmBuild.js';

await Parser.init();
const parser = new Parser();
parser.setLanguage(await loadCurrentWasmBuild());

test('recovers from an error on each line in linear time', { timeout: 60_000 }, () => {
  expectLinearParseTime('$ a\n'.repeat(2000), '$ a\n'.repeat(20_000), true);
});

test.each(['plain', 'conditional', 'null-directive'])(
  'parses %s bare-marker chains in linear time',
  { timeout: 60_000 },
  (context) => {
    const input = (count: number): string => {
      const body =
        (context === 'null-directive' ? 'marker\n#\n' : 'marker\n').repeat(count) +
        'template<class T, class U> class Channel {};\n';
      return (
        '#define marker\n' +
        (context === 'conditional' ? '#if defined(ACTIVE)\nmarker\n#include "marker.h"\n' + body + '#endif\n' : body)
      );
    };
    expectLinearParseTime(input(2000), input(20_000), false);
  }
);

test.each(['x', String.raw`\u00e9`])(
  'parses null directives and comments between a declaration type and its declarator %s in linear time',
  { timeout: 60_000 },
  (declarator) => {
    // The declarations before the gap keep the small input above the CPU timer's millisecond resolution on CI.
    const [short, long] = [2000, 20_000].map(
      (count) => `${'int y;\n'.repeat(count)}using T = int;\nT\n${'#\n// note\n'.repeat(count)}${declarator};\n`
    );
    expectLinearParseTime(short!, long!, false);
  }
);

test.each([
  ['statement expressions', 'A(({\n', '}));\n'],
  ['lambdas', 'a([&] {\n', '});\n'],
  ['blocks', 'A(x, {\n', '});\n'],
])('parses macro calls nested in %s in linear time', { timeout: 60_000 }, (_, open, close) => {
  const input = (count: number): string => `void f() {\n${open.repeat(count)}g();\n${close.repeat(count)}}\n`;
  expectLinearParseTime(input(1000), input(10_000), false);
});

test('parses conditional initializer branches in linear time', { timeout: 60_000 }, () => {
  const block = '{ int value =\n#if FEATURE\n1\n#else\n2\n#endif\n; }\n';
  const input = (count: number): string => `void conditional() {\n${block.repeat(count)}}`;
  expectLinearParseTime(input(500), input(5000), false);
});

test('walks fields of long initializer lists in approximately linear time', { timeout: 60_000 }, () => {
  expectLinearParseTime(initializerTable(1000), initializerTable(10_000), false, (tree) => {
    const cursor = tree.rootNode.descendantsOfType('initializer_list')[0]!.walk();
    try {
      if (!cursor.gotoFirstChild()) throw new Error('Expected a nonempty initializer');
      while (cursor.gotoNextSibling()) {
        if (cursor.currentFieldId) throw new Error('Unexpected field on a positional initializer');
      }
    } finally {
      cursor.delete();
    }
  });
});

function initializerTable(count: number): string {
  return `const int values[] = {${'0,'.repeat(count)}};`;
}

test('recovers from malformed nested initializer alternatives in linear time', { timeout: 60_000 }, () => {
  expectLinearParseTime(malformedInitializerAlternatives(500), malformedInitializerAlternatives(5000), true);
});

test.each(['empty', 'value'])(
  'parses deeply nested %s initializer groups in linear time',
  { timeout: 60_000 },
  (kind) => {
    expectLinearParseTime(nestedInitializerGroups(kind, 500), nestedInitializerGroups(kind, 5000), false);
  }
);

function nestedInitializerGroups(kind: string, count: number): string {
  return (
    'int value =\n#if A\n' +
    '#if E\n'.repeat(count) +
    (kind === 'value' ? '1\n' : '') +
    '#endif\n'.repeat(count) +
    '#else\n2\n#endif\n;'
  );
}

test.each(['elif', 'elifdef', 'elifndef'])(
  'recovers from invalid #%s initializer bodies in linear time',
  { timeout: 60_000 },
  (directive) => {
    const input = (count: number): string =>
      'int value =\n#if A\n1\n' + `#${directive} B\na b\n`.repeat(count) + '#endif\n;';
    expectLinearParseTime(input(500), input(5000), true);
  }
);

function malformedInitializerAlternatives(count: number): string {
  return 'int value =\n#if A\n1\n' + '#if E\n#else\n#elif F\n'.repeat(count) + '#endif\n'.repeat(count) + '#endif\n;';
}

function expectLinearParseTime(small: string, large: string, hasError: boolean, visit?: (tree: Tree) => void): void {
  const measure = (source: string, maxIterations = 1): number => parseCpuTime(source, hasError, maxIterations, visit);
  measure(large);
  const measureSmall = (): number => measure(small, 10);
  const throughputLimit = Buffer.byteLength(large) * 25;
  const samples: { smallMicros: number; largeMicros: number; limitMicros: number }[] = [];
  let previous = measureSmall();
  let passes = 0;
  // A single large parse can coincide with a brief CPU speedup.
  while (samples.length < 5 && passes < 2) {
    const largeMicros = measure(large);
    const next = measureSmall();
    // The faster neighbor keeps a lasting CPU speed change from inflating the growth limit.
    const smallMicros = Math.min(previous, next);
    const limitMicros = Math.min(smallMicros * 18, throughputLimit);
    samples.push({ smallMicros, largeMicros, limitMicros });
    if (largeMicros < limitMicros) passes++;
    previous = next;
  }
  expect(passes, JSON.stringify(samples)).toBe(2);
}

function parseCpuTime(
  source: string,
  expectedError: boolean,
  maxIterations: number,
  visit?: (tree: Tree) => void
): number {
  const trees: Tree[] = [];
  let elapsed = 0;
  // Exclude concurrent test workers and background Wasm compilation from the timings.
  const start = process.threadCpuUsage();
  do {
    const tree = parser.parse(source);
    if (!tree) throw new Error('The parser returned no tree');
    trees.push(tree);
    visit?.(tree);
    const { system, user } = process.threadCpuUsage(start);
    elapsed = system + user;
    // Linux can account for short parses in millisecond steps.
  } while (trees.length < maxIterations && elapsed < 20_000);
  for (const tree of trees) {
    expect(tree.rootNode.hasError).toBe(expectedError);
    tree.delete();
  }
  return elapsed / trees.length;
}
