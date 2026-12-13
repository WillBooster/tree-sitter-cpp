/// <reference types="vite/client" />
import { Language, Parser } from '@willbooster/web-tree-sitter';
import runtimeUrl from '@willbooster/web-tree-sitter/web-tree-sitter.wasm?url';
import { expect, test } from 'vitest';

import init, { project } from '../../../configuration/index.js';
import configurationUrl from '../../../configuration/index_bg.wasm?url';
import cppUrl from '../../../tree-sitter-cpp.wasm?url';

test('parses in a browser, fetching the Wasm files over HTTP', async () => {
  await Parser.init({ locateFile: () => runtimeUrl });
  const parser = new Parser();
  parser.setLanguage(await Language.load(cppUrl));
  expect(parser.parse('class A {};')?.rootNode.toString()).toBe(
    '(translation_unit (class_specifier name: (type_identifier) body: (field_declaration_list)))'
  );
});

test('selects a C++ build in a browser, mapping parser indices to original bytes', async () => {
  await Parser.init({ locateFile: () => runtimeUrl });
  const parser = new Parser();
  parser.setLanguage(await Language.load(cppUrl));
  await init({ module_or_path: configurationUrl });
  const comment = '// \uD800 and \uDFFF';
  const source =
    '#if __cplusplus < 201703L or not defined(DEBUG)\r\nclass 💡 {};\r\n#else\r\nclass Café {};\r\n#endif\r\n' +
    comment;
  const written = project(source);
  expect(written.code).toBe(source);
  expect(written.excluded).toBeUndefined();
  expect(written.branches).toHaveLength(0);
  expect(written.byteOffsets[source.length]).toBe(new TextEncoder().encode(source).length);
  const build = project(source, ['__cplusplus=202002L', 'DEBUG']);
  expect(build.source).toBe(source);
  expect(build.code.endsWith(comment)).toBe(true);
  expect(build.branches.map((branch) => branch.active)).toEqual([false, true]);
  expect(build.branches[0]!.condition).toEqual({ start: 4, end: 47 });
  expect(build.branches[1]!.condition).toBeUndefined();
  expect(build.externalSymbols).toEqual(['DEBUG', '__cplusplus']);
  expect(project('#if \\\n0\n#endif\n', []).code).toBe('     \n \n      \n');
  const tree = parser.parse(build.code)!;
  try {
    expect(tree.rootNode.hasError).toBe(false);
    const name = tree.rootNode.descendantsOfType('class_specifier')[0]!.childForFieldName('name')!;
    const bytes = new TextEncoder().encode(source);
    const span = bytes.subarray(build.byteOffsets[name.startIndex], build.byteOffsets[name.endIndex]);
    expect(new TextDecoder().decode(span)).toBe('Café');
    expect(build.lineStarts[name.startPosition.row]).toBe(build.branches[1]?.body.start);
  } finally {
    tree.delete();
    parser.delete();
  }
});
