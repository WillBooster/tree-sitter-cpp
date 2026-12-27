import { Buffer } from 'node:buffer';

import { Parser, type Tree } from '@willbooster/web-tree-sitter';
import { expect, test } from 'vitest';

import { loadCurrentWasmBuild } from './wasmBuild.js';

await Parser.init();
const parser = new Parser();
parser.setLanguage(await loadCurrentWasmBuild());

// Consumers parse files being edited, so recovering from many errors must stay linear: ten times the lines take about
// ten times as long, against a hundred times for quadratic recovery. The ratio catches a cost that grows faster than
// the input even on a slow CI runner; it would pass a uniformly slower parser, so a throughput bound also limits
// CPU time to 25 microseconds per input byte: two seconds for the original 80 KB control.
// The parses are timed in the CPU time of their thread: wall-clock time is inflated unevenly by the test files running alongside, and the process's
// CPU time also counts the engine's background threads, which compile the Wasm build and collect garbage during the
// parses. 2,000 and 20,000 lines measured after warm-up parses and in alternation, each keeping its fastest run, give
// 10 to 13 locally; 18 leaves a margin over that and fails for growth faster than about n^1.25.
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
  expectLinearParseTime(input(2000), input(20_000), false);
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
  expectLinearParseTime(malformedInitializerAlternatives(2000), malformedInitializerAlternatives(20_000), true);
});

test.each(['empty', 'value'])(
  'parses deeply nested %s initializer groups in linear time',
  { timeout: 60_000 },
  (kind) => {
    expectLinearParseTime(nestedInitializerGroups(kind, 2000), nestedInitializerGroups(kind, 20_000), false);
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
    expectLinearParseTime(input(2000), input(20_000), true);
  }
);

function malformedInitializerAlternatives(count: number): string {
  return 'int value =\n#if A\n1\n' + '#if E\n#else\n#elif F\n'.repeat(count) + '#endif\n'.repeat(count) + '#endif\n;';
}

function expectLinearParseTime(small: string, large: string, hasError: boolean, visit?: (tree: Tree) => void): void {
  const measure = (source: string, iterations = 1): number => parseCpuTime(source, hasError, iterations, visit);
  measure(large);
  measure(large);
  let smallFastest = Infinity;
  let largeFastest = Infinity;
  for (let run = 0; run < 5; run++) {
    // Batch the short parses so Linux CPU timer granularity does not distort their average.
    smallFastest = Math.min(smallFastest, measure(small, 10));
    largeFastest = Math.min(largeFastest, measure(large));
  }
  const largeBytes = Buffer.byteLength(large);
  const timings = `small=${smallFastest}us large=${largeFastest}us, bytes=${Buffer.byteLength(small)}/${largeBytes}`;
  expect(largeFastest / smallFastest, timings).toBeLessThan(18);
  expect(largeFastest, timings).toBeLessThan(largeBytes * 25);
}

function parseCpuTime(
  source: string,
  expectedError: boolean,
  iterations: number,
  visit?: (tree: Tree) => void
): number {
  const trees: Tree[] = [];
  const start = process.threadCpuUsage();
  for (let i = 0; i < iterations; i++) {
    const tree = parser.parse(source);
    if (!tree) throw new Error('The parser returned no tree');
    trees.push(tree);
    visit?.(tree);
  }
  const { system, user } = process.threadCpuUsage(start);
  for (const tree of trees) {
    expect(tree.rootNode.hasError).toBe(expectedError);
    tree.delete();
  }
  return (system + user) / iterations;
}
