/**
 * @file C++ grammar for tree-sitter
 * @author Max Brunsfeld <maxbrunsfeld@gmail.com>
 * @author Amaan Qureshi <amaanq12@gmail.com>
 * @author John Drouhard <john@drouhard.dev>
 * @author Pablo Hugen <pabloashugen@protonmail.com>
 * @license MIT
 */

// @ts-check

/** @import {GrammarSymbols, Rule, RuleOrLiteral, SymbolRule} from '@willbooster/web-tree-sitter/dsl' */

// The CLI injects the DSL before loading this CommonJS grammar.
const { grammar, alias, blank, choice, field, optional, prec, repeat, repeat1, seq, sym, token } =
  /** @type {typeof globalThis & import('@willbooster/web-tree-sitter/dsl').DSL} */ (globalThis);

// oxlint-disable-next-line unicorn/prefer-module -- This package is CommonJS, so tree-sitter loads grammar.js as CommonJS.
const C = require('@willbooster/tree-sitter-c/grammar');

const PREC = Object.assign(C.PREC, {
  LAMBDA: 18,
  NEW: C.PREC.CALL + 1,
  // Binds looser than casts and tighter than the multiplicative operators; casts are left-associative so that
  // `(T)a.*b` groups as `((T)a).*b`.
  POINTER_TO_MEMBER: C.PREC.CAST,
  // Where a declaration or type-id reading is certain, outranks the calls (+1 each) that the expression reading of the
  // same tokens adds, however many appear in practice: one in `int(x);` and `^^int()`, two in `int(x)[f()];`.
  CERTAIN_DECLARATION: 10,
  // A function declarator with parentheses outranks a direct initialization of the same tokens, as in
  // `int (*p)(f(y()));`, however many calls (+1 each) its argument holds in practice, unless a parameter starts with an
  // expression keyword (see `expression_keyword_parameter`).
  FUNCTION_OVER_DIRECT_INITIALIZATION: 10,
  // Outranks the function reading of `Foo* p(nullptr);` and its expression reading `Foo * p(nullptr)`.
  KEYWORD_ARGUMENT_INITIALIZATION: 10,
  // Loses to every function reading, even of `T* begin(T (&a)[N]);` whose parameter is parenthesized, and to the
  // expression reading of `Foo* p(1);`.
  POINTER_ARGUMENT_INITIALIZATION: -100,
  // Loses to any reading without such a parameter, the last-resort pointer initialization included.
  EXPRESSION_KEYWORD_PARAMETER: -1000,
  STRUCTURED_BINDING: -1,
  THREE_WAY: C.PREC.RELATIONAL + 1,
});

/** @type {[string, number][]} */
const ALTERNATIVE_BINARY_OPERATORS = [
  ['or', PREC.LOGICAL_OR],
  ['and', PREC.LOGICAL_AND],
  ['bitor', PREC.INCLUSIVE_OR],
  ['xor', PREC.EXCLUSIVE_OR],
  ['bitand', PREC.BITWISE_AND],
  ['not_eq', PREC.EQUAL],
];

const FOLD_OPERATORS = [
  '+',
  '-',
  '*',
  '/',
  '%',
  '^',
  '&',
  '|',
  '=',
  '<',
  '>',
  '<<',
  '>>',
  '+=',
  '-=',
  '*=',
  '/=',
  '%=',
  '^=',
  '&=',
  '|=',
  '>>=',
  '<<=',
  '==',
  '!=',
  '<=',
  '>=',
  '&&',
  '||',
  ',',
  '.*',
  '->*',
  'or',
  'and',
  'bitor',
  'xor',
  'bitand',
  'not_eq',
];

const ASSIGNMENT_OPERATORS = [
  '=',
  '*=',
  '/=',
  '%=',
  '+=',
  '-=',
  '<<=',
  '>>=',
  '&=',
  '^=',
  '|=',
  'and_eq',
  'or_eq',
  'xor_eq',
];

const LVALUE_REFERENCE_OPERATORS = ['&', 'bitand'];
const REFERENCE_OPERATORS = [...LVALUE_REFERENCE_OPERATORS, '&&', 'and'];

const CONTEXTUAL_IDENTIFIER_NAMES = ['pre', 'post', 'typeof', 'typeof_unqual', '__typeof_unqual', '__typeof_unqual__'];
const VA_ARG_CONTEXTUAL_IDENTIFIER_NAMES = [
  ...CONTEXTUAL_IDENTIFIER_NAMES.slice(0, 2),
  'va_arg',
  '__builtin_va_arg',
  ...CONTEXTUAL_IDENTIFIER_NAMES.slice(2),
];

const BUILTIN_TYPE_KEYWORDS = [
  'bool',
  'char',
  'char8_t',
  'char16_t',
  'char32_t',
  'wchar_t',
  'int',
  'float',
  'double',
  'void',
];

const preprocIf = cppPreprocIf;
const preprocessor = C.preprocessor;

// oxlint-disable-next-line unicorn/prefer-module -- This package is CommonJS, so tree-sitter loads grammar.js as CommonJS.
module.exports = C.assertMacroCaseIdentifierSpellsNoKeyword(
  grammar(C, {
    name: 'cpp',

    externals: (_, original) => [
      sym('raw_string_delimiter'),
      sym('raw_string_content'),
      sym('_pack_index_operator'),
      sym('_template_close'),
      sym('_split_template_close'),
      ...original,
      sym('_macro_call_end'),
      sym('_macro_identifier_end'),
      sym('_empty_initializer_start'),
      sym('_declarator_macro_name'),
    ],

    conflicts: ($, original) => [
      [
        sym('preproc_elifdef_in_if_block'),
        sym('_guarded_elifdef_ordinary_in_if_block'),
        sym('_guarded_elifdef_ordinary_in_if_block_complete'),
        sym('_guarded_elifdef_consteval_in_if_block'),
        sym('_guarded_elifdef_do_ordinary_in_if_block'),
        sym('_guarded_elifdef_do_consteval_in_if_block'),
      ],
      [
        sym('preproc_else_in_if_block'),
        sym('_guarded_else_ordinary_in_if_block'),
        sym('_guarded_else_consteval_in_if_block'),
        sym('_guarded_else_do_ordinary_in_if_block'),
        sym('_guarded_else_do_consteval_in_if_block'),
      ],
      [
        sym('preproc_ifdef_in_if_block'),
        sym('_guarded_ifdef_ordinary_in_if_block'),
        sym('_guarded_ifdef_consteval_in_if_block'),
        sym('_guarded_ifdef_do_ordinary_in_if_block'),
        sym('_guarded_ifdef_do_consteval_in_if_block'),
      ],
      [
        sym('preproc_if_in_if_block'),
        sym('_guarded_if_ordinary_in_if_block'),
        sym('_guarded_if_consteval_in_if_block'),
        sym('_guarded_if_do_ordinary_in_if_block'),
        sym('_guarded_if_do_consteval_in_if_block'),
      ],
      [
        sym('_declaration_modifiers'),
        sym('_statement_declaration_modifiers'),
        sym('attributed_statement'),
        sym('_single_case_statement'),
        sym('_single_attributed_statement'),
        sym('case_statement'),
        sym('using_declaration'),
      ],
      [
        sym('_declaration_modifiers'),
        sym('attributed_statement'),
        sym('_single_case_statement'),
        sym('_single_attributed_statement'),
        sym('case_statement'),
        sym('using_declaration'),
      ],
      [
        sym('_declaration_modifiers'),
        sym('_statement_declaration_modifiers'),
        sym('_case_body_attributed_statement'),
        sym('_case_label_attributes'),
        sym('_guarded_attributed_statement_do_ordinary'),
        sym('_guarded_attributed_statement_do_consteval'),
        sym('_guarded_attributed_statement_ordinary'),
        sym('_guarded_attributed_statement_consteval'),
      ],
      [
        sym('_declaration_modifiers'),
        sym('_case_body_attributed_statement'),
        sym('_case_label_attributes'),
        sym('_guarded_attributed_statement_do_ordinary'),
        sym('_guarded_attributed_statement_do_consteval'),
        sym('_guarded_attributed_statement_ordinary'),
        sym('_guarded_attributed_statement_consteval'),
      ],
      [
        sym('_declaration_modifiers'),
        sym('_single_case_statement'),
        sym('_single_attributed_statement'),
        sym('_attributed_if_block'),
        sym('_guarded_attributed_statement_do_ordinary'),
        sym('_guarded_attributed_statement_do_consteval'),
        sym('using_declaration'),
        sym('_guarded_attributed_statement_ordinary'),
        sym('_guarded_attributed_statement_consteval'),
      ],
      [
        sym('_declaration_modifiers'),
        sym('attributed_statement'),
        sym('case_statement'),
        sym('_guarded_attributed_statement_do_ordinary'),
        sym('_guarded_attributed_statement_do_consteval'),
        sym('_guarded_attributed_statement_ordinary'),
        sym('_guarded_attributed_statement_consteval'),
      ],
      [
        sym('_macro_declaration_specifiers'),
        sym('_declaration_modifiers'),
        sym('attributed_statement'),
        sym('case_statement'),
        sym('_guarded_attributed_statement_do_ordinary'),
        sym('_guarded_attributed_statement_do_consteval'),
        sym('using_declaration'),
        sym('_guarded_attributed_statement_ordinary'),
        sym('_guarded_attributed_statement_consteval'),
      ],
      [
        sym('_declaration_modifiers'),
        sym('attributed_statement'),
        sym('case_statement'),
        sym('_guarded_attributed_statement_do_ordinary'),
        sym('_guarded_attributed_statement_do_consteval'),
        sym('using_declaration'),
        sym('_guarded_attributed_statement_ordinary'),
        sym('_guarded_attributed_statement_consteval'),
      ],
      [
        sym('_guarded_attributed_statement_do_ordinary'),
        sym('_guarded_attributed_statement_ordinary'),
        sym('_guarded_attributed_statement_consteval'),
      ],
      [
        sym('_guarded_alternative_do_ordinary'),
        sym('_guarded_alternative_ordinary'),
        sym('_guarded_alternative_consteval'),
      ],
      [
        sym('attributed_statement'),
        sym('case_statement'),
        sym('_guarded_attributed_statement_do_ordinary'),
        sym('_guarded_attributed_statement_ordinary'),
        sym('_guarded_attributed_statement_consteval'),
      ],
      [
        sym('_guarded_elif_ordinary_in_block_either'),
        sym('_guarded_elif_consteval_in_block_either'),
        sym('_guarded_elif_ordinary_single_either'),
      ],
      [
        sym('_guarded_elif_ordinary_in_block'),
        sym('_guarded_elif_consteval_in_block'),
        sym('_guarded_elif_ordinary_single'),
      ],
      [
        sym('_guarded_elif_ordinary_in_block_either'),
        sym('_guarded_elif_consteval_in_block_either'),
        sym('_guarded_elif_consteval_single_either'),
      ],
      [
        sym('_guarded_elif_ordinary_in_block'),
        sym('_guarded_elif_consteval_in_block'),
        sym('_guarded_elif_consteval_single'),
      ],
      [sym('_single_labeled_statement'), sym('_case_body_labeled_statement')],
      [sym('preproc_elif_in_single_case'), sym('preproc_elif_in_block')],
      [
        sym('preproc_elif_in_single_case'),
        sym('preproc_elif_in_block'),
        sym('_guarded_elif_ordinary_in_block_complete'),
        sym('_guarded_elif_ordinary_single_complete'),
      ],
      [sym('_guarded_if_ordinary_in_block'), sym('_guarded_if_ordinary_single')],
      [
        sym('_guarded_elifdef_ordinary_in_block_either'),
        sym('_guarded_elifdef_consteval_in_block_either'),
        sym('_guarded_elifdef_ordinary_single_either'),
      ],
      [
        sym('_guarded_elifdef_ordinary_in_block'),
        sym('_guarded_elifdef_consteval_in_block'),
        sym('_guarded_elifdef_ordinary_single'),
      ],
      [sym('_guarded_if_ordinary_in_block'), sym('_guarded_if_consteval_in_block'), sym('_guarded_if_ordinary_single')],
      [
        sym('_guarded_elifdef_ordinary_in_block_either'),
        sym('_guarded_elifdef_consteval_in_block_either'),
        sym('_guarded_elifdef_consteval_single_either'),
      ],
      [
        sym('_guarded_elifdef_ordinary_in_block'),
        sym('_guarded_elifdef_consteval_in_block'),
        sym('_guarded_elifdef_consteval_single'),
      ],
      [
        sym('_guarded_if_ordinary_in_block'),
        sym('_guarded_if_consteval_in_block'),
        sym('_guarded_if_consteval_single'),
      ],
      [
        sym('attributed_statement'),
        sym('case_statement'),
        sym('_guarded_attributed_statement_do_ordinary'),
        sym('using_declaration'),
        sym('_guarded_attributed_statement_ordinary'),
        sym('_guarded_attributed_statement_consteval'),
      ],
      [
        sym('case_statement'),
        sym('_guarded_case_statement_do_ordinary'),
        sym('_guarded_case_statement_ordinary'),
        sym('_guarded_case_statement_consteval'),
      ],
      [sym('_guarded_attributed_statement_do_ordinary')],
      [sym('comma_expression'), sym('_parenthesized_comma')],
      [sym('_single_attributed_body_statement'), sym('_case_body_unattributed_statement')],
      [sym('_single_attributed_statement'), sym('_case_body_unattributed_statement')],
      [sym('_guarded_ifdef_ordinary_in_block'), sym('_guarded_ifdef_ordinary_single')],
      [sym('preproc_elifdef_in_single_case'), sym('preproc_elifdef_in_block')],
      [
        sym('preproc_elifdef_in_single_case'),
        sym('preproc_elifdef_in_block'),
        sym('_guarded_elifdef_ordinary_in_block_complete'),
        sym('_guarded_elifdef_ordinary_single_complete'),
      ],
      [sym('preproc_if_in_single_case'), sym('preproc_if_in_block')],
      [
        sym('_guarded_ifdef_ordinary_in_block'),
        sym('_guarded_ifdef_consteval_in_block'),
        sym('_guarded_ifdef_ordinary_single'),
      ],
      [
        sym('_guarded_else_ordinary_in_block_either'),
        sym('_guarded_else_consteval_in_block_either'),
        sym('_guarded_else_ordinary_single_either'),
      ],
      [
        sym('_guarded_else_ordinary_in_block'),
        sym('_guarded_else_consteval_in_block'),
        sym('_guarded_else_ordinary_single'),
      ],
      [
        sym('_guarded_ifdef_ordinary_in_block'),
        sym('_guarded_ifdef_consteval_in_block'),
        sym('_guarded_ifdef_consteval_single'),
      ],
      [
        sym('_guarded_else_ordinary_in_block_either'),
        sym('_guarded_else_consteval_in_block_either'),
        sym('_guarded_else_consteval_single_either'),
      ],
      [
        sym('_guarded_else_ordinary_in_block'),
        sym('_guarded_else_consteval_in_block'),
        sym('_guarded_else_consteval_single'),
      ],
      [sym('_guarded_elif_consteval_in_block_either'), sym('_guarded_elif_consteval_single_either')],
      [
        sym('_guarded_elif_ordinary_in_block_either'),
        sym('_guarded_elif_consteval_in_block_either'),
        sym('_guarded_elif_ordinary_single_either'),
        sym('_guarded_elif_consteval_single_either'),
      ],
      [sym('_guarded_elif_consteval_in_block'), sym('_guarded_elif_consteval_single')],
      [
        sym('_guarded_elif_ordinary_in_block'),
        sym('_guarded_elif_consteval_in_block'),
        sym('_guarded_elif_ordinary_single'),
        sym('_guarded_elif_consteval_single'),
      ],
      [sym('_guarded_elifdef_do_ordinary_in_if_block_either'), sym('_guarded_elifdef_do_consteval_in_if_block_either')],
      [sym('_guarded_elif_do_ordinary_in_if_block_either'), sym('_guarded_elif_do_consteval_in_if_block_either')],
      [sym('_guarded_elifdef_do_ordinary_in_if_block'), sym('_guarded_elifdef_do_consteval_in_if_block')],
      [sym('_guarded_elif_do_ordinary_in_if_block'), sym('_guarded_elif_do_consteval_in_if_block')],
      [sym('_block_item'), sym('_initializer_nonconditional_directive')],
      [sym('_guarded_attributed_statement_do_ordinary'), sym('_guarded_attributed_statement_do_consteval')],
      [sym('_guarded_ifdef_do_ordinary_in_block_nested'), sym('_guarded_ifdef_do_consteval_in_block_nested')],
      [sym('_guarded_if_do_ordinary_in_block_nested'), sym('_guarded_if_do_consteval_in_block_nested')],
      [sym('_guarded_attributed_statement_ordinary')],
      [sym('parenthesized_expression'), sym('condition_clause')],
      [sym('_guard_in_block'), sym('_guard_single')],
      [sym('_type_definition_head'), sym('_statement_type_definition_head')],
      [sym('_single_non_case_statement'), sym('_case_body_unattributed_statement')],
      [sym('_single_statement'), sym('_case_body_unattributed_statement')],
      [sym('_single_case_body'), sym('_case_statement_item')],
      [sym('labeled_statement'), sym('_single_non_case_statement')],
      [sym('labeled_statement'), sym('_single_labeled_statement')],
      [
        sym('preproc_elif_in_single_case'),
        sym('_guarded_elif_ordinary_in_block_complete'),
        sym('_guarded_elif_ordinary_single_complete'),
      ],
      [sym('preproc_ifdef_in_single_case'), sym('preproc_ifdef_in_block')],
      [sym('preproc_else_in_single_case'), sym('preproc_else_in_block')],
      [sym('_guarded_elifdef_consteval_in_block_either'), sym('_guarded_elifdef_consteval_single_either')],
      [
        sym('_guarded_elifdef_ordinary_in_block_either'),
        sym('_guarded_elifdef_consteval_in_block_either'),
        sym('_guarded_elifdef_ordinary_single_either'),
        sym('_guarded_elifdef_consteval_single_either'),
      ],
      [sym('_guarded_elifdef_consteval_in_block'), sym('_guarded_elifdef_consteval_single')],
      [
        sym('_guarded_elifdef_ordinary_in_block'),
        sym('_guarded_elifdef_consteval_in_block'),
        sym('_guarded_elifdef_ordinary_single'),
        sym('_guarded_elifdef_consteval_single'),
      ],
      [
        sym('preproc_elif_in_block'),
        sym('_guarded_elif_ordinary_in_block_complete'),
        sym('_guarded_elif_ordinary_single_complete'),
      ],
      [sym('_guarded_if_consteval_in_block'), sym('_guarded_if_consteval_single')],
      [
        sym('_guarded_if_ordinary_in_block'),
        sym('_guarded_if_consteval_in_block'),
        sym('_guarded_if_ordinary_single'),
        sym('_guarded_if_consteval_single'),
      ],
      [sym('_guarded_ifdef_do_ordinary_in_if_block'), sym('_guarded_ifdef_do_consteval_in_if_block')],
      [sym('_guarded_else_do_ordinary_in_if_block_either'), sym('_guarded_else_do_consteval_in_if_block_either')],
      [sym('_guarded_else_do_ordinary_in_if_block'), sym('_guarded_else_do_consteval_in_if_block')],
      [sym('attributed_statement'), sym('case_statement'), sym('_guarded_attributed_statement_do_ordinary')],
      [sym('_guarded_expansion_statement_consteval'), sym('_guard_single')],
      [sym('_guarded_expansion_statement_ordinary'), sym('_guard_single')],
      [sym('_guarded_expansion_statement_do_consteval'), sym('_guard_single')],
      [sym('_guarded_expansion_statement_do_ordinary'), sym('_guard_single')],
      [
        sym('_guarded_attributed_statement_do_ordinary'),
        sym('_guarded_attributed_statement_do_consteval'),
        sym('_guarded_attributed_statement_ordinary'),
        sym('_guarded_attributed_statement_consteval'),
      ],
      [sym('_attributed_body_statement'), sym('_single_attributed_body_statement')],
      [sym('_attributed_body_statement'), sym('_single_attributed_statement')],
      [
        sym('_single_case_statement'),
        sym('case_statement'),
        sym('_guarded_case_statement_do_ordinary'),
        sym('_guarded_case_statement_do_consteval'),
      ],
      [
        sym('_single_case_statement'),
        sym('case_statement'),
        sym('_guarded_case_statement_do_ordinary'),
        sym('_guarded_case_statement_do_consteval'),
        sym('_guarded_case_statement_ordinary'),
        sym('_guarded_case_statement_consteval'),
      ],
      [sym('_single_case_statement'), sym('case_statement')],
      [
        sym('_declaration_modifiers'),
        sym('_statement_declaration_modifiers'),
        sym('_type_definition_head'),
        sym('_statement_type_definition_head'),
      ],
      [
        sym('preproc_elifdef_in_single_case'),
        sym('_guarded_elifdef_ordinary_in_block_complete'),
        sym('_guarded_elifdef_ordinary_single_complete'),
      ],
      [sym('_guarded_ifdef_consteval_in_block'), sym('_guarded_ifdef_consteval_single')],
      [sym('_guarded_else_consteval_in_block_either'), sym('_guarded_else_consteval_single_either')],
      [
        sym('_guarded_ifdef_ordinary_in_block'),
        sym('_guarded_ifdef_consteval_in_block'),
        sym('_guarded_ifdef_ordinary_single'),
        sym('_guarded_ifdef_consteval_single'),
      ],
      [
        sym('_guarded_else_ordinary_in_block_either'),
        sym('_guarded_else_consteval_in_block_either'),
        sym('_guarded_else_ordinary_single_either'),
        sym('_guarded_else_consteval_single_either'),
      ],
      [
        sym('preproc_elifdef_in_block'),
        sym('_guarded_elifdef_ordinary_in_block_complete'),
        sym('_guarded_elifdef_ordinary_single_complete'),
      ],
      [sym('_guarded_else_consteval_in_block'), sym('_guarded_else_consteval_single')],
      [
        sym('_guarded_else_ordinary_in_block'),
        sym('_guarded_else_consteval_in_block'),
        sym('_guarded_else_ordinary_single'),
        sym('_guarded_else_consteval_single'),
      ],
      [sym('_guarded_if_do_ordinary_in_if_block'), sym('_guarded_if_do_consteval_in_if_block')],
      [
        sym('attributed_statement'),
        sym('case_statement'),
        sym('_guarded_attributed_statement_do_ordinary'),
        sym('_guarded_attributed_statement_do_consteval'),
      ],
      [sym('_guarded_attributed_statement_ordinary'), sym('_guarded_attributed_statement_consteval')],
      [
        sym('_single_case_statement'),
        sym('_single_attributed_statement'),
        sym('_guarded_attributed_statement_ordinary'),
      ],
      [sym('_guarded_for_range_loop_consteval'), sym('_guard_single')],
      [sym('_guarded_for_range_loop_ordinary'), sym('_guard_single')],
      [sym('_guarded_for_range_loop_do_consteval'), sym('_guard_single')],
      [sym('_guarded_for_range_loop_do_ordinary'), sym('_guard_single')],
      [sym('_guarded_for_statement_consteval'), sym('_guard_single')],
      [sym('_guarded_for_statement_ordinary'), sym('_guard_single')],
      [sym('_guarded_for_statement_do_consteval'), sym('_guard_single')],
      [sym('_guarded_for_statement_do_ordinary'), sym('_guard_single')],
      [sym('_guarded_alternative_consteval'), sym('_guard_single')],
      [sym('_guarded_alternative_ordinary'), sym('_guard_single')],
      [sym('_guarded_alternative_do_consteval'), sym('_guard_single')],
      [sym('_guarded_alternative_do_ordinary'), sym('_guard_single')],
      [sym('_non_case_statement'), sym('_single_non_case_statement')],
      [
        sym('type_specifier'),
        sym('sized_type_specifier'),
        sym('_type_definition_head'),
        sym('_statement_type_definition_head'),
        sym('_built_in_declaration_specifiers'),
      ],
      [
        sym('type_specifier'),
        sym('_type_definition_head'),
        sym('_statement_type_definition_head'),
        sym('_built_in_declaration_specifiers'),
      ],
      [sym('type_specifier'), sym('_type_definition_head'), sym('_statement_type_definition_head')],
      [
        sym('_declaration_modifiers'),
        sym('_statement_declaration_modifiers'),
        sym('_statement_empty_declaration'),
        sym('_type_definition_head'),
        sym('_statement_type_definition_head'),
      ],
      [sym('_non_case_statement'), sym('_single_statement')],
      [
        sym('_declaration_modifiers'),
        sym('_statement_declaration_modifiers'),
        sym('_empty_declaration'),
        sym('_statement_empty_declaration'),
      ],
      [sym('_declaration_modifiers'), sym('_statement_declaration_modifiers'), sym('_statement_empty_declaration')],
      [
        sym('_declaration_modifiers'),
        sym('_statement_declaration_modifiers'),
        sym('attributed_statement'),
        sym('_single_case_statement'),
        sym('_single_attributed_statement'),
        sym('case_statement'),
        sym('_guarded_attributed_statement_do_ordinary'),
        sym('_guarded_attributed_statement_do_consteval'),
        sym('using_declaration'),
        sym('_guarded_attributed_statement_ordinary'),
        sym('_guarded_attributed_statement_consteval'),
      ],
      [
        sym('_declaration_modifiers'),
        sym('attributed_statement'),
        sym('_single_case_statement'),
        sym('_single_attributed_statement'),
        sym('case_statement'),
        sym('_guarded_attributed_statement_do_ordinary'),
        sym('_guarded_attributed_statement_do_consteval'),
        sym('using_declaration'),
        sym('_guarded_attributed_statement_ordinary'),
        sym('_guarded_attributed_statement_consteval'),
      ],
      [
        sym('type_qualifier'),
        sym('extension_expression'),
        sym('_type_definition_head'),
        sym('_statement_type_definition_head'),
      ],
      [sym('type_qualifier'), sym('_type_definition_head'), sym('_statement_type_definition_head')],
      [sym('_guarded_elif_ordinary_in_block_complete'), sym('_guarded_elif_ordinary_single_complete')],
      [
        sym('attributed_statement'),
        sym('case_statement'),
        sym('_guarded_attributed_statement_do_ordinary'),
        sym('using_declaration'),
      ],
      [sym('case_statement'), sym('_guarded_case_statement_do_ordinary')],
      [
        sym('attributed_statement'),
        sym('case_statement'),
        sym('using_declaration'),
        sym('_guarded_attributed_statement_ordinary'),
      ],
      [sym('case_statement'), sym('_guarded_case_statement_ordinary')],
      [sym('_guarded_elif_do_ordinary_in_block_either'), sym('_guarded_elif_do_consteval_in_block_either')],
      [
        sym('_guarded_alternative_do_ordinary'),
        sym('_guarded_alternative_do_consteval'),
        sym('_guarded_alternative_ordinary'),
        sym('_guarded_alternative_consteval'),
      ],
      [
        sym('attributed_statement'),
        sym('case_statement'),
        sym('_guarded_attributed_statement_do_ordinary'),
        sym('_guarded_attributed_statement_do_consteval'),
        sym('_guarded_attributed_statement_ordinary'),
        sym('_guarded_attributed_statement_consteval'),
      ],
      [sym('_guarded_elif_do_ordinary_in_block'), sym('_guarded_elif_do_consteval_in_block')],
      [sym('_guarded_elifdef_ordinary_in_block_complete'), sym('_guarded_elifdef_ordinary_single_complete')],
      [
        sym('attributed_statement'),
        sym('case_statement'),
        sym('_guarded_attributed_statement_do_ordinary'),
        sym('_guarded_attributed_statement_do_consteval'),
        sym('using_declaration'),
      ],
      [
        sym('attributed_statement'),
        sym('case_statement'),
        sym('using_declaration'),
        sym('_guarded_attributed_statement_ordinary'),
        sym('_guarded_attributed_statement_consteval'),
      ],
      [sym('case_statement'), sym('_guarded_case_statement_ordinary'), sym('_guarded_case_statement_consteval')],
      [sym('_guarded_elifdef_do_ordinary_in_block_either'), sym('_guarded_elifdef_do_consteval_in_block_either')],
      [
        sym('_single_case_statement'),
        sym('_single_attributed_statement'),
        sym('_guarded_attributed_statement_ordinary'),
        sym('_guarded_attributed_statement_consteval'),
      ],
      [sym('_guarded_while_statement_consteval'), sym('_guard_single')],
      [sym('_guarded_while_statement_ordinary'), sym('_guard_single')],
      [sym('_guarded_while_statement_do_consteval'), sym('_guard_single')],
      [sym('_guarded_while_statement_do_ordinary'), sym('_guard_single')],
      [sym('_guarded_case_statement_consteval'), sym('_guard_single')],
      [sym('_guarded_case_statement_ordinary'), sym('_guard_single')],
      [sym('_guarded_case_statement_do_consteval'), sym('_guard_single')],
      [sym('_guarded_case_statement_do_ordinary'), sym('_guard_single')],
      [sym('_guarded_switch_statement_consteval'), sym('_guard_single')],
      [sym('_guarded_switch_statement_ordinary'), sym('_guard_single')],
      [sym('_guarded_switch_statement_do_consteval'), sym('_guard_single')],
      [sym('_guarded_switch_statement_do_ordinary'), sym('_guard_single')],
      [sym('_guarded_if_statement_consteval'), sym('_guard_single')],
      [sym('_guarded_if_statement_ordinary'), sym('_guard_single')],
      [sym('_guarded_if_statement_do_consteval'), sym('_guard_single')],
      [sym('_guarded_if_statement_do_ordinary'), sym('_guard_single')],
      [sym('_guarded_labeled_statement_consteval'), sym('_guard_single')],
      [sym('_guarded_labeled_statement_ordinary'), sym('_guard_single')],
      [sym('_guarded_labeled_statement_do_consteval'), sym('_guard_single')],
      [sym('_guarded_labeled_statement_do_ordinary'), sym('_guard_single')],
      [sym('_guarded_elifdef_do_ordinary_in_block'), sym('_guarded_elifdef_do_consteval_in_block')],
      [sym('preproc_elif'), sym('_guarded_elif_ordinary_complete'), sym('_guarded_elif_ordinary_in_block_complete')],
      [sym('_guarded_if_do_ordinary_in_block'), sym('_guarded_if_do_consteval_in_block')],
      [
        sym('attributed_statement'),
        sym('case_statement'),
        sym('_guarded_attributed_statement_do_ordinary'),
        sym('_guarded_attributed_statement_do_consteval'),
        sym('using_declaration'),
        sym('_guarded_attributed_statement_ordinary'),
        sym('_guarded_attributed_statement_consteval'),
      ],
      [sym('_guarded_attributed_statement_consteval'), sym('_guard_single')],
      [sym('_guarded_attributed_statement_ordinary'), sym('_guard_single')],
      [sym('_guarded_attributed_statement_do_consteval'), sym('_guard_single')],
      [sym('_guarded_attributed_statement_do_ordinary'), sym('_guard_single')],
      [sym('_guarded_ifdef_do_ordinary_in_block'), sym('_guarded_ifdef_do_consteval_in_block')],
      [sym('_guarded_else_do_ordinary_in_block_either'), sym('_guarded_else_do_consteval_in_block_either')],
      [sym('_guarded_do_statement_do_consteval'), sym('_guard_single')],
      [sym('_guarded_do_statement_do_ordinary'), sym('_guard_single')],
      [sym('case_statement'), sym('_guarded_case_statement_do_ordinary'), sym('_guarded_case_statement_do_consteval')],
      [
        sym('case_statement'),
        sym('_guarded_case_statement_do_ordinary'),
        sym('_guarded_case_statement_do_consteval'),
        sym('_guarded_case_statement_ordinary'),
        sym('_guarded_case_statement_consteval'),
      ],
      [
        sym('preproc_elifdef'),
        sym('_guarded_elifdef_ordinary_complete'),
        sym('_guarded_elifdef_ordinary_in_block_complete'),
      ],
      [sym('_guarded_else_do_ordinary_in_block'), sym('_guarded_else_do_consteval_in_block')],
      [sym('_guarded_alternative_ordinary')],
      [sym('_guarded_alternative_ordinary'), sym('_guarded_alternative_consteval')],
      [sym('_declaration_modifiers'), sym('_guarded_if_statement_ordinary'), sym('_guarded_if_statement_consteval')],
      ...guardedConflicts(),
      [sym('conditional_if_statement'), sym('_guard_in_block')],
      [sym('_guard_in_block'), sym('_guard_in_if_block')],
      [$.macro_specifier, $.built_in_attributed_name],
      [$.attributed_declarator, $.built_in_attributed_name],
      [$._declarator, $.attributed_declarator, $.built_in_attributed_name],
      [$._type_name_specifier, $._sized_type_name, $.sized_type_specifier],
      [$._sized_type_name, $.sized_type_specifier],
      [$._sized_type_name, $.sized_type_specifier, $.expression],
      [$.macro_specifier, $._later_macro_call_expression],
      [$._later_macro_call_expression, $._macro_case_macro_specifier],
      [$._declarator, $.macro_specifier, $._later_macro_call_expression],
      [$._later_macro_call_expression, $._macro_case_macro_specifier, $._macro_case_unattributed_declarator],
      [$._declarator, $.macro_specifier, $._leading_macro_call_expression],
      [$._macro_case_attributed_declarator],
      [$._macro_case_parameter_declarator, $._macro_case_attributed_declarator],
      [$._macro_case_macro_specifier, $._macro_case_unattributed_declarator],
      [$.pointer_declarator, $._parameter_pointer_declarator],
      [$.pointer_declarator, $.abstract_pointer_declarator, $._parameter_pointer_declarator],
      [
        $.pointer_declarator,
        $._parameter_pointer_declarator,
        $._annotatable_variadic_pointer_declarator,
        $.variadic_pointer_declarator,
      ],
      [
        $.pointer_declarator,
        $.abstract_pointer_declarator,
        $._parameter_pointer_declarator,
        $._annotatable_variadic_pointer_declarator,
        $.variadic_pointer_declarator,
      ],
      [$.macro_specifier, $._parameter_declarator],
      [$._annotatable_variadic_pointer_declarator],
      [$.variadic_declarator, $._named_variadic_declarator],
      [
        $.pointer_declarator,
        $.abstract_pointer_declarator,
        $._annotatable_variadic_pointer_declarator,
        $.variadic_pointer_declarator,
      ],
      [$._type_definition_head, $.sized_type_specifier, $._built_in_declaration_specifiers],
      [$.sized_type_specifier, $._built_in_declaration_specifiers],
      [$._type_definition_head, $._built_in_declaration_specifiers],
      [
        $._type_definition_head,
        $._macro_declaration_specifiers,
        $.sized_type_specifier,
        $._built_in_declaration_specifiers,
      ],
      [$._type_definition_head, $._macro_declaration_specifiers, $._built_in_declaration_specifiers],
      [sym('preproc_elif'), sym('preproc_elif_in_block')],
      [sym('preproc_elifdef'), sym('preproc_elifdef_in_block')],
      [sym('preproc_if'), sym('preproc_if_in_block')],
      [sym('preproc_else'), sym('preproc_else_in_block')],
      [sym('preproc_ifdef'), sym('preproc_ifdef_in_block')],
      [$.declaration, $._statement_declaration],
      [$._sized_type_identifier, $._enum_base_clause],
      [$._non_pack_unnamed_parameter, $._non_pack_sized_type],
      [$._function_declaration_declarator, $._function_attributes_start],
      [$._statement_declaration_modifiers, $._declaration_specifiers],
      [
        $._declaration_modifiers,
        $._statement_declaration_modifiers,
        $._single_case_statement,
        $._single_attributed_statement,
      ],
      [$._initialized_declarator, $.condition_declaration],
      [$._non_pack_sized_type],
      [$._declaration_modifiers, $._non_pack_sized_type],
      [$.primitive_type, $._non_pack_unnamed_parameter, $._non_pack_sized_type],
      [
        $.pointer_declarator,
        $._initialized_pointer_declarator,
        $.argument_initialized_pointer_declarator,
        $.parenthesized_argument_initialized_pointer_declarator,
      ],
      [$._declarator, $.macro_specifier, $._argument_initialized_name],
      [$._type_name_specifier, $.template_type],
      [$._declaration_specifiers, $._empty_declaration, $._statement_empty_declaration],
      [$.statement, $._top_level_statement],
      [$._top_level_item, $._non_case_statement, $._top_level_statement],
      [$._non_case_statement, $._top_level_statement],
      [$._top_level_item, $._block_item],
      [$.sized_type_specifier, $._top_level_expression_statement, $.expression],
      [$._top_level_expression_statement, $.expression],
      [$.type_specifier, $._top_level_expression_statement, $.expression],
      [$._top_level_expression_statement, $.expression_statement],
      [$._declaration_specifiers, $._statement_declaration_specifiers],
      [$._type_definition_head, $._declaration_modifiers, $._statement_declaration_modifiers],
      [$._statement_type_definition_head, $.type_specifier, $.sized_type_specifier, $._built_in_declaration_specifiers],
      [$._statement_type_definition_head, $._declaration_modifiers, $._statement_declaration_modifiers],
      [$._declaration_modifiers, $._case_body_attributed_statement, $._case_label_attributes],
      [
        $._declaration_modifiers,
        $._statement_declaration_modifiers,
        $._case_body_attributed_statement,
        $._case_label_attributes,
      ],
      [$._type_definition_head, $._field_declaration_list_item],
      [$._type_definition_head, $._declaration_modifiers, $._field_declaration_list_item],
      [$._declarator, $.type_specifier, $.macro_specifier],
      [$._declaration_specifiers, $._statement_empty_declaration],
      [$._declaration_modifiers, $.attributed_statement, $.case_statement],
      [$._type_name_specifier, $.typeof_specifier],
      [$._type_definition_head, $._macro_declaration_specifiers, $._sized_bit_int_specifier],
      [$._conditional_function_specifiers],
      [$._type_name_specifier, $.call_expression, $.built_in_function_type_descriptor],
      [$._type_name_specifier, $.typeof_specifier, $.expression],
      [$._type_name_specifier, $.expression, $.va_arg_expression],
      [$._type_name_specifier, $.expression, $.template_type, $.template_function],
      [$._macro_declaration_specifiers],
      [$.type_specifier, $.sized_type_specifier, $._built_in_declaration_specifiers],
      [$._type_definition_head, $.type_specifier, $.sized_type_specifier, $._built_in_declaration_specifiers],
      [$._statement_type_definition_head, $.type_specifier, $._built_in_declaration_specifiers],
      [$._type_definition_head, $._declaration_modifiers, $._statement_empty_declaration],
      [$._declaration_modifiers, $._statement_declaration_modifiers],
      [$._declarator, $.attributed_declarator, $.type_specifier, $.expression, $.macro_specifier],
      [$._type_name_specifier, $.call_expression],
      [$._sized_type_name, $.expression, $.call_expression],
      [$._sized_type_name, $.expression],
      [$._declarator, $._type_name_specifier, $.typeof_specifier, $.expression],
      [$._declarator, $.attributed_declarator, $._type_name_specifier, $.expression],
      [$._declarator, $._type_name_specifier, $.expression],
      [$._declarator, $._type_name_specifier, $.expression, $.va_arg_expression],
      [$._declarator, $.attributed_declarator, $.expression, $.macro_specifier],
      [$._declarator, $.expression, $.macro_specifier],
      [
        $._type_definition_head,
        $._macro_declaration_specifiers,
        $.type_specifier,
        $.sized_type_specifier,
        $._built_in_declaration_specifiers,
      ],
      [$._type_definition_head, $._macro_declaration_specifiers, $.type_specifier, $._built_in_declaration_specifiers],
      [$._conditional_function_specifiers, $._declaration_specifiers],
      [
        $._type_definition_head,
        $._macro_declaration_specifiers,
        $._declaration_modifiers,
        $._statement_empty_declaration,
      ],
      [$._declaration_modifiers, $._statement_empty_declaration],
      [$._declaration_modifiers, $._empty_declaration, $._statement_empty_declaration],
      [
        $._macro_declaration_specifiers,
        $._declaration_modifiers,
        $.attributed_statement,
        $.case_statement,
        $.using_declaration,
      ],
      [
        $._conditional_function_specifiers,
        $._type_definition_head,
        $._declaration_specifiers,
        $._built_in_declaration_specifiers,
        $._constructor_specifiers,
      ],
      [
        $._macro_declaration_specifiers,
        $._declarator,
        $.attributed_declarator,
        $.type_specifier,
        $.expression,
        $.macro_specifier,
      ],
      [$._declarator, $.type_specifier, $.expression, $.macro_specifier],
      [$.type_specifier, $.expression, $.macro_specifier],
      [$._class_declaration_item, $._class_name],
      [$.attribute, $._scope_resolution],
      [$.expression, $.contract_specifier],
      [$.expression, $.explicit_object_parameter_declaration],
      [$._declarator, $.attributed_declarator, $.expression],
      [$._declarator, $.attributed_declarator, $.type_specifier, $.expression],
      ...withTypeDefinitionHeads(original),
      [sym('preproc_if_in_parameter_prefix'), sym('preproc_if_in_parameter_group')],
      [sym('preproc_elif_in_parameter_prefix'), sym('preproc_elif_in_parameter_group')],
      [sym('preproc_ifdef_in_parameter_prefix'), sym('preproc_ifdef_in_parameter_group')],
      [sym('preproc_elifdef_in_parameter_prefix'), sym('preproc_elifdef_in_parameter_group')],
      [
        sym('preproc_if_in_parameter_clause'),
        sym('preproc_if_in_parameter_prefix'),
        sym('preproc_if_in_parameter_group'),
      ],
      [sym('preproc_else_in_parameter_prefix'), sym('preproc_else_in_parameter_group')],
      [
        sym('preproc_elif_in_parameter_clause'),
        sym('preproc_elif_in_parameter_prefix'),
        sym('preproc_elif_in_parameter_group'),
      ],
      [
        sym('preproc_ifdef_in_parameter_clause'),
        sym('preproc_ifdef_in_parameter_prefix'),
        sym('preproc_ifdef_in_parameter_group'),
      ],
      [
        sym('preproc_elifdef_in_parameter_clause'),
        sym('preproc_elifdef_in_parameter_prefix'),
        sym('preproc_elifdef_in_parameter_group'),
      ],
      [$._non_variadic_parameter_group, $._parameter_clause],
      [
        sym('preproc_else_in_parameter_clause'),
        sym('preproc_else_in_parameter_prefix'),
        sym('preproc_else_in_parameter_group'),
      ],
      [$.parameter_declaration, $.variadic_parameter_declaration],
      [$.sized_type_specifier, $._non_pack_sized_type],
      [$.sized_type_specifier, $.expression, $._non_pack_sized_type],
      [$.sized_type_specifier, $.expression, $.call_expression, $._non_pack_sized_type],
      [$.primitive_type, $._non_pack_unnamed_parameter],
      [$.primitive_type, $._non_pack_sized_type],
      [$._class_declaration, $._instantiated_class_name],
      [$._field_initializer_sequence],
      [$._field_initializer_conditionals],
      [sym('preproc_elifdef_in_initializer_list'), sym('preproc_elifdef_in_block')],
      [sym('preproc_if_in_initializer_list'), sym('preproc_if_in_block')],
      [sym('preproc_elif_in_initializer_list'), sym('preproc_elif_in_block')],
      [sym('preproc_else_in_initializer_list'), sym('preproc_else_in_block')],
      [sym('preproc_ifdef_in_initializer_list'), sym('preproc_ifdef_in_block')],
      [$.comma_expression, $._initializer_element],
      [$._block_item, $._initializer_directive],
      [$.type_specifier, $.expression, $.va_arg_expression],
      [$._declarator, $.type_specifier, $.typeof_specifier, $.expression],
      [$.typeof_specifier, $.expression],
      [$.typeof_specifier, $.type_specifier],
      [$.type_specifier, $.template_type],
      [$.type_specifier, $.optional_type_parameter_declaration],
      [$.type_specifier, $.typeof_specifier, $.expression],
      [$._type_declarator, $.typeof_specifier],
      [$._declarator, $.type_specifier, $.typeof_specifier],
      [$._declarator, $.expression, $.va_arg_expression],
      [
        $._type_definition_head,
        $._declaration_specifiers,
        $._built_in_declaration_specifiers,
        $._constructor_specifiers,
      ],
      [$._type_definition_head, $.type_specifier, $._built_in_declaration_specifiers],
      [$.storage_class_specifier, $.expression],
      [$._declarator, $.type_specifier, $.expression, $.va_arg_expression],
      [$.pack_index_expression, $.pack_index_type],
      [$._declaration_modifiers, $.friend_declaration],
      [$.type_qualifier, $.friend_declaration],
      [$._declaration_modifiers, $.friend_declaration, $.using_declaration],
      [$._declaration_modifiers, $.attributed_statement, $.case_statement, $.using_declaration],
      [$._declaration_modifiers, $._single_case_statement, $._single_attributed_statement],
      [$._declaration_modifiers, $._single_case_statement, $._single_attributed_statement, $.using_declaration],
      [$._declaration_modifiers, $._case_body_attributed_statement],

      [$.template_function, $.template_type],
      [$.template_function, $.template_type, $.expression],
      [$.template_function, $.template_type, $.qualified_identifier],
      [$.template_function, $.template_type, $.qualified_identifier, $.qualified_type_identifier],
      [$.template_type, $.qualified_type_identifier],
      [$.qualified_type_identifier, $.qualified_identifier],
      [$.expression, $._declarator],
      [$.expression, $.structured_binding_declarator],
      [$.expression, $._declarator, $.type_specifier],
      [$.expression, $.identifier_parameter_pack_expansion],
      [$.expression, $._lambda_capture_identifier],
      [$.expression, $._lambda_capture],
      [$.expression, $.structured_binding_declarator, $._lambda_capture_identifier],
      [$.structured_binding_declarator, $._lambda_capture_identifier],
      [$.parameter_list, $.argument_list],
      [$.type_specifier, $.call_expression],
      [$.sized_type_specifier, $.expression, $.call_expression],
      [$.sized_type_specifier, $.expression],
      [$.sized_type_specifier, $._top_level_expression_statement],
      [$.expression, $.call_expression],
      [$._function_declarator_core],
      [$._trailing_return_type_descriptor],
      [$._trailing_abstract_pointer_declarator],
      [$._trailing_abstract_reference_declarator],
      [$._sizeof_reference_pointer_declarator],
      [$._sizeof_reference_qualified_pointer_declarator],
      [$._declarator, $.parenthesized_argument_initialized_reference_declarator],
      [$._declarator, $.argument_initialized_rvalue_reference_declarator],
      [$._declarator, $.parenthesized_argument_initialized_pointer_declarator],
      [$.function_definition_pointer_declarator],
      [$.argument_initialized_pointer_declarator],
      [$.parenthesized_argument_initialized_pointer_declarator],
      [$.required_parentheses_pointer_declarator],
      [$.direct_initialized_pointer_declarator],
      [$.variadic_pointer_declarator],
      [$.qualified_pointer_declarator],
      [$.abstract_qualified_pointer_declarator],
      [$.qualified_pointer_type_declarator],
      [$.qualified_pointer_field_declarator],
      [$._trailing_abstract_qualified_pointer_declarator],
      [$.null, $.expression_keyword_parameter],
      [$.expression, $.expression_keyword_parameter],
      [$.expression_keyword_parameter, $.operator_argument],
      [$._declarator, $._argument_initialized_name],
      [$.init_declarator, $._argument_initialized_declarator],
      [$._argument_initialized_declarator, $.later_keyword_argument_init_declarator],
      [$.expression, $.parenthesized_qualified_identifier],
      [$.initializer_pair, $.comma_expression],
      [$.expression_statement, $._for_statement_body],
      [$.init_statement, $._for_statement_body],
      [$.field_expression, $.template_method, $.template_type],
      [$.field_expression, $.template_method],
      [$.sizeof_operand_field_expression, $.template_method, $.template_type],
      [$.sizeof_operand_field_expression, $.template_method],
      [$.qualified_field_identifier, $.template_method, $.template_type],
      [$.type_specifier, $.template_type, $.template_function, $.expression],
      [$.splice_type_specifier, $.splice_expression],
      [$.destructor_name, $._template_destructor_name],
      [$._declarator, $.parenthesized_pointer_declarator],
      [$._declarator, $.built_in_parenthesized_declarator],
      [$.required_parentheses_function_declarator, $._direct_initialized_parenthesized_declarator],
      [$.built_in_parenthesized_function_declarator, $._direct_initialized_declarator],
      [$._declaration_specifiers, $._built_in_declaration_specifiers, $._constructor_specifiers],
      [$.type_specifier, $._built_in_declaration_specifiers],
      [$.type_specifier, $.call_expression, $._built_in_declaration_specifiers],
      [$._declarator, $._function_definition_declarator],
      [$._declarator, $.type_specifier, $.expression, $.va_arg_expression, $.macro_type_specifier],
      [$._annotation_type_specifier, $._declarator, $.attributed_declarator, $.type_specifier, $.expression],
      [$._declarator, $.type_specifier, $.expression, $.macro_specifier, $.macro_type_specifier],
      [
        $._annotation_type_specifier,
        $._declarator,
        $.attributed_declarator,
        $.type_specifier,
        $.expression,
        $.macro_specifier,
      ],
      [$._macro_only_declaration, $._macro_declaration_specifiers, $._declaration_modifiers],
      [
        $._macro_only_declaration,
        $._macro_declaration_specifiers,
        $._declaration_modifiers,
        $._statement_empty_declaration,
      ],
      [
        $._macro_only_declaration,
        $._macro_declaration_specifiers,
        $._declaration_modifiers,
        $._empty_declaration,
        $._statement_empty_declaration,
      ],
      [
        $._macro_only_declaration,
        $._macro_declaration_specifiers,
        $._declaration_modifiers,
        $._statement_empty_declaration,
        $._type_definition_head,
      ],
      [$._annotation_type_specifier, $._type_definition_head],
      [$._annotation_type_specifier, $._sized_bit_int_specifier, $._type_definition_head],
      [$._annotation_type_specifier, $.type_specifier, $._built_in_declaration_specifiers],
      [$._annotation_type_specifier, $.type_specifier, $._type_definition_head, $._built_in_declaration_specifiers],
      [$._annotation_type_specifier, $.type_specifier, $.sized_type_specifier, $._built_in_declaration_specifiers],
      [
        $._annotation_type_specifier,
        $.type_specifier,
        $.sized_type_specifier,
        $._type_definition_head,
        $._built_in_declaration_specifiers,
      ],
      [$.type_specifier, $._type_name_specifier, $.expression, $.va_arg_expression],
      [$.type_specifier, $._type_name_specifier, $.typeof_specifier, $.expression],
      [$._sized_type_name, $.sized_type_specifier, $.expression, $.call_expression],
      [$.type_specifier, $._type_name_specifier, $.call_expression],
    ],

    inline: ($, original) => [...original, $._namespace_identifier, $._contextual_identifier, $._block_statement_item],

    precedences: ($) => [
      [$.argument_list, $.type_qualifier],
      [$._expression_not_binary, $._class_name],
    ],

    reserved: { global: () => [], marker: ($) => [$._typedef_primitive_type, $._non_pack_builtin_type] },

    rules: {
      ...inheritedPreprocIfdefRules(),

      // C++ ([lex.name]) admits only XID characters, while the C grammar also admits C17 Annex D ranges such as U+200B.
      identifier: () =>
        /(\p{XID_Start}|\$|_|\\u[0-9A-Fa-f]{4}|\\U[0-9A-Fa-f]{8})(\p{XID_Continue}|\$|\\u[0-9A-Fa-f]{4}|\\U[0-9A-Fa-f]{8})*/u,

      _preproc_ifdef_name: ($) => choice($.identifier, alias($._spliced_preproc_identifier, $.identifier)),

      _spliced_preproc_identifier: () =>
        token(
          seq(
            /\p{XID_Start}|\$|_|\\u[0-9A-Fa-f]{4}|\\U[0-9A-Fa-f]{8}/u,
            repeat(/\p{XID_Continue}|\$|\\u[0-9A-Fa-f]{4}|\\U[0-9A-Fa-f]{8}/u),
            repeat1(
              seq(repeat1(/\\(\r\n?|\n\r?)/), repeat1(/\p{XID_Continue}|\$|\\u[0-9A-Fa-f]{4}|\\U[0-9A-Fa-f]{8}/u))
            )
          )
        ),

      _top_level_expression_statement: ($, original = missingOriginalRule()) =>
        choice(
          original,
          prec.dynamic(
            -1,
            choice(seq($.call_expression, sym('_macro_call_end')), seq($.identifier, sym('_macro_identifier_end')))
          )
        ),

      // A function-like macro alone on its line is a statement in C++ (see `_macro_call_end`), so the C readings of
      // `MACRO(T)` as the macro-annotated type of a declaration, as in `REGISTER(Item)` followed by
      // `REGISTER(Other)` and `int following;` on the next lines, are left out, and so are the braced annotations that
      // the scanner never recognizes (see `scan_declaration_attribute`).
      _macro_declaration_specifiers: (_, original = missingOriginalRule()) =>
        withoutAlternativesNeeding(original, [
          '_guarded_macro_type_specifier',
          '_braced_leading_macro_attribute_specifier',
          '_braced_function_attribute_start',
        ]),

      _top_level_item: ($, original = missingOriginalRule()) =>
        choice(
          ...ruleMembers(original, 'CHOICE').filter(
            (member) => !isOldStyleFunctionDefinition(member) && !isContextualCItem(member)
          ),
          sym('preproc_if'),
          sym('preproc_ifdef'),
          sym('conditional_if_statement'),
          $.namespace_definition,
          $.concept_definition,
          $.namespace_alias_definition,
          $.using_declaration,
          $.alias_declaration,
          $.static_assert_declaration,
          $.consteval_block_declaration,
          $.template_declaration,
          $.template_instantiation,
          $.module_declaration,
          $.export_declaration,
          $.import_declaration,
          $.global_module_fragment_declaration,
          $.private_module_fragment_declaration,
          alias($.constructor_or_destructor_definition, $.function_definition),
          alias($.operator_cast_definition, $.function_definition),
          alias($.operator_cast_declaration, $.declaration)
        ),

      _block_item: ($) =>
        choice(
          $._block_statement_item,
          alias(sym('preproc_if_in_block'), sym('preproc_if')),
          alias(sym('preproc_ifdef_in_block'), sym('preproc_ifdef')),
          alias(sym('_guard_in_block'), sym('conditional_if_statement')),
          alias($._split_try_statement, $.try_statement)
        ),

      _block_statement_item: ($) =>
        choice(
          ...ruleMembers(C.grammar.rules._block_item, 'CHOICE').filter(
            (member) =>
              !isOldStyleFunctionDefinition(member) &&
              !isContextualCItem(member) &&
              !(
                member.type === 'SYMBOL' &&
                (member.name.startsWith('preproc_if') || member.name === '_statement_empty_declaration')
              )
          ),
          $.function_definition,
          $.declaration,
          $.type_definition,
          $._empty_declaration,
          $.namespace_definition,
          $.concept_definition,
          $.namespace_alias_definition,
          $.using_declaration,
          $.alias_declaration,
          $.static_assert_declaration,
          $.consteval_block_declaration,
          $.template_declaration,
          $.template_instantiation,
          $.export_declaration,
          $.import_declaration,
          alias($.constructor_or_destructor_definition, $.function_definition),
          alias($.operator_cast_definition, $.function_definition),
          alias($.operator_cast_declaration, $.declaration)
        ),

      preproc_unary_expression: ($, original = missingOriginalRule()) =>
        choice(
          original,
          prec.left(
            PREC.UNARY,
            seq(field('operator', choice('not', 'compl')), field('argument', $._preproc_expression))
          )
        ),

      preproc_binary_expression: ($, original = missingOriginalRule()) =>
        choice(
          original,
          ...ALTERNATIVE_BINARY_OPERATORS.map(([operator, precedence]) =>
            prec.left(
              precedence,
              seq(
                field('left', $._preproc_expression),
                field('operator', operator),
                field('right', $._preproc_expression)
              )
            )
          )
        ),

      preproc_argument_list: ($) =>
        seq(
          '(',
          commaSep(
            choice(
              $._preproc_expression,
              $.system_lib_string,
              $.string_literal,
              $.operator_argument,
              alias($._declarator_operator_argument, $.operator_argument)
            )
          ),
          ')'
        ),
      _preproc_include_token: ($, original = missingOriginalRule()) => choice(original, $.raw_string_literal),

      ...preprocIf('', () => sym('_top_level_item')),
      ...preprocIf('_in_block', () => sym('_block_item')),

      // A conditional branch in the block of an `if` statement may close that block and open the next one of its `else`
      // chain, as in libc++'s `#ifdef X` / `} else if (c) {` / `#endif`; the branch keeps that seam as an
      // `else_continuation`.
      _if_block: ($) => seq('{', repeat($._if_block_item), '}'),

      _attributed_if_block: ($) => seq(repeat1($.attribute_declaration), alias($._if_block, $.compound_statement)),

      // Conditionals nest in the same family, so a seam may sit at any depth of conditionals inside the block.
      // Outranks `_block_item` where an attributed consequence also reads as an attributed compound statement.
      _if_block_item: ($) =>
        prec(
          1,
          choice(
            $._block_statement_item,
            alias(sym('preproc_if_in_if_block'), sym('preproc_if')),
            alias(sym('preproc_ifdef_in_if_block'), sym('preproc_ifdef')),
            alias(sym('_guard_in_if_block'), sym('conditional_if_statement')),
            alias($._split_try_statement_in_if_block, $.try_statement)
          )
        ),

      preproc_if_in_if_block: () =>
        prec(
          1,
          seq(
            preprocessor('if'),
            field('condition', sym('_preproc_expression')),
            preprocExpressionNewline(),
            ifBlockBranch(true),
            preprocessor('endif')
          )
        ),
      preproc_ifdef_in_if_block: () => initializerIfdef(ifBlockBranch(true)),
      preproc_else_in_if_block: () => initializerElse(ifBlockBranch(false)),
      preproc_elif_in_if_block: () =>
        prec(
          1,
          seq(
            preprocessor('elif'),
            field('condition', sym('_preproc_expression')),
            preprocExpressionNewline(),
            ifBlockBranch(true)
          )
        ),
      preproc_elifdef_in_if_block: () => initializerElifdef(ifBlockBranch(true)),

      // A branch continues the chain with `else if` seams in the order `ifBlockBranch` allows; the heads are those of
      // `if_statement`, whose bodies may be attributed except after `consteval`.
      // As in `else [[likely]] if (c)`, the `if` that is the substatement of `else` may be attributed.
      _else_if_continuation: ($) =>
        seq(
          '}',
          'else',
          repeat($.attribute_declaration),
          'if',
          ifConditionHead($),
          repeat($.attribute_declaration),
          '{'
        ),

      _else_if_consteval_continuation: ($) =>
        seq('}', 'else', repeat($.attribute_declaration), 'if', constevalHead(), '{'),

      _else_continuation: ($) => seq('}', 'else', repeat($.attribute_declaration), '{'),

      // A conditional may open a `try` block that a later conditional closes with its handlers, as libc++ guards
      // `try {` and `} catch (...) { ... }` by `#if _LIBCPP_HAS_EXCEPTIONS`; the statements between them are the
      // children of the `try_statement`, which has no `body`. Whether both conditionals are enabled together is left to
      // a preprocessor. The statements are `_if_block_item`s, so that a conditional between the two may hold an
      // `else_continuation`: one of an enclosing `if` whose block the `try` starts, or one in a disabled branch.
      _split_try_statement: () => splitTryStatement('_try_opening_ifdef'),

      // In the block of an `if` statement the opening reads `_preproc_newline` as `preproc_ifdef_in_if_block` does,
      // which shares its `#ifdef` states. Outranks `_split_try_statement` as `_if_block_item` does `_block_item`.
      _split_try_statement_in_if_block: () => prec(1, splitTryStatement('_try_opening_ifdef_in_if_block')),

      _terminal_guarded_else: () => 'else',
      ...guardedStatementRules('do_ordinary'),
      ...guardedStatementRules('do_consteval'),
      _do_closing_condition: () =>
        seq(
          repeat(sym('_empty_initializer_content')),
          'while',
          field('condition', sym('parenthesized_expression')),
          ';'
        ),

      _try_opening_if: () => seamIf(tryOpening()),
      _try_opening_ifdef: ($) =>
        seq(
          choice(preprocessor('ifdef'), preprocessor('ifndef')),
          field('name', $._preproc_ifdef_name),
          tryOpening(),
          preprocessor('endif')
        ),
      _try_opening_ifdef_in_if_block: () => initializerIfdef(tryOpening()),

      _try_closing_if: () => seamIf(seq('}', repeat1(sym('catch_clause')))),
      _try_closing_ifdef: () => initializerIfdef(seq('}', repeat1(sym('catch_clause')))),

      placeholder_type_specifier: ($) =>
        prec(
          1,
          seq(
            field(
              'constraint',
              optional(
                choice(alias($.qualified_type_identifier, $.qualified_identifier), $.template_type, $._type_identifier)
              )
            ),
            choice($.auto, alias($.decltype_auto, $.decltype))
          )
        ),

      auto: () => 'auto',
      decltype_auto: ($) => seq('decltype', '(', $.auto, ')'),
      decltype: ($) => seq('decltype', '(', choice($.expression, $.comma_expression), ')'),

      type_specifier: ($) => cppTypeSpecifier($, $.sized_type_specifier),

      _type_name_specifier: ($) => cppTypeSpecifier($, alias($._sized_type_name, $.sized_type_specifier)),

      _field_declaration_specifiers: () => C.grammar.rules._declaration_specifiers,

      typeof_specifier: (_, original = missingOriginalRule()) => prec.dynamic(-1, original),

      type_qualifier: (_, original = missingOriginalRule()) => choice(original, 'mutable', 'constinit', 'consteval'),

      type_descriptor: (_, original = missingOriginalRule()) => prec.right(original),

      alignas_qualifier: ($, original = missingOriginalRule()) =>
        choice(
          original,
          seq(
            choice('alignas', '_Alignas'),
            '(',
            choice($.parameter_pack_expansion, alias($.type_parameter_pack_expansion, $.parameter_pack_expansion)),
            ')'
          )
        ),

      attribute: (_, original = missingOriginalRule()) => prec(1, original),

      annotation: ($) => seq('=', choice($.expression, $.parameter_pack_expansion)),

      // Everything between the outer brackets is a rule of its own so that every context an attribute appears in shares
      // its parse states; only the states at the final `]` differ by what may follow the attribute.
      attribute_declaration: ($) => seq('[', $._attribute_declaration_body, ']'),
      _attribute_declaration_body: ($) =>
        choice(
          seq(
            '[',
            optional(seq('using', field('namespace', $._contextual_identifier), ':')),
            optional($.attribute),
            repeat(seq(',', optional($.attribute))),
            ']'
          ),
          seq('[', commaSep1($.annotation), ']')
        ),

      // When used in a trailing return type, these specifiers can now occur immediately before
      // a compound statement. This introduces a shift/reduce conflict that needs to be resolved
      // with an associativity.
      _class_declaration: ($) =>
        seq(
          repeat(choice($.attribute_specifier, $.alignas_qualifier)),
          optional($.ms_declspec_modifier),
          repeat($.attribute_declaration),
          $._class_declaration_item
        ),
      _class_declaration_item: ($) =>
        prec.right(
          seq(
            choice(
              field('name', $._class_name),
              seq(
                optional(field('name', $._class_name)),
                optional($.virtual_specifier),
                optional($.base_class_clause),
                field('body', $.field_declaration_list)
              ),
              seq(
                repeat1($.identifier),
                field('name', $._class_name),
                optional($.virtual_specifier),
                optional($.base_class_clause),
                field('body', alias($._macro_class_body, $.field_declaration_list))
              )
            ),
            optional($.attribute_specifier)
          )
        ),

      _macro_class_body: ($) => prec.dynamic(-1, seq('{', repeat($._macro_class_body_item), '}')),

      _macro_class_body_item: ($) =>
        choice(
          prec.dynamic(2, choice($.field_declaration, ...cppClassMembers($))),
          $.preproc_def,
          $.preproc_function_def,
          $.preproc_call,
          alias(sym('preproc_if_in_macro_class_body'), sym('preproc_if')),
          alias(sym('preproc_ifdef_in_macro_class_body'), sym('preproc_ifdef'))
        ),

      ...preprocIf('_in_macro_class_body', () => sym('_macro_class_body_item')),

      class_specifier: ($) => seq('class', $._class_declaration),

      union_specifier: ($) => seq('union', $._class_declaration),

      struct_specifier: ($) => seq('struct', $._class_declaration),

      _class_name: ($) =>
        prec.right(
          choice(
            $._type_identifier,
            $.template_type,
            $.splice_type_specifier,
            alias($.qualified_type_identifier, $.qualified_identifier)
          )
        ),

      // The C grammar also starts definitions with macro-annotated specifiers and declarators that its scanner guards; in
      // C++ those readings compete with braced initializers and attributes, and the extra parse versions they add push
      // valid code such as attributed case bodies past the runtime's version limit, so definitions take only the
      // ordinary declaration specifiers.
      function_definition: ($) => {
        const head = [optional($.ms_call_modifier), $._declaration_specifiers, optional($.ms_call_modifier)];
        return choice(
          seq(
            ...head,
            field('declarator', $._declarator),
            field('body', choice($.compound_statement, $.try_statement))
          ),
          // Only declarators that end in a parameter list take `= default;` or `= delete;`; offering the clause after any
          // declarator would make `default` a keyword in every initializer, e.g. in `int c = default + 1;` when `default`
          // is a macro.
          seq(
            ...head,
            field('declarator', $._function_definition_declarator),
            choice($.default_method_clause, $.delete_method_clause)
          )
        );
      },

      _function_definition_declarator: ($) =>
        choice(
          $.function_declarator,
          alias($.function_definition_pointer_declarator, $.pointer_declarator),
          alias($.function_definition_reference_declarator, $.reference_declarator)
        ),
      function_definition_pointer_declarator: ($) => withPointerDeclarator($, $._function_definition_declarator),
      function_definition_reference_declarator: ($) =>
        prec.dynamic(1, prec.right(withReferenceDeclarator($, $._function_definition_declarator))),

      declaration: ($) => cppDeclaration($),

      // The C grammar shares its declarator list across declaration forms, which lacks the C++ declarators and their
      // preference for a parameter list over an initializer.
      // As in `function_definition`, without the C grammar's guarded post-type annotations, whose lookahead reads a
      // direct initializer followed by a prototype (`x(3), f(int);`) as an annotation.
      _conditional_function_definition: ($) =>
        seq(
          optional($.ms_call_modifier),
          sym('_conditional_function_specifiers'),
          optional($.ms_call_modifier),
          field('declarator', $._declarator),
          field('body', choice($.compound_statement, $.try_statement))
        ),

      _conditional_declaration: ($) =>
        seq(
          prec.dynamic(1, sym('_conditional_function_specifiers')),
          commaSep1(field('declarator', declarationItem($))),
          ';'
        ),

      _statement_declaration: ($) => cppDeclaration($),

      // A typedef's tokens before its `;` are a rule of their own so that every context a typedef appears in shares their
      // parse states; only the state after the `;` differs by what may follow the typedef.
      _type_definition_head: () => withoutTrailingSemicolon(C.grammar.rules.type_definition),
      type_definition: ($) => seq($._type_definition_head, ';'),
      _statement_type_definition_head: () => withoutTrailingSemicolon(C.grammar.rules._statement_type_definition),
      _statement_type_definition: ($) => seq($._statement_type_definition_head, ';'),

      _built_in_declarator: ($) =>
        choice($._built_in_parenthesized_declarator, alias($.required_parentheses_init_declarator, $.init_declarator)),

      // The parenthesized declarators that, with a built-in type, carry no PREC.PAREN_DECLARATOR penalty in declarations
      // and conditions; parameters take them except the parenthesized name (see `parameter_declaration`).
      _built_in_parenthesized_declarator: ($) =>
        choice(
          $._required_parentheses_declarator,
          alias($.parenthesized_pointer_declarator, $.parenthesized_declarator),
          $._built_in_parenthesized_name_declarator
        ),

      // Parentheses around the name, as in `int(x);`, `int((x)) = 5;`, `int(x)[3];`, and `int(f)();`, without C's
      // PREC.PAREN_DECLARATOR penalty.
      _built_in_parenthesized_name_declarator: ($) =>
        choice(
          alias($.built_in_parenthesized_declarator, $.parenthesized_declarator),
          alias($.built_in_parenthesized_array_declarator, $.array_declarator),
          alias($.built_in_parenthesized_function_declarator, $.function_declarator)
        ),

      built_in_parenthesized_declarator: ($) =>
        seq(
          '(',
          field(
            'declarator',
            choice(
              $._contextual_identifier,
              alias($.built_in_parenthesized_declarator, $.parenthesized_declarator),
              alias($.built_in_attributed_name, $.attributed_declarator)
            )
          ),
          ')'
        ),
      built_in_attributed_name: ($) =>
        seq(
          choice($._contextual_identifier, alias($.built_in_parenthesized_declarator, $.parenthesized_declarator)),
          repeat1($.attribute_declaration)
        ),

      built_in_parenthesized_array_declarator: ($) =>
        withDeclarator(
          C.grammar.rules.array_declarator,
          choice(
            alias($.built_in_parenthesized_declarator, $.parenthesized_declarator),
            alias($.built_in_parenthesized_array_declarator, $.array_declarator)
          )
        ),
      built_in_parenthesized_function_declarator: ($) =>
        prec.dynamic(
          PREC.FUNCTION_OVER_DIRECT_INITIALIZATION,
          seq(
            field('declarator', alias($.built_in_parenthesized_declarator, $.parenthesized_declarator)),
            $._function_declarator_seq
          )
        ),

      _built_in_declaration_specifiers: ($) =>
        prec.right(
          seq(
            repeat($._declaration_modifiers),
            field('type', choice($.primitive_type, $.sized_type_specifier)),
            repeat($._non_macro_declaration_modifiers)
          )
        ),

      virtual_specifier: () => choice('final', 'override'),

      _non_macro_declaration_modifiers: ($, original = missingOriginalRule()) => choice(original, 'virtual'),

      explicit_function_specifier: ($) => choice('explicit', prec(PREC.CALL, seq('explicit', '(', $.expression, ')'))),

      base_class_clause: ($) =>
        seq(
          ':',
          commaSep1(
            seq(
              repeat($.attribute_declaration),
              optional(
                choice(
                  $.access_specifier,
                  seq($.access_specifier, optional('virtual')),
                  seq('virtual', optional($.access_specifier))
                )
              ),
              choice($._class_name, $.pack_index_type),
              optional('...')
            )
          )
        ),

      enum_specifier: ($) =>
        prec.right(
          seq(
            $._enum_head,
            choice(
              seq(
                field('name', $._class_name),
                optional($._enum_base_clause),
                optional(field('body', $.enumerator_list))
              ),
              field('body', $.enumerator_list)
            ),
            optional($.attribute_specifier)
          )
        ),

      // A rule of its own so that every context an enum appears in shares the states before its name or body.
      _enum_head: ($) => seq('enum', optional(choice('class', 'struct')), repeat($.attribute_declaration)),

      _enum_base_clause: ($) =>
        prec.left(
          seq(
            ':',
            field(
              'base',
              choice(
                alias($.qualified_type_identifier, $.qualified_identifier),
                $._type_identifier,
                $.pack_index_type,
                $.primitive_type,
                alias($._sized_type_name, $.sized_type_specifier)
              )
            )
          )
        ),

      // The `auto` storage class is removed in C++0x in order to allow for the `auto` type.
      storage_class_specifier: (_, original = missingOriginalRule()) =>
        choice(
          ...ruleMembers(original, 'CHOICE').filter((member) => !(member.type === 'STRING' && member.value === 'auto')),
          'thread_local'
        ),

      dependent_type: ($) => prec.dynamic(-1, prec.right(seq('typename', $.type_specifier))),

      module_name: ($) => seq($._contextual_identifier, repeat(seq('.', $._contextual_identifier))),

      module_partition: ($) => seq(':', $.module_name),

      module_declaration: ($) =>
        seq(
          optional('export'),
          'module',
          field('name', $.module_name),
          field('partition', optional($.module_partition)),
          optional($.attribute_declaration),
          ';'
        ),

      export_declaration: ($) => prec(1, seq('export', choice($._block_item, prec.dynamic(1, $.declaration_list)))),

      import_declaration: ($) =>
        seq(
          'import',
          choice(
            field('name', $.module_name),
            field('partition', $.module_partition),
            field('header', choice($.string_literal, $.system_lib_string))
          ),
          optional($.attribute_declaration),
          ';'
        ),

      global_module_fragment_declaration: () => seq('module', ';'),
      private_module_fragment_declaration: () => seq('module', ':', 'private', ';'),

      template_declaration: ($) =>
        seq(
          'template',
          field('parameters', $.template_parameter_list),
          optional($.requires_clause),
          choice(
            $._empty_declaration,
            $.alias_declaration,
            $.declaration,
            $.template_declaration,
            $.function_definition,
            $.concept_definition,
            $.friend_declaration,
            alias($.constructor_or_destructor_declaration, $.declaration),
            alias($.constructor_or_destructor_definition, $.function_definition),
            alias($.operator_cast_declaration, $.declaration),
            alias($.operator_cast_definition, $.function_definition)
          )
        ),

      template_instantiation: ($) =>
        prec(
          1,
          seq(
            optional('extern'),
            'template',
            choice(
              seq(optional($._declaration_specifiers), field('declarator', $._declarator)),
              // `template class Ring<int>;` instantiates a class and declares nothing.
              field(
                'type',
                choice(
                  alias($._instantiated_class_specifier, $.class_specifier),
                  alias($._instantiated_struct_specifier, $.struct_specifier),
                  alias($._instantiated_union_specifier, $.union_specifier)
                )
              )
            ),
            ';'
          )
        ),

      // An explicit instantiation cannot define the class, so these specifiers have no body.
      _instantiated_class_specifier: ($) => seq('class', $._instantiated_class_name),

      _instantiated_struct_specifier: ($) => seq('struct', $._instantiated_class_name),

      _instantiated_union_specifier: ($) => seq('union', $._instantiated_class_name),

      _instantiated_class_name: ($) =>
        seq(
          // Clang rejects `alignas`, `[[...]]`, and trailing attributes here, but accepts these vendor attributes.
          repeat($.attribute_specifier),
          optional($.ms_declspec_modifier),
          // The name is a template-id, or a qualified name such as `Outer<int>::Inner` for a member class.
          field('name', choice($.template_type, alias($.qualified_type_identifier, $.qualified_identifier)))
        ),

      template_parameter_list: ($) =>
        seq(
          '<',
          commaSep(
            choice(
              $.parameter_declaration,
              $.optional_parameter_declaration,
              $.type_parameter_declaration,
              $.variadic_parameter_declaration,
              $.variadic_type_parameter_declaration,
              $.optional_type_parameter_declaration,
              $.template_template_parameter_declaration
            )
          ),
          alias(sym('_template_close'), '>')
        ),

      type_parameter_declaration: ($) => prec(1, seq(choice('typename', 'class'), optional($._type_identifier))),

      variadic_type_parameter_declaration: ($) =>
        prec(1, seq(choice('typename', 'class'), '...', optional($._type_identifier))),

      optional_type_parameter_declaration: ($) =>
        seq(
          choice('typename', 'class'),
          optional(field('name', $._type_identifier)),
          '=',
          field('default_type', $.type_specifier)
        ),

      template_template_parameter_declaration: ($) =>
        seq(
          'template',
          field('parameters', $.template_parameter_list),
          choice(
            $.type_parameter_declaration,
            $.variadic_type_parameter_declaration,
            $.optional_type_parameter_declaration
          )
        ),

      parameter_list: ($) => seq('(', optional($._parameter_clause), ')'),

      ...preprocIf('_in_parameter_clause', () => sym('_parameter_clause'), 0, false),
      ...preprocIf('_in_parameter_prefix', () => sym('_parameter_prefix'), 0, false),
      ...preprocIf('_in_parameter_group', () => sym('_non_variadic_parameter_clause'), 0, false),

      _parameter_clause_item: ($) =>
        choice(
          $.parameter_declaration,
          $.explicit_object_parameter_declaration,
          $.optional_parameter_declaration,
          $.variadic_parameter_declaration,
          alias($.expression_keyword_parameter, $.parameter_declaration)
        ),

      _non_variadic_parameter_group: ($) =>
        choice(
          $._parameter_clause_item,
          alias(sym('preproc_if_in_parameter_group'), sym('preproc_if')),
          alias(sym('preproc_ifdef_in_parameter_group'), sym('preproc_ifdef'))
        ),

      _parameter_prefix: ($) =>
        repeat1(
          choice(
            seq($._non_variadic_parameter_group, ','),
            alias(sym('preproc_if_in_parameter_prefix'), sym('preproc_if')),
            alias(sym('preproc_ifdef_in_parameter_prefix'), sym('preproc_ifdef'))
          )
        ),

      _non_variadic_parameter_clause: ($) => seq(optional($._parameter_prefix), $._non_variadic_parameter_group),

      _parameter_clause: ($) =>
        seq(
          optional($._parameter_prefix),
          choice(
            $.variadic_parameter,
            seq($._parameter_clause_item, optional($.variadic_parameter)),
            prec.dynamic(
              PREC.CERTAIN_DECLARATION,
              seq(alias($._non_pack_unnamed_parameter, $.parameter_declaration), $.variadic_parameter)
            ),
            alias(sym('preproc_if_in_parameter_clause'), sym('preproc_if')),
            alias(sym('preproc_ifdef_in_parameter_clause'), sym('preproc_ifdef'))
          )
        ),

      _non_pack_unnamed_parameter: ($) =>
        seq(
          replaceRuleField(
            C.grammar.rules._declaration_specifiers,
            'type',
            choice(
              alias($._non_pack_builtin_type, $.primitive_type),
              alias($._non_pack_sized_type, $.sized_type_specifier)
            )
          ),
          field('declarator', optional($._abstract_declarator))
        ),

      primitive_type: ($) => choice($._typedef_primitive_type, $._non_pack_builtin_type),

      _typedef_primitive_type: () => {
        const original = C.grammar.rules.primitive_type;
        if (original.type !== 'TOKEN') throw new Error('Expected an inherited primitive type token.');
        // C's `_Bool` is a reserved identifier in C++, where implementations may define it as a macro.
        const typedefNames = ruleMembers(original.content, 'CHOICE').filter(
          (rule) => rule.type !== 'STRING' || ![...BUILTIN_TYPE_KEYWORDS, '_Bool'].includes(rule.value)
        );
        return token(prec(1, choice(...typedefNames)));
      },

      _non_pack_builtin_type: () => token(prec(1, choice(...BUILTIN_TYPE_KEYWORDS))),

      _non_pack_sized_type: ($) =>
        replaceRuleField(
          C.grammar.rules.sized_type_specifier,
          'type',
          optional(alias($._non_pack_builtin_type, $.primitive_type))
        ),

      explicit_object_parameter_declaration: ($) => seq($.this, $.parameter_declaration),

      // A parameter list competes with the argument list of a direct initialization. With a built-in type, the argument
      // reading of a parameter such as `int (*pf)()` calls a function-style cast, which is never valid, and that of
      // `int (*p)` is a cast that [dcl.ambig.res] reads as a parameter; with any other type, `name(*obj)()` in
      // `std::string s(name(*obj)());` is commonly a call, so the parameter reading with parentheses
      // (PREC.PAREN_DECLARATOR) keeps losing to it there.
      // A named parameter may end with annotations, such as `UNUSED` and `ATTR(1)` in
      // `int (*callback)(int) UNUSED ATTR(1)`; an unnamed one takes only attributes.
      parameter_declaration: ($) =>
        choice(
          seq(
            $._declaration_specifiers,
            choice(
              seq(field('declarator', $._parameter_declarator), repeat($._parameter_annotation)),
              seq(optional(field('declarator', $._abstract_declarator)), repeat($.attribute_specifier))
            )
          ),
          prec.dynamic(
            PREC.CERTAIN_DECLARATION,
            seq(
              $._built_in_declaration_specifiers,
              field('declarator', $._parameter_parenthesized_declarator),
              repeat($._parameter_annotation)
            )
          )
        ),

      // `_declarator` whose pointer declarators keep a macro-cased name after a leading marker: there the name lexes as
      // `_macro_case_identifier`, since the marker may also be the declarator and the name a trailing annotation, so
      // `int *CC FOO[3]` would otherwise lose its declarator reading.
      _parameter_declarator: ($) =>
        choice(
          $.attributed_declarator,
          alias($._parameter_pointer_declarator, $.pointer_declarator),
          $.function_declarator,
          $.array_declarator,
          $.parenthesized_declarator,
          $.identifier,
          alias(choice('va_arg', '__builtin_va_arg', ...CONTEXTUAL_IDENTIFIER_NAMES), $.identifier),
          $.reference_declarator,
          alias($.qualified_pointer_declarator, $.qualified_identifier),
          $.qualified_identifier,
          $.template_function,
          $.operator_name,
          $.destructor_name,
          $.structured_binding_declarator
        ),

      // The macro-cased forms are valid only after a first leading marker, since right after `*` the token would take
      // the operand of an expression reading such as `foo(width * HEIGHT)`.
      _parameter_pointer_declarator: ($) => {
        const modifier = choice(
          $.ms_pointer_modifier,
          $.type_qualifier,
          $.attribute_specifier,
          prec(-1, $.ms_call_modifier),
          $._conditional_macro_specifier
        );
        return prec.dynamic(
          1,
          prec.right(
            seq(
              optional($.ms_based_modifier),
              optional(prec.dynamic(2, $.ms_call_modifier)),
              '*',
              repeat($.attribute_declaration),
              repeat(modifier),
              choice(
                field('declarator', $._parameter_declarator),
                seq(
                  choice($.macro_specifier, alias($._leading_macro_call_expression, $.call_expression)),
                  repeat(
                    choice(
                      modifier,
                      $.macro_specifier,
                      alias($._macro_case_macro_specifier, $.macro_specifier),
                      alias($._later_macro_call_expression, $.call_expression)
                    )
                  ),
                  field('declarator', choice($._parameter_declarator, $._macro_case_parameter_declarator))
                )
              )
            )
          )
        );
      },

      // A first leading marker with arguments, as in `const void *__sized_by(n) buffer`, outranks the reading of its name
      // and arguments as a function declarator (+1) whose following name is a trailing annotation (-1), even with two
      // type arguments (-2 each); system headers write this marker, while a function-typed parameter returning a pointer
      // and annotated after its parameter list is rare.
      _leading_macro_call_expression: ($) => leadingMacroCallRule($, 5, $.identifier),

      // A later one, as `FOO(int)` in `int *CC FOO(int) UNUSED`, ranks below that reading.
      _later_macro_call_expression: ($) =>
        leadingMacroCallRule($, -2, choice($.identifier, alias(sym('_macro_case_identifier'), $.identifier))),

      _macro_case_macro_specifier: () =>
        prec.dynamic(-2, field('name', alias(sym('_macro_case_identifier'), sym('identifier')))),

      // The declarator forms that start with a name, split as `_declarator` is.
      _macro_case_parameter_declarator: ($) =>
        choice(
          alias($._macro_case_attributed_declarator, $.attributed_declarator),
          $._macro_case_unattributed_declarator
        ),

      _macro_case_unattributed_declarator: ($) =>
        choice(
          alias(sym('_macro_case_identifier'), $.identifier),
          alias($._macro_case_array_declarator, $.array_declarator),
          alias($._macro_case_function_declarator, $.function_declarator)
        ),

      _macro_case_attributed_declarator: ($) =>
        seq($._macro_case_unattributed_declarator, repeat1($.attribute_declaration)),

      _macro_case_array_declarator: ($) =>
        withDeclarator(C.grammar.rules.array_declarator, $._macro_case_parameter_declarator),

      // Unlike other function declarators (+1), it does not outrank reading the marker before it as the declarator and it
      // as a call annotation (-1), so `char *CC BUF(len)` keeps the annotation; a type argument other than a sized type
      // alone ranks that reading lower; with only a sized type, as in `int *CC FOO(long)`, the two readings tie.
      _macro_case_function_declarator: ($) =>
        seq(field('declarator', $._macro_case_parameter_declarator), $._function_declarator_seq),

      // A standard attribute right after the declarator belongs to an `attributed_declarator`, so only one after a macro
      // annotation, as in `int x UNUSED [[maybe_unused]]`, is an annotation of its own.
      _parameter_annotation: ($) =>
        choice(
          $.attribute_specifier,
          seq(
            choice(
              alias($._trailing_macro_specifier, $.macro_specifier),
              alias($._trailing_macro_call_expression, $.call_expression)
            ),
            repeat($.attribute_declaration)
          )
        ),

      // Unlike in declarations, a parenthesized name such as `int (x)` competes here with the function type `int(x)`,
      // which [dcl.ambig.res] prefers when `x` names a type.
      _parameter_parenthesized_declarator: ($) =>
        choice(
          $._required_parentheses_declarator,
          alias($.parenthesized_pointer_declarator, $.parenthesized_declarator)
        ),

      optional_parameter_declaration: ($) =>
        choice(
          seq(
            $._declaration_specifiers,
            choice(
              seq(field('declarator', $._parameter_declarator), repeat($._parameter_annotation)),
              seq(optional(field('declarator', $._abstract_declarator)), repeat($.attribute_specifier))
            ),
            '=',
            field('default_value', choice($.expression, $.initializer_list))
          ),
          prec.dynamic(
            PREC.CERTAIN_DECLARATION,
            seq(
              $._built_in_declaration_specifiers,
              field(
                'declarator',
                choice(
                  $._parameter_parenthesized_declarator,
                  $._built_in_parenthesized_name_declarator,
                  alias($.single_builtin_abstract_function_declarator, $.abstract_function_declarator)
                )
              ),
              repeat($._parameter_annotation),
              '=',
              field('default_value', choice($.expression, $.initializer_list))
            )
          )
        ),

      // A written built-in argument type identifies an abstract function declarator before a keyword can read as a name.
      single_builtin_abstract_function_declarator: ($) =>
        prec.dynamic(1, field('parameters', alias($._single_builtin_function_parameters, $.parameter_list))),
      _single_builtin_function_parameters: ($) =>
        seq('(', alias($._single_builtin_function_parameter, $.parameter_declaration), ')'),
      _single_builtin_function_parameter: ($) => $._built_in_declaration_specifiers,

      // Only a named pack takes annotations, so that after `...` a name such as `I` in `size_t... I` lexes as the pack's
      // name rather than as an annotation.
      variadic_parameter_declaration: ($) =>
        seq(
          $._declaration_specifiers,
          choice(
            seq(field('declarator', $._annotatable_variadic_declarator), repeat1($._parameter_annotation)),
            field('declarator', $._variadic_declarator)
          )
        ),

      variadic_declarator: ($) => seq('...', optional($._contextual_identifier)),

      // `_variadic_declarator` whose pack is named, as in `T&&... args`.
      _annotatable_variadic_declarator: ($) =>
        choice(
          alias($._named_variadic_declarator, $.variadic_declarator),
          alias($._annotatable_variadic_array_declarator, $.array_declarator),
          alias($._annotatable_variadic_pointer_declarator, $.pointer_declarator),
          alias($._annotatable_variadic_reference_declarator, $.reference_declarator)
        ),

      _named_variadic_declarator: ($) => seq('...', $._contextual_identifier),

      _annotatable_variadic_array_declarator: ($) =>
        withDeclarator(C.grammar.rules.array_declarator, $._annotatable_variadic_declarator),

      _annotatable_variadic_pointer_declarator: ($) => withPointerDeclarator($, $._annotatable_variadic_declarator),

      _annotatable_variadic_reference_declarator: ($) => withReferenceDeclarator($, $._annotatable_variadic_declarator),

      _variadic_declarator: ($) =>
        choice(
          $.variadic_declarator,
          alias($.variadic_array_declarator, $.array_declarator),
          alias($.variadic_pointer_declarator, $.pointer_declarator),
          alias($.variadic_reference_declarator, $.reference_declarator)
        ),

      variadic_array_declarator: ($) => withDeclarator(C.grammar.rules.array_declarator, $._variadic_declarator),

      variadic_pointer_declarator: ($) => withPointerDeclarator($, $._variadic_declarator),

      variadic_reference_declarator: ($) => withReferenceDeclarator($, $._variadic_declarator),

      init_declarator: ($, original = missingOriginalRule()) =>
        choice(
          withDeclarator(replaceRuleField(original, 'value', $._initializer_value), $._declarator),
          seq(field('declarator', $._declarator), field('value', choice($.argument_list, $.initializer_list))),
          // A pointer or reference declarator takes the parameter list that follows its name, so `Foo* p(nullptr);`
          // would otherwise read only as a function taking a parameter of type `nullptr`. These alternatives reduce the
          // declarator before the argument list instead: outranking the function and expression readings when no
          // parameter list holds the argument, and as a last resort otherwise, as in `const T& r(*p);`.
          // `&&` takes only the last-resort alternative, since `ok && check(this->x);` is a common expression statement.
          prec.dynamic(
            PREC.KEYWORD_ARGUMENT_INITIALIZATION,
            seq(
              field(
                'declarator',
                choice(
                  alias($.argument_initialized_pointer_declarator, $.pointer_declarator),
                  alias($.argument_initialized_reference_declarator, $.reference_declarator)
                )
              ),
              field('value', alias($.keyword_argument_list, $.argument_list))
            )
          ),
          prec.dynamic(
            PREC.POINTER_ARGUMENT_INITIALIZATION,
            seq(field('declarator', $._argument_initialized_declarator), field('value', $.argument_list))
          )
        ),

      _initializer_value: ($) => choice($.expression, $.initializer_list, $._conditional_initializer),

      _conditional_initializer: () =>
        choice(
          alias(sym('preproc_if_in_initializer'), sym('preproc_if')),
          alias(sym('preproc_ifdef_in_initializer'), sym('preproc_ifdef'))
        ),

      preproc_if_in_initializer: () => initializerIf(sym('_initializer_conditional_body')),

      preproc_ifdef_in_initializer: () => initializerIfdef(sym('_initializer_conditional_body')),

      preproc_else_in_initializer: () => initializerElse(optional(sym('_initializer_branch_content'))),

      preproc_elif_in_initializer: () => initializerElif(optional(sym('_initializer_branch_content'))),

      preproc_elifdef_in_initializer: () => initializerElifdef(optional(sym('_initializer_branch_content'))),

      preproc_if_without_initializer: () => initializerIf(emptyInitializerBody()),

      preproc_ifdef_without_initializer: () => initializerIfdef(emptyInitializerBody()),

      preproc_else_without_initializer: () => initializerElse(repeat(sym('_nested_empty_initializer_content'))),

      preproc_elif_without_initializer: () => initializerElif(repeat(sym('_nested_empty_initializer_content'))),

      preproc_elifdef_without_initializer: () => initializerElifdef(repeat(sym('_nested_empty_initializer_content'))),

      _empty_initializer_conditional: ($) =>
        seq(sym('_empty_initializer_start'), $._nested_empty_initializer_conditional),

      _nested_empty_initializer_conditional: () =>
        choice(
          alias(sym('preproc_if_without_initializer'), sym('preproc_if')),
          alias(sym('preproc_ifdef_without_initializer'), sym('preproc_ifdef'))
        ),

      _initializer_nonconditional_directive: ($) =>
        choice($.preproc_include, $.preproc_def, $.preproc_function_def, $.preproc_call),

      _empty_initializer_content: ($) =>
        choice($._empty_initializer_conditional, $._initializer_nonconditional_directive),

      _nested_empty_initializer_content: ($) =>
        choice($._nested_empty_initializer_conditional, $._initializer_nonconditional_directive),

      _initializer_branch_content: ($) => choice($._initializer_branch_value, repeat1($._empty_initializer_content)),

      _initializer_branch_value: ($) =>
        seq(repeat($._empty_initializer_content), $._initializer_value, repeat($._empty_initializer_content)),

      _initializer_conditional_body: ($) =>
        choice(
          seq($._initializer_branch_value, initializerFollowingArms()),
          seq(
            repeat($._empty_initializer_content),
            repeat(field('alternative', $._initializer_empty_elif)),
            choice(
              seq(field('alternative', $._initializer_value_elif), initializerFollowingArms()),
              field('alternative', alias($.preproc_else_with_initializer, sym('preproc_else')))
            )
          )
        ),

      _initializer_elif: () =>
        choice(
          alias(sym('preproc_elif_in_initializer'), sym('preproc_elif')),
          alias(sym('preproc_elifdef_in_initializer'), sym('preproc_elifdef'))
        ),

      _initializer_empty_elif: () =>
        choice(
          alias(sym('preproc_elif_without_value'), sym('preproc_elif')),
          alias(sym('preproc_elifdef_without_value'), sym('preproc_elifdef'))
        ),

      _initializer_value_elif: () =>
        choice(
          alias(sym('preproc_elif_with_initializer'), sym('preproc_elif')),
          alias(sym('preproc_elifdef_with_initializer'), sym('preproc_elifdef'))
        ),

      _empty_initializer_elif: () =>
        choice(
          alias(sym('preproc_elif_without_initializer'), sym('preproc_elif')),
          alias(sym('preproc_elifdef_without_initializer'), sym('preproc_elifdef'))
        ),

      preproc_else_with_initializer: () => initializerElse(sym('_initializer_branch_value')),

      preproc_elif_with_initializer: () => initializerElif(sym('_initializer_branch_value')),

      preproc_elifdef_with_initializer: () => initializerElifdef(sym('_initializer_branch_value')),

      preproc_elif_without_value: () => initializerElif(repeat(sym('_empty_initializer_content'))),

      preproc_elifdef_without_value: () => initializerElifdef(repeat(sym('_empty_initializer_content'))),

      // After a comma, a declaration cannot be the call through a function pointer `x * (*fp)(this);`, so the forms that
      // only take the fallback above take the keyword reading too, as in `Foo* k, *(*l)(nullptr);`.
      later_keyword_argument_init_declarator: ($) =>
        prec.dynamic(
          PREC.KEYWORD_ARGUMENT_INITIALIZATION,
          seq(
            field(
              'declarator',
              choice(
                alias($.parenthesized_argument_initialized_pointer_declarator, $.pointer_declarator),
                alias($.parenthesized_argument_initialized_reference_declarator, $.reference_declarator),
                alias($.argument_initialized_rvalue_reference_declarator, $.reference_declarator)
              )
            ),
            field('value', alias($.keyword_argument_list, $.argument_list))
          )
        ),

      // The fallback also takes `&&` and declarators around a parenthesized one, which the keyword reading leaves out
      // because `ok && check(this->x);` and `x * (*fp)(this);` are common expression statements.
      _argument_initialized_declarator: ($) =>
        choice(
          alias($.argument_initialized_pointer_declarator, $.pointer_declarator),
          alias($.argument_initialized_reference_declarator, $.reference_declarator),
          alias($.parenthesized_argument_initialized_pointer_declarator, $.pointer_declarator),
          alias($.parenthesized_argument_initialized_reference_declarator, $.reference_declarator),
          alias($.argument_initialized_rvalue_reference_declarator, $.reference_declarator)
        ),

      argument_initialized_pointer_declarator: ($) =>
        withPointerDeclarator(
          $,
          choice(
            $._argument_initialized_name,
            alias($.argument_initialized_pointer_declarator, $.pointer_declarator),
            alias($.argument_initialized_reference_declarator, $.reference_declarator)
          )
        ),
      argument_initialized_reference_declarator: ($) =>
        prec.dynamic(
          1,
          prec.right(withReferenceDeclarator($, $._argument_initialized_name, choice(...LVALUE_REFERENCE_OPERATORS)))
        ),
      _argument_initialized_name: ($) => choice($._contextual_identifier, $.qualified_identifier),
      parenthesized_argument_initialized_pointer_declarator: ($) =>
        withPointerDeclarator(
          $,
          choice(
            $.parenthesized_declarator,
            alias($.parenthesized_argument_initialized_pointer_declarator, $.pointer_declarator)
          )
        ),
      parenthesized_argument_initialized_reference_declarator: ($) =>
        prec.dynamic(
          1,
          prec.right(withReferenceDeclarator($, $.parenthesized_declarator, choice(...LVALUE_REFERENCE_OPERATORS)))
        ),
      argument_initialized_rvalue_reference_declarator: ($) =>
        prec.dynamic(
          1,
          prec.right(
            withReferenceDeclarator(
              $,
              choice($._argument_initialized_name, $.parenthesized_declarator),
              choice('&&', 'and')
            )
          )
        ),

      // A single argument that starts with a keyword that no parameter starts with (see
      // test/unit/expressionKeywordParameter.test.ts): an expression that starts with one, possibly followed by calls,
      // subscripts, and member accesses, as in `this->next`.
      keyword_argument_list: ($) => seq('(', $._keyword_led_expression, ')'),

      _keyword_led_expression: ($) =>
        choice(
          $._keyword_led_postfix_expression,
          alias($.keyword_delete_expression, $.delete_expression),
          alias($.keyword_co_await_expression, $.co_await_expression),
          alias($.keyword_unary_expression, $.unary_expression),
          alias($.keyword_sizeof_expression, $.sizeof_expression)
        ),

      // Calls, subscripts, and member accesses attach only to these, not to a prefix keyword's expression, so that
      // `not check()` reads as `not (check())`.
      _keyword_led_postfix_expression: ($) =>
        choice(
          $._keyword_primary_expression,
          alias($.keyword_led_call_expression, $.call_expression),
          alias($.keyword_led_subscript_expression, $.subscript_expression),
          alias($.keyword_led_field_expression, $.field_expression)
        ),

      _keyword_primary_expression: ($) =>
        choice(
          $.null,
          $.true,
          $.false,
          $.this,
          $.alignof_expression,
          $.offsetof_expression,
          $.generic_expression,
          $.new_expression,
          $.requires_expression,
          $.builtin_available_expression,
          $.named_cast_expression,
          $.typeid_expression
        ),

      keyword_led_call_expression: ($) =>
        prec.dynamic(
          1,
          prec(
            PREC.CALL,
            seq(field('function', $._keyword_led_postfix_expression), field('arguments', $.argument_list))
          )
        ),
      keyword_led_subscript_expression: ($) =>
        prec(
          PREC.SUBSCRIPT,
          seq(field('argument', $._keyword_led_postfix_expression), field('indices', $.subscript_argument_list))
        ),
      keyword_led_field_expression: ($) =>
        seq(
          prec(
            PREC.FIELD,
            seq(field('argument', $._keyword_led_postfix_expression), field('operator', choice('.', '->')))
          ),
          field('field', fieldExpressionMember($))
        ),
      // A prefix keyword takes only a postfix or primary operand here, so that `not x + 1` ends the keyword reading and
      // keeps the precedence it has elsewhere instead of reading as `not (x + 1)`.
      keyword_unary_expression: ($) =>
        prec.left(PREC.UNARY, seq(field('operator', choice('not', 'compl')), field('argument', $._keyword_operand))),
      keyword_co_await_expression: ($) =>
        prec.left(PREC.UNARY, seq(field('operator', 'co_await'), field('argument', $._keyword_operand))),
      keyword_sizeof_expression: ($) =>
        prec.left(PREC.SIZEOF, seq('sizeof', choice(field('value', $._keyword_operand), sizeofTypeOperand($)))),
      keyword_delete_expression: ($) =>
        seq(choice(seq(optional('::'), 'delete'), $._array_delete_operator), $._keyword_operand),
      // Every primary and postfix expression form, plus `++`/`--` and `new`, so that which operand follows the keyword
      // does not decide between the variable and expression readings.
      _keyword_operand: ($) =>
        choice(
          $._contextual_identifier,
          $.qualified_identifier,
          $.template_function,
          $.number_literal,
          $.user_defined_literal,
          $.string_literal,
          $.raw_string_literal,
          $.concatenated_string,
          $.char_literal,
          $._keyword_primary_expression,
          $.parenthesized_expression,
          $.fold_expression,
          $.compound_literal_expression,
          $.va_arg_expression,
          $.lambda_expression,
          $.splice_expression,
          $.call_expression,
          $.field_expression,
          $.subscript_expression,
          $.update_expression
        ),

      operator_cast: ($) =>
        prec.dynamic(
          3,
          prec.right(1, seq('operator', $._declaration_specifiers, field('declarator', $._abstract_declarator)))
        ),

      // Avoid ambiguity between compound statement and initializer list in a construct like:
      //   A b {};
      compound_statement: (_, original = missingOriginalRule()) => prec(-1, original),

      enumerator: ($) =>
        seq(
          field(
            'name',
            choice($.identifier, alias(choice('va_arg', '__builtin_va_arg', 'typeof', 'typeof_unqual'), $.identifier))
          ),
          repeat($.attribute_specifier),
          repeat($.attribute_declaration),
          optional(seq('=', field('value', $.expression)))
        ),
      _initializer_element: ($, original = missingOriginalRule()) => choice(original, $.parameter_pack_expansion),

      initializer_pair: ($, original = missingOriginalRule()) =>
        choice(
          ...ruleMembers(original, 'CHOICE').map((alternative) =>
            seq(
              ...ruleMembers(alternative, 'SEQ').map((member) =>
                member.type === 'FIELD' && member.name === 'value'
                  ? field('value', choice(member.content, $._conditional_initializer, $.parameter_pack_expansion))
                  : member
              )
            )
          ),
          seq(field('designator', $.field_designator), field('value', $.initializer_list))
        ),

      field_initializer_list: ($) => seq(':', $._field_initializer_sequence),

      _field_initializer_sequence: ($) =>
        choice(
          seq(
            $.field_initializer,
            optional(choice(seq(',', $._field_initializer_sequence), $._field_initializer_conditionals))
          ),
          $._field_initializer_conditionals
        ),

      _field_initializer_conditionals: ($) =>
        seq(
          $._field_initializer_conditional,
          optional(choice($._field_initializer_sequence, seq(',', $._field_initializer_sequence)))
        ),

      _field_initializer_conditional: () =>
        choice(
          alias(sym('preproc_if_in_field_initializer_list'), sym('preproc_if')),
          alias(sym('preproc_ifdef_in_field_initializer_list'), sym('preproc_ifdef'))
        ),

      _field_initializer_branch: ($) =>
        choice(
          seq($._field_initializer_sequence, optional(',')),
          seq(',', optional(seq($._field_initializer_sequence, optional(','))))
        ),

      ...preprocIf('_in_field_initializer_list', () => sym('_field_initializer_branch'), 0, false),

      field_initializer: ($) =>
        prec(
          1,
          seq(
            choice(
              $._field_identifier,
              $.pack_index_type,
              $.template_method,
              alias($.qualified_field_identifier, $.qualified_identifier)
            ),
            choice($.initializer_list, $.argument_list),
            optional('...')
          )
        ),

      _field_declaration_list_item: ($, original = missingOriginalRule()) => choice(original, ...cppClassMembers($)),

      field_declaration: ($) =>
        seq(
          $._declaration_specifiers,
          commaSep(
            seq(
              field('declarator', $._field_declarator),
              optional(
                choice(
                  $.bitfield_clause,
                  field('default_value', $.initializer_list),
                  seq('=', field('default_value', $._initializer_value))
                )
              )
            )
          ),
          optional($.attribute_specifier),
          ';'
        ),

      inline_method_definition: ($) =>
        seq(
          $._declaration_specifiers,
          field('declarator', $._field_declarator),
          choice(
            field('body', choice($.compound_statement, $.try_statement)),
            $.default_method_clause,
            $.delete_method_clause,
            $.pure_virtual_clause
          )
        ),

      _constructor_specifiers: ($) => choice($._declaration_modifiers, $.explicit_function_specifier),

      operator_cast_definition: ($) =>
        seq(
          repeat($._constructor_specifiers),
          field(
            'declarator',
            choice($.operator_cast, alias($.qualified_operator_cast_identifier, $.qualified_identifier))
          ),
          choice(field('body', choice($.compound_statement, $.try_statement)), $.delete_method_clause)
        ),

      operator_cast_declaration: ($) =>
        prec(
          1,
          seq(
            repeat($._constructor_specifiers),
            field(
              'declarator',
              choice($.operator_cast, alias($.qualified_operator_cast_identifier, $.qualified_identifier))
            ),
            optional(seq('=', field('default_value', $.expression))),
            ';'
          )
        ),

      constructor_try_statement: ($) =>
        seq('try', optional($.field_initializer_list), field('body', $.compound_statement), repeat1($.catch_clause)),

      constructor_or_destructor_definition: ($) =>
        seq(
          repeat($._constructor_specifiers),
          field('declarator', $.function_declarator),
          choice(
            seq(optional($.field_initializer_list), field('body', $.compound_statement)),
            alias($.constructor_try_statement, $.try_statement),
            $.default_method_clause,
            $.delete_method_clause,
            $.pure_virtual_clause
          )
        ),

      constructor_or_destructor_declaration: ($) =>
        seq(repeat($._constructor_specifiers), field('declarator', $.function_declarator), ';'),

      // Outranks the call expression in `X::~X() = default;`, whose assignment reading lexes `default` as an identifier.
      default_method_clause: () => prec.dynamic(1, seq('=', 'default', ';')),
      // The precedences read `= delete("reason")` as the clause rather than as a delete-expression of a string, both within
      // a parse state and against the assignment reading of `A::A() = delete("reason");`.
      delete_method_clause: ($) =>
        prec.dynamic(1, prec(1, seq('=', 'delete', optional(seq('(', field('message', $._string), ')')), ';'))),
      pure_virtual_clause: () => seq('=', /0/, ';'),

      friend_declaration: ($) =>
        seq(
          repeat(choice($.attribute_declaration, $.attribute_specifier)),
          optional(seq('constexpr', repeat($.attribute_specifier))),
          'friend',
          choice(
            $.declaration,
            $.function_definition,
            alias($.operator_cast_declaration, $.declaration),
            seq(choice(seq(optional(choice('class', 'struct', 'union')), $._class_name), $.pack_index_type), ';')
          )
        ),

      access_specifier: () => choice('public', 'private', 'protected'),

      _unattributed_declarator: ($, original = missingOriginalRule()) =>
        choice(
          original,
          alias(choice(...CONTEXTUAL_IDENTIFIER_NAMES), $.identifier),
          $.reference_declarator,
          alias($.qualified_pointer_declarator, $.qualified_identifier),
          $.qualified_identifier,
          $.template_function,
          $.operator_name,
          $.destructor_name,
          $.structured_binding_declarator
        ),

      _unattributed_field_declarator: ($, original = missingOriginalRule()) =>
        choice(
          original,
          alias($.reference_field_declarator, $.reference_declarator),
          alias($.qualified_pointer_field_declarator, $.qualified_identifier),
          $.template_method,
          $.operator_name
        ),

      _unattributed_type_declarator: ($, original = missingOriginalRule()) =>
        choice(
          original,
          alias($.reference_type_declarator, $.reference_declarator),
          alias($.qualified_pointer_type_declarator, $.qualified_identifier)
        ),

      _abstract_declarator: ($, original = missingOriginalRule()) =>
        choice(
          original,
          $.abstract_reference_declarator,
          alias($.abstract_qualified_pointer_declarator, $.qualified_identifier)
        ),

      reference_declarator: ($) => prec.dynamic(1, prec.right(withReferenceDeclarator($, $._declarator))),
      pointer_declarator: ($, original = missingOriginalRule()) =>
        prec.dynamic(1, withPointerDeclarator($, undefined, original)),
      pointer_field_declarator: ($, original = missingOriginalRule()) => withPointerDeclarator($, undefined, original),
      pointer_type_declarator: ($, original = missingOriginalRule()) => withPointerDeclarator($, undefined, original),
      abstract_pointer_declarator: ($, original = missingOriginalRule()) =>
        withPointerDeclarator($, undefined, original),

      qualified_pointer_declarator: ($) => pointerToMember($, $.qualified_pointer_declarator, $.pointer_declarator),
      qualified_pointer_field_declarator: ($) =>
        pointerToMember(
          $,
          $.qualified_pointer_field_declarator,
          alias($.pointer_field_declarator, $.pointer_declarator)
        ),
      qualified_pointer_type_declarator: ($) =>
        pointerToMember($, $.qualified_pointer_type_declarator, alias($.pointer_type_declarator, $.pointer_declarator)),
      abstract_qualified_pointer_declarator: ($) =>
        pointerToMember($, $.abstract_qualified_pointer_declarator, $.abstract_pointer_declarator),
      reference_field_declarator: ($) => prec.dynamic(1, prec.right(withReferenceDeclarator($, $._field_declarator))),
      reference_type_declarator: ($) => prec.dynamic(1, prec.right(withReferenceDeclarator($, $._type_declarator))),

      abstract_reference_declarator: ($) => prec.right(withReferenceDeclarator($, optional($._abstract_declarator))),

      structured_binding_declarator: ($) =>
        prec.dynamic(
          PREC.STRUCTURED_BINDING,
          seq('[', commaSep1(seq(optional('...'), $._contextual_identifier, repeat($.attribute_declaration))), ']')
        ),

      ref_qualifier: () => choice(...REFERENCE_OPERATORS),

      _function_declarator_seq: ($) =>
        seq($._function_declarator_core, optional($._function_postfix), repeat($.contract_specifier)),

      _function_declarator_core: ($) =>
        seq(
          field('parameters', $.parameter_list),
          optional($._function_attributes_start),
          optional($.ref_qualifier),
          optional($._function_exception_specification),
          optional($._function_attributes_end),
          optional($.trailing_return_type)
        ),

      // A parameter that starts with an expression keyword, which lexes as a type name where no keyword is expected, so
      // `int (*p)(nullptr);` and `long(n)(sizeof(b));` would otherwise read as functions taking parameters of those types;
      // as a parameter the keyword is expected, and the parameter it starts weighs so little that the function reading
      // loses, or dies at the tokens that follow it.
      expression_keyword_parameter: ($) =>
        prec.dynamic(
          PREC.EXPRESSION_KEYWORD_PARAMETER,
          seq(
            optional('::'),
            field(
              'type',
              alias(
                choice(
                  'nullptr',
                  'NULL',
                  $.true,
                  $.false,
                  'sizeof',
                  'alignof',
                  '_Alignof',
                  '__alignof__',
                  '__alignof',
                  '_alignof',
                  'offsetof',
                  '_Generic',
                  '__builtin_available',
                  'asm',
                  '__asm__',
                  '__asm',
                  'new',
                  'delete',
                  'co_await',
                  'requires',
                  'static_cast',
                  'dynamic_cast',
                  'const_cast',
                  'reinterpret_cast',
                  'typeid',
                  'noexcept',
                  'not',
                  'compl'
                ),
                sym('type_identifier')
              )
            )
          )
        ),

      _function_attributes_start: ($) =>
        prec(
          1,
          choice(
            seq(repeat1($.attribute_specifier), repeat($.type_qualifier)),
            seq(repeat($.attribute_specifier), repeat1($.type_qualifier))
          )
        ),

      _function_exception_specification: ($) =>
        choice($.noexcept, $.throw_specifier, alias($._declarator_macro_specifier, $.macro_specifier)),

      // An unexpanded macro in place of the exception specification, as in `int f() NOEXCEPT {}`. The scanner admits only
      // a name that what follows shows to belong to the declarator (see `scan_declarator_macro_name`); it ranks below
      // any reading without the macro.
      _declarator_macro_specifier: ($) =>
        prec.dynamic(-2, field('name', alias(sym('_declarator_macro_name'), $.identifier))),

      _function_attributes_end: ($) =>
        prec.right(
          seq(
            optional($.gnu_asm_expression),
            choice(
              seq(repeat1($.attribute_specifier), repeat($.attribute_declaration)),
              seq(repeat($.attribute_specifier), repeat1($.attribute_declaration))
            )
          )
        ),

      _function_postfix: ($) => prec.right(choice(repeat1($.virtual_specifier), $.requires_clause)),

      contract_specifier: ($) =>
        choice(
          seq('pre', repeat($.attribute_declaration), '(', field('condition', $.expression), ')'),
          seq(
            'post',
            repeat($.attribute_declaration),
            '(',
            optional(seq(field('result', $._contextual_identifier), repeat($.attribute_declaration), ':')),
            field('condition', $.expression),
            ')'
          )
        ),

      parenthesized_declarator: ($) => prec.dynamic(PREC.PAREN_DECLARATOR, parenthesizedDeclarator($, $._declarator)),
      parenthesized_field_declarator: ($) =>
        prec.dynamic(PREC.PAREN_DECLARATOR, parenthesizedDeclarator($, $._field_declarator)),
      parenthesized_type_declarator: ($) =>
        prec.dynamic(PREC.PAREN_DECLARATOR, parenthesizedDeclarator($, $._type_declarator)),
      abstract_parenthesized_declarator: ($) => prec(1, parenthesizedDeclarator($, $._abstract_declarator)),
      _initialized_parenthesized_declarator: ($) =>
        parenthesizedDeclarator($, alias($._initialized_parenthesized_content, $._declarator)),

      function_declarator: ($) => prec.dynamic(1, seq(field('declarator', $._declarator), $._function_declarator_seq)),

      // Parentheses around a pointer before a parameter list or an array bound, as in `int (*pf)()` and `int (*a)[3]`,
      // are required, so unlike other parenthesized declarators this one carries no PREC.PAREN_DECLARATOR penalty. It is
      // used only where the declaration reading is certain (see `parameter_declaration` and `declaration`).
      parenthesized_pointer_declarator: ($) =>
        seq(
          '(',
          choice(
            field('declarator', $.pointer_declarator),
            field('declarator', alias($.required_parentheses_pointer_declarator, $.pointer_declarator)),
            field('declarator', alias($.qualified_pointer_declarator, $.qualified_identifier)),
            seq(
              optional($.ms_call_modifier),
              field(
                'declarator',
                choice(
                  $.reference_declarator,
                  alias($.required_parentheses_reference_declarator, $.reference_declarator),
                  alias($.parenthesized_pointer_declarator, $.parenthesized_declarator)
                )
              )
            )
          ),
          ')'
        ),

      // A declarator that needs parentheses, possibly behind pointers and references, as in `Foo *(*f)(Bar)`,
      // `int (*(*fpa)[3])();`, and `int (&(*rg)())[3];`.
      _required_parentheses_declarator: ($) =>
        choice(
          alias($.required_parentheses_function_declarator, $.function_declarator),
          alias($.required_parentheses_array_declarator, $.array_declarator),
          alias($.required_parentheses_pointer_declarator, $.pointer_declarator),
          alias($.required_parentheses_reference_declarator, $.reference_declarator)
        ),

      required_parentheses_pointer_declarator: ($) => withPointerDeclarator($, $._required_parentheses_declarator),
      required_parentheses_reference_declarator: ($) =>
        prec.dynamic(1, prec.right(withReferenceDeclarator($, $._required_parentheses_declarator))),

      required_parentheses_function_declarator: ($) =>
        prec.dynamic(
          PREC.FUNCTION_OVER_DIRECT_INITIALIZATION,
          seq(
            field('declarator', alias($.parenthesized_pointer_declarator, $.parenthesized_declarator)),
            $._function_declarator_seq
          )
        ),

      // Nested for further dimensions, as in `int (*a)[3][5]`.
      required_parentheses_array_declarator: ($) =>
        withDeclarator(
          C.grammar.rules.array_declarator,
          choice(
            alias($.parenthesized_pointer_declarator, $.parenthesized_declarator),
            alias($.required_parentheses_array_declarator, $.array_declarator)
          )
        ),

      required_parentheses_init_declarator: ($) =>
        choice(
          seq(
            field('declarator', $._built_in_parenthesized_declarator),
            choice(seq('=', field('value', $._initializer_value)), field('value', $.initializer_list))
          ),
          seq(field('declarator', $._direct_initialized_declarator), field('value', $.argument_list))
        ),

      // Each shape here has a function form of the same tokens: a parenthesized name only bare
      // (`built_in_parenthesized_function_declarator`), the others also behind pointers and references.
      _direct_initialized_declarator: ($) =>
        choice(
          $._direct_initialized_parenthesized_declarator,
          alias($.built_in_parenthesized_declarator, $.parenthesized_declarator)
        ),

      // The direct initialization competing with a required-parentheses function declarator of the same tokens, behind
      // the same pointers and references, so that `int *(*p)(nullptr);` stays a direct initialization like
      // `int (*p)(nullptr);`.
      _direct_initialized_parenthesized_declarator: ($) =>
        choice(
          alias($.parenthesized_pointer_declarator, $.parenthesized_declarator),
          alias($.direct_initialized_pointer_declarator, $.pointer_declarator),
          alias($.direct_initialized_reference_declarator, $.reference_declarator)
        ),

      direct_initialized_pointer_declarator: ($) =>
        withPointerDeclarator($, $._direct_initialized_parenthesized_declarator),
      direct_initialized_reference_declarator: ($) =>
        prec.dynamic(1, prec.right(withReferenceDeclarator($, $._direct_initialized_parenthesized_declarator))),

      function_field_declarator: ($) =>
        prec.dynamic(1, seq(field('declarator', $._field_declarator), $._function_declarator_seq)),

      function_type_declarator: ($) =>
        prec(1, seq(field('declarator', $._type_declarator), $._function_declarator_seq)),

      abstract_function_declarator: ($) =>
        prec(1, seq(field('declarator', optional($._abstract_declarator)), $._function_declarator_seq)),

      trailing_return_type: ($) => seq('->', alias($._trailing_return_type_descriptor, $.type_descriptor)),
      _trailing_return_type_descriptor: ($) =>
        prec(
          1,
          withDeclarator(C.grammar.rules.type_descriptor, optional(prec.right(1, $._trailing_abstract_declarator)))
        ),

      _trailing_abstract_declarator: ($) =>
        choice(
          alias($._trailing_abstract_pointer_declarator, $.abstract_pointer_declarator),
          alias($._trailing_abstract_function_declarator, $.abstract_function_declarator),
          alias($._trailing_abstract_array_declarator, $.abstract_array_declarator),
          alias($._trailing_abstract_parenthesized_declarator, $.abstract_parenthesized_declarator),
          alias($._trailing_abstract_reference_declarator, $.abstract_reference_declarator),
          alias($._trailing_abstract_qualified_pointer_declarator, $.qualified_identifier)
        ),
      _trailing_abstract_pointer_declarator: ($) => {
        const prefix = seq(
          optional(prec.dynamic(3, $.ms_call_modifier)),
          '*',
          repeat($.attribute_declaration),
          repeat($.ms_pointer_modifier),
          repeat($.type_qualifier)
        );
        return choice(
          prec.dynamic(2, seq(prefix, field('declarator', prec.right(1, $._trailing_abstract_declarator)))),
          prec.dynamic(1, seq(prefix, prec(1, blank())))
        );
      },
      _trailing_abstract_function_declarator: ($) =>
        prec(1, seq(field('declarator', optional($._trailing_abstract_declarator)), $._function_declarator_core)),
      _trailing_abstract_array_declarator: ($) =>
        prec.dynamic(
          1,
          withDeclarator(
            C.grammar.rules.abstract_array_declarator,
            optional(prec.right(1, $._trailing_abstract_declarator))
          )
        ),
      _trailing_abstract_parenthesized_declarator: ($) =>
        prec(
          1,
          seq(
            '(',
            choice(
              field('declarator', alias($._trailing_abstract_pointer_declarator, $.abstract_pointer_declarator)),
              field('declarator', alias($._trailing_abstract_qualified_pointer_declarator, $.qualified_identifier)),
              seq(
                optional(prec.dynamic(3, $.ms_call_modifier)),
                field(
                  'declarator',
                  choice(
                    alias($._trailing_abstract_function_declarator, $.abstract_function_declarator),
                    alias($._trailing_abstract_array_declarator, $.abstract_array_declarator),
                    alias($._trailing_abstract_parenthesized_declarator, $.abstract_parenthesized_declarator),
                    alias($._trailing_abstract_reference_declarator, $.abstract_reference_declarator)
                  )
                )
              )
            ),
            ')'
          )
        ),
      _trailing_abstract_reference_declarator: ($) =>
        seq(choice(...REFERENCE_OPERATORS), choice(prec.right(1, $._trailing_abstract_declarator), prec(1, blank()))),
      _trailing_abstract_qualified_pointer_declarator: ($) =>
        pointerToMember(
          $,
          $._trailing_abstract_qualified_pointer_declarator,
          alias($._trailing_abstract_pointer_declarator, $.abstract_pointer_declarator),
          3
        ),

      noexcept: ($) => prec.right(seq('noexcept', optional(seq('(', optional($.expression), ')')))),

      throw_specifier: ($) => seq('throw', seq('(', commaSep($.type_descriptor), ')')),

      template_type: ($) => seq(field('name', $._type_identifier), field('arguments', $.template_argument_list)),

      template_method: ($) =>
        seq(field('name', choice($._field_identifier, $.operator_name)), field('arguments', $.template_argument_list)),

      template_function: ($) =>
        seq(field('name', $._contextual_identifier), field('arguments', $.template_argument_list)),

      template_argument_list: ($) =>
        seq(
          '<',
          commaSep(
            choice(
              prec.dynamic(3, alias($._template_argument_type_identifier, $.type_descriptor)),
              prec.dynamic(3, $.type_descriptor),
              prec.dynamic(2, alias($.type_parameter_pack_expansion, $.parameter_pack_expansion)),
              prec.dynamic(1, choice($.expression, $.parameter_pack_expansion))
            )
          ),
          alias(sym('_template_close'), '>')
        ),

      // An unqualified or scoped type name or template-id as a template argument is resolved to a type statically instead
      // of by GLR with `expression`. Nested template argument lists split into enough versions that tree-sitter's version
      // limit could otherwise drop the type interpretation.
      _template_argument_type_identifier: ($) =>
        prec(
          1,
          field(
            'type',
            choice(
              $._type_identifier,
              alias($._template_argument_template_type, $.template_type),
              alias($._template_argument_qualified_type_identifier, $.qualified_identifier)
            )
          )
        ),

      _template_argument_template_type: ($) =>
        prec(1, seq(field('name', $._type_identifier), field('arguments', $.template_argument_list))),

      _template_argument_qualified_type_identifier: ($) =>
        prec(
          1,
          seq(
            $._scope_resolution,
            field(
              'name',
              choice(
                $._type_identifier,
                alias($._template_argument_template_type, $.template_type),
                alias($._template_argument_qualified_type_identifier, $.qualified_identifier)
              )
            )
          )
        ),

      namespace_definition: ($) =>
        seq(
          optional('inline'),
          'namespace',
          repeat(choice($.attribute_declaration, $.attribute_specifier)),
          optional(
            seq(
              field('name', choice($._namespace_identifier, $.nested_namespace_specifier)),
              repeat($.attribute_specifier)
            )
          ),
          field('body', $.declaration_list)
        ),

      namespace_alias_definition: ($) =>
        seq(
          'namespace',
          field('name', $._namespace_identifier),
          '=',
          choice($._namespace_identifier, $.nested_namespace_specifier, $.splice_specifier),
          ';'
        ),

      _namespace_specifier: ($) => seq(optional('inline'), $._namespace_identifier),

      nested_namespace_specifier: ($) =>
        prec(
          1,
          seq(optional($._namespace_specifier), '::', choice($.nested_namespace_specifier, $._namespace_specifier))
        ),

      using_declaration: ($) =>
        seq(
          repeat($.attribute_declaration),
          'using',
          choice(
            seq(
              choice('namespace', 'enum'),
              choice($._contextual_identifier, $.qualified_identifier, $.splice_type_specifier)
            ),
            commaSep1(
              choice(
                $._contextual_identifier,
                $.splice_type_specifier,
                seq(optional('typename'), $.qualified_identifier, optional('...'))
              )
            )
          ),
          ';'
        ),

      linkage_specification: ($) =>
        seq(
          'extern',
          field('value', $.string_literal),
          field('body', choice($.function_definition, $.declaration, $.alias_declaration, $.declaration_list))
        ),

      alias_declaration: ($) =>
        seq(
          'using',
          field('name', $._type_identifier),
          repeat($.attribute_declaration),
          '=',
          field('type', $.type_descriptor),
          ';'
        ),

      static_assert_declaration: ($) =>
        seq(
          'static_assert',
          '(',
          field('condition', $.expression),
          optional(seq(',', field('message', $._string))),
          ')',
          ';'
        ),

      consteval_block_declaration: ($) => seq('consteval', field('body', $.compound_statement)),

      concept_definition: ($) => seq('concept', field('name', $._contextual_identifier), '=', $.expression, ';'),

      _top_level_statement: ($, original = missingOriginalRule()) => withCppStatements($, original),

      _unlabeled_non_case_statement: ($, original = missingOriginalRule()) => withCppStatements($, original),

      _attributed_body_statement: (_, original = missingOriginalRule()) =>
        choice(original, alias(sym('_guard_single'), sym('conditional_if_statement'))),

      _case_body_unattributed_statement: (_, original = missingOriginalRule()) =>
        choice(original, alias(sym('_guard_single'), sym('conditional_if_statement'))),

      labeled_statement: ($, original = missingOriginalRule()) =>
        choice(
          original,
          seq(
            field('label', sym('_statement_identifier')),
            ':',
            alias(sym('_guard_single'), sym('conditional_if_statement'))
          )
        ),

      _single_unattributed_non_case_statement: ($, original = missingOriginalRule()) =>
        choice(withCppStatements($, original), alias(sym('_guard_single'), sym('conditional_if_statement'))),

      switch_statement: ($) =>
        seq(
          'switch',
          field('condition', $.condition_clause),
          field(
            'body',
            choice(
              $._single_statement,
              $.declaration,
              $.type_definition,
              $._empty_declaration,
              $.namespace_alias_definition,
              $.using_declaration,
              $.alias_declaration,
              $.static_assert_declaration
            )
          )
        ),

      while_statement: ($) => seq('while', field('condition', $.condition_clause), field('body', $._single_statement)),

      ...guardedElseRules('', '_top_level_item'),
      ...guardedElseRules('_in_block', '_block_item'),
      ...guardedElseRules('_in_if_block', '_if_block_item'),
      ...guardedElseRules('_single', '_empty_initializer_content'),

      _if_consequence: ($) =>
        field(
          'consequence',
          choice(
            alias($._if_block, $.compound_statement),
            alias($._attributed_if_block, $.attributed_statement),
            alias(sym('_single_noncompound_statement'), sym('statement'))
          )
        ),

      if_statement: ($) =>
        prec.right(
          seq(
            'if',
            choice(
              seq(ifConditionHead($), sym('_if_consequence'), optional(field('alternative', $.else_clause))),
              seq(
                constevalHead(),
                // Seams stay out of consteval blocks, whose only alternative is a braced `else` ([stmt.if]).
                field('consequence', $.compound_statement),
                optional(field('alternative', alias($._consteval_else_clause, $.else_clause)))
              )
            )
          )
        ),

      _consteval_else_clause: ($) => seq('else', $.compound_statement),

      // Using prec(1) instead of prec.dynamic(1) causes issues with the
      // range loop's declaration specifiers if `int` is passed in, it'll
      // always prefer the standard for loop and give us a parse error.
      _for_statement_body: ($, original = missingOriginalRule()) => prec.dynamic(1, original),
      for_range_loop: ($) => seq('for', '(', $._for_range_loop_body, ')', field('body', $._single_statement)),
      _for_range_loop_body: ($) =>
        seq(
          field('initializer', optional($.init_statement)),
          $._declaration_specifiers,
          field('declarator', $._declarator),
          ':',
          field('right', choice($.expression, $.initializer_list))
        ),

      init_statement: ($) => choice($.alias_declaration, $.type_definition, $.declaration, $.expression_statement),

      condition_clause: ($) =>
        seq(
          '(',
          field('initializer', optional($.init_statement)),
          field('value', choice($.expression, $.comma_expression, alias($.condition_declaration, $.declaration))),
          ')'
        ),

      condition_declaration: ($) =>
        choice(
          seq(
            $._declaration_specifiers,
            field('declarator', $._declarator),
            choice(seq('=', field('value', $.expression)), field('value', $.initializer_list))
          ),
          // See the built-in alternative of `declaration`: `if (int (*p)() = f())` declares `p`.
          prec.dynamic(
            PREC.CERTAIN_DECLARATION,
            seq(
              $._built_in_declaration_specifiers,
              field('declarator', $._built_in_parenthesized_declarator),
              choice(seq('=', field('value', $.expression)), field('value', $.initializer_list))
            )
          )
        ),

      return_statement: ($, original = missingOriginalRule()) =>
        seq(choice(original, seq('return', $.initializer_list, ';'))),

      co_return_statement: ($) => seq('co_return', optional($.expression), ';'),

      co_yield_statement: ($) => prec.dynamic(1, seq('co_yield', $.expression, ';')),

      throw_statement: ($) => prec.dynamic(1, seq('throw', optional($.expression), ';')),

      try_statement: ($) => seq('try', field('body', $.compound_statement), repeat1($.catch_clause)),

      catch_clause: ($) =>
        seq(
          'catch',
          field('parameters', alias($._catch_parameter_list, $.parameter_list)),
          field('body', $.compound_statement)
        ),

      _catch_parameter_list: ($) => seq('(', choice($.parameter_declaration, $.variadic_parameter), ')'),

      _expression_not_binary: ($, original = missingOriginalRule()) => choice(...nonBinaryExpressions($, original)),

      _string: ($) => choice($.string_literal, $.raw_string_literal, $.concatenated_string),

      raw_string_literal: () =>
        seq(
          choice('R"', 'LR"', 'uR"', 'UR"', 'u8R"'),
          choice(
            seq(
              field('delimiter', sym('raw_string_delimiter')),
              '(',
              sym('raw_string_content'),
              ')',
              sym('raw_string_delimiter')
            ),
            seq('(', sym('raw_string_content'), ')')
          ),
          '"'
        ),

      subscript_expression: ($) =>
        prec(PREC.SUBSCRIPT, seq(field('argument', $.expression), field('indices', $.subscript_argument_list))),

      subscript_argument_list: ($) =>
        seq('[', commaSep(choice($.expression, $.parameter_pack_expansion, $.initializer_list)), ']'),

      call_expression: ($, original = missingOriginalRule()) =>
        choice(
          prec.dynamic(
            1,
            choice(
              original,
              seq(
                field('function', choice($.primitive_type, seq(optional('typename'), $.splice_type_specifier))),
                field('arguments', $.argument_list)
              )
            )
          ),
          seq(
            field('function', alias(choice('unsigned', 'signed', 'long', 'short'), $.sized_type_specifier)),
            field('arguments', $.argument_list)
          )
        ),

      co_await_expression: ($) =>
        prec.left(PREC.UNARY, seq(field('operator', 'co_await'), field('argument', $.expression))),

      new_expression: ($) =>
        prec.right(
          PREC.NEW,
          seq(
            optional('::'),
            'new',
            field('placement', optional($.argument_list)),
            repeat($._new_type_qualifier),
            field('type', $.type_specifier),
            repeat($._new_type_qualifier),
            field('declarator', optional($._new_declarator)),
            field('arguments', optional(choice($.argument_list, $.initializer_list)))
          )
        ),

      _new_type_qualifier: ($) => alias(choice('const', 'volatile'), $.type_qualifier),

      // new-declarator: ptr-operator new-declarator? | noptr-new-declarator ([expr.new]). The `&` and `&&` operators
      // are left out, since a new-type-id must denote an object type.
      _new_declarator: ($) => choice(alias($.new_pointer_declarator, $.abstract_pointer_declarator), $.new_declarator),
      new_pointer_declarator: ($) =>
        prec.right(
          seq(
            optional(prec.dynamic(2, $.ms_call_modifier)),
            '*',
            repeat($.attribute_declaration),
            repeat($.ms_pointer_modifier),
            repeat($.type_qualifier),
            field('declarator', optional($._new_declarator))
          )
        ),
      new_declarator: ($) => prec.right(seq('[', field('length', $.expression), ']', optional($.new_declarator))),

      _array_delete_operator: () => prec(PREC.LAMBDA + 1, seq(optional('::'), 'delete', '[', ']')),

      delete_expression: ($) => seq(choice(seq(optional('::'), 'delete'), $._array_delete_operator), $.expression),

      field_expression: ($) =>
        seq(
          prec(PREC.FIELD, seq(field('argument', $.expression), field('operator', choice('.', '->')))),
          field('field', fieldExpressionMember($))
        ),

      type_requirement: ($) => seq('typename', $._class_name),

      compound_requirement: ($) =>
        seq('{', $.expression, '}', optional('noexcept'), optional($.trailing_return_type), ';'),

      _requirement: ($) =>
        choice(alias($.expression_statement, sym('simple_requirement')), $.type_requirement, $.compound_requirement),

      requirement_seq: ($) => seq('{', repeat($._requirement), '}'),

      constraint_conjunction: ($) =>
        prec.left(
          PREC.LOGICAL_AND,
          seq(
            field('left', $._requirement_clause_constraint),
            field('operator', choice('&&', 'and')),
            field('right', $._requirement_clause_constraint)
          )
        ),

      constraint_disjunction: ($) =>
        prec.left(
          PREC.LOGICAL_OR,
          seq(
            field('left', $._requirement_clause_constraint),
            field('operator', choice('||', 'or')),
            field('right', $._requirement_clause_constraint)
          )
        ),

      _requirement_clause_constraint: ($) =>
        choice(
          $.true,
          $.false,
          $._class_name,
          $.fold_expression,
          $.pack_index_expression,
          $.lambda_expression,
          $.requires_expression,

          seq('(', $.expression, ')'),

          $.constraint_conjunction,
          $.constraint_disjunction
        ),

      requires_clause: ($) => seq('requires', field('constraint', $._requirement_clause_constraint)),

      requires_parameter_list: ($) =>
        seq(
          '(',
          commaSep(choice($.parameter_declaration, $.optional_parameter_declaration, $.variadic_parameter_declaration)),
          ')'
        ),

      requires_expression: ($) =>
        seq(
          'requires',
          field('parameters', optional(alias($.requires_parameter_list, $.parameter_list))),
          field('requirements', $.requirement_seq)
        ),

      lambda_specifier: () => choice('static', 'constexpr', 'consteval', 'mutable'),

      lambda_declarator: ($) =>
        choice(
          seq(
            repeat($.attribute_declaration),
            field('parameters', $.parameter_list),
            repeat($.lambda_specifier),
            optional($._function_exception_specification),
            repeat($.attribute_declaration),
            optional($.trailing_return_type),
            optional($.requires_clause),
            repeat($.contract_specifier)
          ),

          seq(repeat1($.attribute_declaration), repeat($.contract_specifier)),
          repeat1($.contract_specifier),
          seq(repeat($.attribute_declaration), $.trailing_return_type, repeat($.contract_specifier)),
          seq(
            repeat($.attribute_declaration),
            $._function_exception_specification,
            repeat($.attribute_declaration),
            optional($.trailing_return_type),
            repeat($.contract_specifier)
          ),
          seq(
            repeat($.attribute_declaration),
            repeat1($.lambda_specifier),
            optional($._function_exception_specification),
            repeat($.attribute_declaration),
            optional($.trailing_return_type),
            repeat($.contract_specifier)
          )
        ),

      lambda_expression: ($) =>
        seq(
          field('captures', $.lambda_capture_specifier),
          optional(
            seq(
              field('template_parameters', $.template_parameter_list),
              optional(field('constraint', $.requires_clause))
            )
          ),
          optional(field('declarator', $.lambda_declarator)),
          field('body', $.compound_statement)
        ),

      lambda_capture_specifier: ($) =>
        prec(
          PREC.LAMBDA,
          seq(
            '[',
            choice(
              $.lambda_default_capture,
              commaSep($._lambda_capture),
              seq($.lambda_default_capture, ',', commaSep1($._lambda_capture))
            ),
            ']'
          )
        ),

      lambda_default_capture: () => choice('=', ...LVALUE_REFERENCE_OPERATORS),

      _lambda_capture_identifier: ($) =>
        seq(
          optional(choice(...LVALUE_REFERENCE_OPERATORS)),
          choice(
            $._contextual_identifier,
            $.qualified_identifier,
            alias($.identifier_parameter_pack_expansion, $.parameter_pack_expansion)
          )
        ),

      lambda_capture_initializer: ($) =>
        seq(
          optional(choice(...LVALUE_REFERENCE_OPERATORS)),
          optional('...'),
          field('left', $._contextual_identifier),
          '=',
          field('right', $.expression)
        ),

      _lambda_capture: ($) =>
        choice(seq(optional('*'), $.this), $._lambda_capture_identifier, $.lambda_capture_initializer),

      _fold_operator: () => choice(...FOLD_OPERATORS),
      _unary_left_fold: ($) =>
        seq(field('left', '...'), field('operator', $._fold_operator), field('right', $.expression)),
      _unary_right_fold: ($) =>
        choice(
          ...FOLD_OPERATORS.map((operator) =>
            seq(field('left', assignmentFoldOperand($, operator)), field('operator', operator), field('right', '...'))
          )
        ),
      _binary_fold: ($) =>
        choice(
          ...FOLD_OPERATORS.map((operator) =>
            seq(
              field('left', assignmentFoldOperand($, operator)),
              field('operator', operator),
              '...',
              operator,
              field('right', $.expression)
            )
          )
        ),

      fold_expression: ($) => seq('(', choice($._unary_right_fold, $._unary_left_fold, $._binary_fold), ')'),

      parameter_pack_expansion: ($) => prec(-1, seq(field('pattern', $.expression), '...')),

      expression_statement: ($, original = missingOriginalRule()) =>
        choice(prec(1, prec.dynamic(1, seq($.pack_index_expression, ';'))), original),

      pack_index_expression: ($) => packIndex($, $._contextual_identifier),

      pack_index_type: ($) => packIndex($, $._type_identifier),

      type_parameter_pack_expansion: ($) => seq(field('pattern', $.type_descriptor), '...'),

      identifier_parameter_pack_expansion: ($) => seq(field('pattern', $._contextual_identifier), '...'),

      sizeof_expression: ($) =>
        prec.right(
          PREC.SIZEOF,
          choice(
            seq('sizeof', choice(field('value', $.expression), sizeofTypeOperand($))),
            seq('sizeof', '...', '(', field('value', $._contextual_identifier), ')'),
            // A size cannot take a postfix operator, so one after `sizeof(ns::x)` makes `ns::x` an expression. This
            // outweighs the type reading of the qualified name together with the postfix expression applied to it.
            prec.dynamic(2, seq('sizeof', field('value', $._sizeof_qualified_postfix_expression)))
          )
        ),

      _sizeof_reference_type_descriptor: ($) =>
        withDeclarator(C.grammar.rules.type_descriptor, $._sizeof_reference_declarator),
      _sizeof_reference_declarator: ($) =>
        prec(
          1,
          choice(
            $.abstract_reference_declarator,
            alias($._sizeof_reference_pointer_declarator, $.abstract_pointer_declarator),
            alias($._sizeof_reference_function_declarator, $.abstract_function_declarator),
            alias($._sizeof_reference_array_declarator, $.abstract_array_declarator),
            alias($._sizeof_reference_parenthesized_declarator, $.abstract_parenthesized_declarator),
            alias($._sizeof_reference_qualified_pointer_declarator, $.qualified_identifier)
          )
        ),
      _sizeof_reference_pointer_declarator: ($) =>
        withPointerDeclarator($, $._sizeof_reference_declarator, C.grammar.rules.abstract_pointer_declarator),
      _sizeof_reference_function_declarator: ($) =>
        prec(1, seq(field('declarator', $._sizeof_reference_declarator), $._function_declarator_seq)),
      _sizeof_reference_array_declarator: ($) =>
        withDeclarator(C.grammar.rules.abstract_array_declarator, $._sizeof_reference_declarator),
      _sizeof_reference_parenthesized_declarator: ($) =>
        prec(1, seq('(', optional($.ms_call_modifier), field('declarator', $._sizeof_reference_declarator), ')')),
      _sizeof_reference_qualified_pointer_declarator: ($) =>
        pointerToMember(
          $,
          $._sizeof_reference_qualified_pointer_declarator,
          alias($._sizeof_reference_pointer_declarator, $.abstract_pointer_declarator)
        ),

      _sizeof_qualified_postfix_expression: ($) =>
        choice(
          alias($.sizeof_operand_call_expression, $.call_expression),
          alias($.sizeof_operand_subscript_expression, $.subscript_expression),
          alias($.sizeof_operand_field_expression, $.field_expression),
          alias($.sizeof_operand_update_expression, $.update_expression)
        ),
      // Outranking `sizeof` itself continues the operand through a following postfix operator instead of ending it there.
      _sizeof_qualified_postfix_base: ($) =>
        prec(
          PREC.CALL,
          choice(
            alias($.parenthesized_qualified_identifier, $.parenthesized_expression),
            $._sizeof_qualified_postfix_expression
          )
        ),
      parenthesized_qualified_identifier: ($) => seq('(', $.qualified_identifier, ')'),
      // Each postfix operator weighs 1 more here than in the generic rule, so that a reading that ends the operand early
      // and applies the remaining operators to the size loses.
      sizeof_operand_call_expression: ($) =>
        prec.dynamic(
          2,
          prec(PREC.CALL, seq(field('function', $._sizeof_qualified_postfix_base), field('arguments', $.argument_list)))
        ),
      sizeof_operand_subscript_expression: ($) =>
        prec.dynamic(
          1,
          prec(
            PREC.SUBSCRIPT,
            seq(field('argument', $._sizeof_qualified_postfix_base), field('indices', $.subscript_argument_list))
          )
        ),
      sizeof_operand_field_expression: ($) =>
        prec.dynamic(
          1,
          seq(
            prec(
              PREC.FIELD,
              seq(field('argument', $._sizeof_qualified_postfix_base), field('operator', choice('.', '->')))
            ),
            field('field', fieldExpressionMember($))
          )
        ),
      sizeof_operand_update_expression: ($) =>
        prec.dynamic(
          1,
          prec.left(
            PREC.UNARY,
            seq(field('argument', $._sizeof_qualified_postfix_base), field('operator', choice('++', '--')))
          )
        ),

      qualified_type_descriptor: ($) =>
        prec(1, field('type', alias($.qualified_type_identifier, $.qualified_identifier))),

      unary_expression: ($, original = missingOriginalRule()) =>
        choice(
          original,
          prec.left(PREC.UNARY, seq(field('operator', choice('not', 'compl')), field('argument', $.expression)))
        ),

      binary_expression: ($, original = missingOriginalRule()) => {
        /** @type {[string, number][]} */
        const table = [['<=>', PREC.THREE_WAY], ...ALTERNATIVE_BINARY_OPERATORS];

        const inherited = ruleMembers(original, 'CHOICE').map((rule) => {
          if (rule.type !== 'PREC_LEFT') return rule;
          const body = rule.content.type === 'PREC_DYNAMIC' ? rule.content.content : rule.content;
          if (body.type !== 'SEQ') return { ...rule, content: body };
          return {
            ...rule,
            content: seq(
              ...body.members.map((member) =>
                member.type === 'FIELD' &&
                member.name === 'operator' &&
                member.content.type === 'STRING' &&
                member.content.value === '>'
                  ? field('operator', choice('>', alias(sym('_split_template_close'), '>')))
                  : member
              )
            ),
          };
        });
        return choice(
          ...inherited,
          ...table.map(([operator, precedence]) => {
            return prec.left(
              precedence,
              seq(field('left', $.expression), field('operator', operator), field('right', $.expression))
            );
          })
        );
      },

      cast_expression: (_, original = missingOriginalRule()) => prec.left(PREC.CAST, original),

      // The compound_statement is added to parse macros taking statements as arguments, e.g. MYFORLOOP(1, 10, i, { foo(i); bar(i); })
      // The operator arguments are added to parse macros taking operators as arguments, e.g. DEFINE_COMPARISON(NE, !=)
      argument_list: ($) => callArgumentList($),

      operator_argument: () =>
        choice(
          'not',
          'compl',
          'or',
          'bitor',
          'xor',
          'not_eq',
          'and_eq',
          'or_eq',
          'xor_eq',
          '+',
          '-',
          '/',
          '%',
          '^',
          '|',
          '~',
          '!',
          '=',
          '<',
          '>',
          '+=',
          '-=',
          '*=',
          '/=',
          '%=',
          '^=',
          '&=',
          '|=',
          '<<',
          '>>',
          '>>=',
          '<<=',
          '==',
          '!=',
          '<=',
          '>=',
          '<=>',
          '||',
          '++',
          '--',
          '.',
          '.*',
          '->',
          '->*',
          '::'
        ),

      // Accepted only among several arguments: alone in parentheses, these are abstract declarators, as in `T (&)[3]`.
      _declarator_operator_argument: () =>
        choice(
          '*',
          '&',
          'bitand',
          'and',
          // Not the `&&` token: accepting it here would make `&&label` in `f(1, &&label)` lex as one token.
          seq('&', '&')
        ),

      destructor_name: ($) => prec(1, seq('~', choice($._contextual_identifier, $.pack_index_type))),

      _template_destructor_name: ($) => prec(1, seq('~', $._contextual_identifier, $.template_argument_list)),

      compound_literal_expression: ($, original = missingOriginalRule()) =>
        choice(
          original,
          seq(
            field(
              'type',
              choice(
                $._class_name,
                $.pack_index_type,
                $.primitive_type,
                alias(choice('unsigned', 'signed', 'long', 'short'), $.sized_type_specifier),
                seq(optional('typename'), $.splice_type_specifier)
              )
            ),
            field('value', $.initializer_list)
          )
        ),

      dependent_identifier: ($) => seq('template', $.template_function),
      dependent_field_identifier: ($) => seq('template', $.template_method),
      dependent_type_identifier: ($) => seq('template', $.template_type),

      _scope_resolution: ($) =>
        prec(
          1,
          seq(
            field(
              'scope',
              optional(
                choice(
                  $._namespace_identifier,
                  $.template_type,
                  $.decltype,
                  $.pack_index_type,
                  $.splice_expression,
                  $.splice_type_specifier,
                  alias($.dependent_type_identifier, sym('dependent_name'))
                )
              )
            ),
            '::'
          )
        ),

      qualified_field_identifier: ($) =>
        seq(
          $._scope_resolution,
          field(
            'name',
            choice(
              alias($.dependent_field_identifier, sym('dependent_name')),
              alias($.qualified_field_identifier, $.qualified_identifier),
              $.template_method,
              $.destructor_name,
              alias($._template_destructor_name, $.destructor_name),
              prec.dynamic(2, $._field_identifier)
            )
          )
        ),

      qualified_identifier: ($) =>
        seq(
          $._scope_resolution,
          field(
            'name',
            choice(
              alias($.dependent_identifier, sym('dependent_name')),
              $.qualified_identifier,
              $.template_function,
              prec.dynamic(1, seq(optional('template'), $._contextual_identifier)),
              $.operator_name,
              $.destructor_name,
              alias($._template_destructor_name, $.destructor_name)
            )
          )
        ),

      qualified_type_identifier: ($) =>
        seq(
          $._scope_resolution,
          field(
            'name',
            choice(
              alias($.dependent_type_identifier, sym('dependent_name')),
              alias($.qualified_type_identifier, $.qualified_identifier),
              $.template_type,
              prec.dynamic(1, $._type_identifier)
            )
          )
        ),

      qualified_operator_cast_identifier: ($) =>
        seq(
          $._scope_resolution,
          field('name', choice(alias($.qualified_operator_cast_identifier, $.qualified_identifier), $.operator_cast))
        ),

      _assignment_left_expression: ($) =>
        choice(
          ...nonBinaryExpressions($, C.grammar.rules._expression_not_binary).filter(
            (rule) => rule.type !== 'SYMBOL' || !['conditional_expression', 'assignment_expression'].includes(rule.name)
          ),
          $.binary_expression,
          alias($.pointer_to_member_expression, $.binary_expression),
          $.named_cast_expression,
          $.typeid_expression
        ),

      expression: ($, original = missingOriginalRule()) =>
        choice(
          original,
          alias($.pointer_to_member_expression, $.binary_expression),
          $.named_cast_expression,
          $.typeid_expression
        ),

      named_cast_expression: ($) =>
        prec.dynamic(
          1,
          prec(
            PREC.CALL,
            seq(
              field('operator', choice('static_cast', 'dynamic_cast', 'const_cast', 'reinterpret_cast')),
              '<',
              field('type', $.type_descriptor),
              '>',
              '(',
              field('value', choice($.expression, $.comma_expression)),
              ')'
            )
          )
        ),

      typeid_expression: ($) =>
        prec.dynamic(
          1,
          prec(
            PREC.CALL,
            seq(
              'typeid',
              choice(seq('(', field('value', choice($.expression, $.comma_expression)), ')'), $._typeid_type_operand)
            )
          )
        ),

      _typeid_type_operand: ($) => prec.dynamic(-1, seq('(', field('type', $.type_descriptor), ')')),

      pointer_to_member_expression: ($) =>
        prec.left(
          PREC.POINTER_TO_MEMBER,
          seq(field('left', $.expression), field('operator', choice('.*', '->*')), field('right', $.expression))
        ),

      assignment_expression: ($) =>
        prec.right(
          PREC.ASSIGNMENT,
          seq(
            field('left', $._assignment_left_expression),
            field('operator', choice(...ASSIGNMENT_OPERATORS)),
            field('right', choice($.expression, $.initializer_list))
          )
        ),

      _parenthesized_comma: ($) =>
        prec.left(
          seq(
            field('left', choice($.expression, alias($._parenthesized_comma, $.comma_expression))),
            ',',
            field('right', $.expression)
          )
        ),

      parenthesized_expression: ($) =>
        seq('(', choice($.expression, $.compound_statement, alias($._parenthesized_comma, $.comma_expression)), ')'),

      reflect_expression: ($) =>
        prec.right(
          seq(
            '^^',
            choice(
              '::',
              $.expression,
              $.type_descriptor,
              prec.dynamic(PREC.CERTAIN_DECLARATION, alias($.built_in_function_type_descriptor, $.type_descriptor))
            )
          )
        ),

      // The operand of `^^` is a type-id, a name, or `::`, never a call, so `^^int()` reflects a function type although
      // the call `int()` covers the same tokens.
      built_in_function_type_descriptor: ($) =>
        seq(
          field('type', $.primitive_type),
          field('declarator', alias($.built_in_function_type_declarator, $.abstract_function_declarator))
        ),
      built_in_function_type_declarator: ($) => $._function_declarator_seq,

      splice_specifier: ($) => seq('[:', $.expression, ':]'),
      _splice_specialization_specifier: ($) => seq($.splice_specifier, $.template_argument_list),

      splice_type_specifier: ($) => prec.right(choice($.splice_specifier, $._splice_specialization_specifier)),

      splice_expression: ($) =>
        prec.right(choice($.splice_specifier, seq('template', $._splice_specialization_specifier))),

      expansion_statement: ($) =>
        seq('template', 'for', '(', $._for_range_loop_body, ')', field('body', $._single_statement)),

      operator_name: ($) =>
        prec(
          1,
          seq(
            'operator',
            choice(
              'co_await',
              '+',
              '-',
              '*',
              '/',
              '%',
              '^',
              '&',
              '|',
              '~',
              '!',
              '=',
              '<',
              '>',
              '+=',
              '-=',
              '*=',
              '/=',
              '%=',
              '^=',
              '&=',
              '|=',
              '<<',
              '>>',
              '>>=',
              '<<=',
              '==',
              '!=',
              '<=',
              '>=',
              '<=>',
              '&&',
              '||',
              '++',
              '--',
              ',',
              '->*',
              '->',
              '()',
              '[]',
              'xor',
              'bitand',
              'bitor',
              'compl',
              'not',
              'xor_eq',
              'and_eq',
              'or_eq',
              'not_eq',
              'and',
              'or',
              seq(choice('new', 'delete'), optional('[]')),
              seq('""', $._contextual_identifier)
            )
          )
        ),

      this: () => 'this',

      concatenated_string: ($) => {
        const literal = choice($.string_literal, $.raw_string_literal);
        const part = choice($._contextual_identifier, literal);
        return prec.right(seq(choice(seq($._contextual_identifier, literal), seq(literal, part)), repeat(part)));
      },

      number_literal: () => {
        const sign = /[-+]/;
        const separator = "'";
        const binary = /[01]/;
        const binaryDigits = seq(repeat1(binary), repeat(seq(separator, repeat1(binary))));
        const decimal = /[0-9]/;
        const firstDecimal = /[1-9]/;
        const intDecimalDigits = seq(firstDecimal, repeat(decimal), repeat(seq(separator, repeat1(decimal))));
        const floatDecimalDigits = seq(repeat1(decimal), repeat(seq(separator, repeat1(decimal))));
        const hex = /[0-9a-fA-F]/;
        const hexDigits = seq(repeat1(hex), repeat(seq(separator, repeat1(hex))));
        const octal = /[0-7]/;
        const octalDigits = seq('0', repeat(octal), repeat(seq(separator, repeat1(octal))));
        const hexExponent = seq(/[pP]/, optional(sign), floatDecimalDigits);
        const decimalExponent = seq(/[eE]/, optional(sign), floatDecimalDigits);
        const intSuffix = /(ll|LL)[uU]?|[uU](ll|LL)?|[uU][lL]?|[uU][zZ]?|[lL][uU]?|[zZ][uU]?/;
        const floatSuffix = /([fF](16|32|64|128)?)|[lL]|(bf16|BF16)/;

        return token(
          seq(
            optional(sign),
            choice(
              seq(
                choice(
                  seq(choice('0b', '0B'), binaryDigits),
                  intDecimalDigits,
                  seq(choice('0x', '0X'), hexDigits),
                  octalDigits
                ),
                optional(intSuffix)
              ),
              seq(
                choice(
                  seq(floatDecimalDigits, decimalExponent),
                  seq(floatDecimalDigits, '.', optional(floatDecimalDigits), optional(decimalExponent)),
                  seq('.', floatDecimalDigits, optional(decimalExponent)),
                  seq(
                    choice('0x', '0X'),
                    choice(hexDigits, seq(hexDigits, '.', optional(hexDigits)), seq('.', hexDigits)),
                    hexExponent
                  )
                ),
                optional(floatSuffix)
              )
            )
          )
        );
      },

      literal_suffix: () => token.immediate(/[a-zA-Z_]\w*/),

      user_defined_literal: ($) => seq(choice($.number_literal, $.char_literal, $._string), $.literal_suffix),

      _type_identifier: ($, original = missingOriginalRule()) =>
        choice(original, alias(choice(...CONTEXTUAL_IDENTIFIER_NAMES), sym('type_identifier'))),

      _contextual_identifier: ($) =>
        choice($.identifier, alias(choice(...VA_ARG_CONTEXTUAL_IDENTIFIER_NAMES), $.identifier)),

      _field_identifier: ($, original = missingOriginalRule()) =>
        choice(original, alias(choice(...CONTEXTUAL_IDENTIFIER_NAMES), sym('field_identifier'))),

      _statement_identifier: ($, original = missingOriginalRule()) =>
        choice(original, alias(choice(...CONTEXTUAL_IDENTIFIER_NAMES), sym('statement_identifier'))),

      _namespace_identifier: ($) =>
        choice(
          alias($.identifier, sym('namespace_identifier')),
          alias(choice(...VA_ARG_CONTEXTUAL_IDENTIFIER_NAMES), sym('namespace_identifier'))
        ),

      _trailing_macro_specifier: ($) => trailingAnnotationRule($, (name) => field('name', name)),

      _trailing_macro_call_expression: ($) =>
        trailingAnnotationRule($, (name) =>
          seq(field('function', name), field('arguments', alias($._trailing_macro_argument_list, $.argument_list)))
        ),

      // A macro takes the arguments of a call and also types, as in `ATTR(int)`, an expression where both read. A type
      // argument ranks two below an expression, which a function declarator reading of the same parentheses ties with
      // otherwise: `int *CC FOO(int)` declares a function, while `char *buf __counted_by(len)` is annotated. A sized type
      // alone, as `long` in `ATTR(int, long)`, ranks one below instead, since `long` also reads as an identifier at two
      // below; so a sized type alone does not decide for the function declarator.
      _trailing_macro_argument_list: ($) =>
        callArgumentList(
          $,
          choice(
            prec.dynamic(-2, $.type_descriptor),
            prec.dynamic(-1, alias($._sized_type_descriptor, $.type_descriptor))
          )
        ),

      _sized_type_descriptor: ($) => field('type', $.sized_type_specifier),
    },
  })
);

/**
 * A leading marker with arguments in a parameter's pointer declarator.
 * @param {NoInfer<GrammarSymbols<'_trailing_macro_argument_list' | 'argument_list'>>} $
 * @param {number} precedence
 * @param {Rule} name
 */
function leadingMacroCallRule($, precedence, name) {
  return prec.dynamic(
    precedence,
    seq(field('function', name), field('arguments', alias($._trailing_macro_argument_list, $.argument_list)))
  );
}

/**
 * The arguments of a call, and `extra` as a further argument form.
 * @param {NoInfer<GrammarSymbols<'expression' | 'parameter_pack_expansion' | 'initializer_list' | 'compound_statement' | 'operator_argument' | '_declarator_operator_argument' | 'identifier'>>} $
 * @param {Rule} [extra]
 */
function callArgumentList($, extra) {
  const argument = choice(
    $.expression,
    $.parameter_pack_expansion,
    $.initializer_list,
    $.compound_statement,
    $.operator_argument,
    ...(extra ? [extra] : [])
  );
  const anyArgument = choice(argument, alias($._declarator_operator_argument, $.operator_argument));
  return seq(
    '(',
    optional(
      choice(argument, alias(choice('and', 'bitand'), $.identifier), seq(anyArgument, repeat1(seq(',', anyArgument))))
    ),
    ')'
  );
}

/**
 * Makes a trailing parameter annotation, whose name must be spelled like a macro since any other name after a
 * declarator is more likely misread, as in `const void *__sized_by(n) s1`. It outranks a leading marker (-2) that reads
 * `int *A B` the other way (`char **argv UNUSED`), since macro definitions are unknown.
 * @param {NoInfer<GrammarSymbols<'identifier'>>} $
 * @param {(name: Rule) => Rule} annotation
 */
function trailingAnnotationRule($, annotation) {
  return prec.dynamic(-1, annotation(alias(sym('_macro_case_identifier'), $.identifier)));
}

/**
 * @param {NoInfer<GrammarSymbols<'template_declaration' | 'inline_method_definition' | 'function_definition' | 'constructor_or_destructor_definition' | 'constructor_or_destructor_declaration' | 'declaration' | 'operator_cast_definition' | 'operator_cast_declaration' | 'friend_declaration' | 'access_specifier' | 'alias_declaration' | 'using_declaration' | 'type_definition' | 'static_assert_declaration' | 'consteval_block_declaration'>>} $
 * @returns {RuleOrLiteral[]}
 */
function cppClassMembers($) {
  return [
    $.template_declaration,
    alias($.inline_method_definition, $.function_definition),
    alias($.constructor_or_destructor_definition, $.function_definition),
    alias($.constructor_or_destructor_declaration, $.declaration),
    alias($.operator_cast_definition, $.function_definition),
    alias($.operator_cast_declaration, $.declaration),
    $.friend_declaration,
    seq($.access_specifier, ':'),
    $.alias_declaration,
    $.using_declaration,
    $.type_definition,
    $.static_assert_declaration,
    $.consteval_block_declaration,
    ';',
  ];
}

/**
 * @param {NoInfer<GrammarSymbols<'identifier' | 'co_await_expression' | 'requires_expression' | 'requires_clause' | 'template_function' | 'qualified_identifier' | 'new_expression' | 'delete_expression' | 'lambda_expression' | 'pack_index_expression' | 'this' | 'user_defined_literal' | 'fold_expression' | 'reflect_expression' | 'splice_expression'>>} $
 * @param {Rule} original
 * @returns {Rule[]}
 */
function nonBinaryExpressions($, original) {
  return [
    ...ruleMembers(original, 'CHOICE').filter((rule) => rule.type !== 'SYMBOL' || rule.name !== 'countof_expression'),
    prec.dynamic(-2, alias(choice('unsigned', 'signed', 'long', 'short'), $.identifier)),
    alias(choice(...CONTEXTUAL_IDENTIFIER_NAMES), $.identifier),
    $.co_await_expression,
    $.requires_expression,
    $.requires_clause,
    $.template_function,
    $.qualified_identifier,
    $.new_expression,
    $.delete_expression,
    $.lambda_expression,
    $.pack_index_expression,
    $.this,
    $.user_defined_literal,
    $.fold_expression,
    $.reflect_expression,
    $.splice_expression,
  ];
}

/**
 * @param {NoInfer<GrammarSymbols<'_field_identifier' | '_template_destructor_name' | 'dependent_field_identifier' | 'destructor_name' | 'operator_name' | 'qualified_field_identifier' | 'qualified_identifier' | 'splice_expression' | 'template_method'>>} $
 * @returns {Rule}
 */
function fieldExpressionMember($) {
  return choice(
    prec.dynamic(1, $._field_identifier),
    alias($.qualified_field_identifier, $.qualified_identifier),
    $.destructor_name,
    alias($._template_destructor_name, $.destructor_name),
    $.template_method,
    alias($.dependent_field_identifier, sym('dependent_name')),
    $.operator_name,
    $.splice_expression
  );
}

/**
 * @param {NoInfer<GrammarSymbols<'_declaration_specifiers' | '_built_in_declaration_specifiers' | '_built_in_declarator' | 'later_keyword_argument_init_declarator' | 'init_declarator' | '_declarator' | 'gnu_asm_expression' | 'ms_call_modifier'>>} $
 */
function cppDeclaration($) {
  return choice(
    seq(
      $._declaration_specifiers,
      field('declarator', declarationItem($)),
      repeat(
        seq(
          ',',
          field(
            'declarator',
            choice(declarationItem($), alias($.later_keyword_argument_init_declarator, $.init_declarator))
          )
        )
      ),
      ';'
    ),
    // A statement that can be a declaration is one ([stmt.ambig]), but only with a built-in type is the declaration
    // reading certain: the expression reading of `void (*fp)();` calls a function-style cast, which is never
    // valid, and that of `int(x);` discards one. With any other type, `foo(*p)();` and `get(*p)[0] = 5;` are
    // commonly calls, so the declaration reading with parentheses (PREC.PAREN_DECLARATOR) keeps losing to them.
    prec.dynamic(
      PREC.CERTAIN_DECLARATION,
      seq(
        $._built_in_declaration_specifiers,
        field('declarator', $._built_in_declarator),
        // Each further declarator outweighs the call, as `y(3)` in `int(x), y(3);`, that its expression reading may
        // contain.
        repeat(seq(',', prec.dynamic(1, field('declarator', choice(declarationItem($), $._built_in_declarator))))),
        ';'
      )
    )
  );
}

/**
 * @param {NoInfer<GrammarSymbols<'struct_specifier' | 'union_specifier' | 'enum_specifier' | 'class_specifier' | 'pack_index_type' | 'primitive_type' | 'template_type' | 'dependent_type' | 'splice_type_specifier' | 'placeholder_type_specifier' | 'decltype' | 'typeof_specifier' | 'qualified_type_identifier' | 'qualified_identifier'>>} $
 * @param {Rule} sized
 */
function cppTypeSpecifier($, sized) {
  return choice(
    $.struct_specifier,
    $.union_specifier,
    $.enum_specifier,
    $.class_specifier,
    sized,
    $.pack_index_type,
    $.primitive_type,
    $.template_type,
    $.dependent_type,
    $.splice_type_specifier,
    $.placeholder_type_specifier,
    $.decltype,
    $.typeof_specifier,
    prec.right(
      choice(
        alias($.qualified_type_identifier, $.qualified_identifier),
        C.grammar.rules._type_identifier,
        alias(choice(...CONTEXTUAL_IDENTIFIER_NAMES.slice(0, 2)), sym('type_identifier'))
      )
    ),
    alias(choice(...CONTEXTUAL_IDENTIFIER_NAMES.slice(2)), sym('type_identifier'))
  );
}

/** @param {string} ifdefOpening */
function splitTryStatement(ifdefOpening) {
  return seq(
    choice(alias(sym('_try_opening_if'), sym('preproc_if')), alias(sym(ifdefOpening), sym('preproc_ifdef'))),
    repeat(sym('_if_block_item')),
    choice(alias(sym('_try_closing_if'), sym('preproc_if')), alias(sym('_try_closing_ifdef'), sym('preproc_ifdef')))
  );
}

function guardedConflicts() {
  return ['if', 'ifdef', 'elif', 'elifdef', 'else'].flatMap(guardedDirectiveConflicts);
}

/** @param {string} directive */
// code-gauge-allow functionCognitiveComplexity -- Each nested builder enumerates the conflicts for one parsing context using the same directive symbols.
// code-gauge-allow functionNcss -- Keeping the context combinations together makes matching the alternatives to their grammar rules possible.
function guardedDirectiveConflicts(directive) {
  const elif = directive.startsWith('elif');
  const arm = elif || directive === 'else';
  const variants = (
    /** @type {string[]} */ contexts,
    /** @type {string} */ ending = '',
    /** @type {string[]} */ kinds = ['ordinary', 'consteval']
  ) =>
    contexts.flatMap((context) =>
      (ending === '_complete' ? ['ordinary'] : kinds).map((kind) =>
        sym('_guarded_' + directive + '_' + kind + context + ending)
      )
    );
  const inherited = (/** @type {string} */ context) => sym('preproc_' + directive + context);
  return [
    ...['', '_in_block', '_in_if_block', '_single'].flatMap(singleContext),
    ...[
      ['', '_in_block'],
      ['_in_block', '_in_if_block'],
    ].flatMap(overlappingContexts),
  ];

  /** @param {string} context */
  function singleContext(context) {
    const conflicts = [variants([context])];
    if (context === '_single') conflicts.push([sym('_block_item'), ...variants([context])]);
    if (arm) conflicts.push(variants([context], '_either'));
    if (elif) {
      const complete = variants([context], '_complete');
      if (context !== '_single') conflicts.push([inherited(context), ...complete]);
      else conflicts.push(complete);
      if (context === '_in_block') conflicts.push([inherited('_in_initializer_list'), inherited(context), ...complete]);
      if (context === '_single') conflicts.push([inherited('_in_single_case'), ...complete]);
    }
    return conflicts;
  }

  /** @param {string[]} contexts */
  function overlappingContexts(contexts) {
    const conflicts = [];
    if (directive === 'ifdef' && contexts[0] === '_in_block') return [];
    conflicts.push(variants(contexts), variants(contexts, '', ['consteval']));
    if (arm) conflicts.push(variants(contexts, '_either'), variants(contexts, '_either', ['consteval']));
    else conflicts.push(variants(contexts, '', ['ordinary']));
    if (elif && (contexts[0] === '' || directive === 'elifdef')) {
      const regular = contexts.filter((context) => context !== '_in_if_block').map(inherited);
      conflicts.push([...regular, ...variants(contexts, '_complete')]);
    }
    return conflicts;
  }
}

/**
 * @param {string} suffix
 * @param {string} item
 */
function guardedElseRules(suffix, item) {
  /** @type {Record<string, ($: GrammarSymbols<string>) => Rule>} */
  const rules = {};
  const name = suffix ? '_guard' + suffix : 'conditional_if_statement';
  rules[name] = () =>
    choice(
      guardedSharedStatement(suffix, 'ordinary'),
      guardedSharedStatement(suffix, 'consteval'),
      splitGuardedDo(suffix, 'ordinary'),
      splitGuardedDo(suffix, 'consteval')
    );
  const split = suffix === '_in_block' || suffix === '_in_if_block';
  const kinds = ['ordinary', 'consteval', ...(split ? ['do_ordinary', 'do_consteval', 'do_close'] : [])];
  for (const kind of kinds) Object.assign(rules, guardedFragmentRules(suffix, item, kind));
  if (!suffix) Object.assign(rules, guardedStatementRules('ordinary'), guardedStatementRules('consteval'));
  return rules;
}

/** @param {string} suffix @param {string} item @param {string} kind */
function guardedFragmentRules(suffix, item, kind) {
  /** @type {Record<string, () => Rule>} */
  const rules = {};
  const key = kind + suffix;
  const open = sym('_guarded_statement_' + kind);
  const normal = kind.replace('consteval', 'ordinary');
  const prefix =
    kind === 'do_close'
      ? sym('_do_closing_condition')
      : kind === normal
        ? open
        : choice(sym('_guarded_statement_' + normal), open);
  const empty = repeat(
    suffix === '_in_if_block'
      ? choice(
          sym(item),
          ...['_else_continuation', '_else_if_continuation', '_else_if_consteval_continuation'].map((name) =>
            alias(sym(name), sym('else_continuation'))
          )
        )
      : sym(item || '_empty_initializer_content')
  );
  const fragment = choice(prefix, guardedDirectives(key));
  const branch =
    kind === 'do_close' ? seq(fragment, empty) : seq(empty, fragment, repeat(sym('_empty_initializer_content')));
  const arm = (/** @type {string} */ directive, /** @type {string} */ ending = '') =>
    field(
      'alternative',
      alias(
        sym('_guarded_' + directive + '_' + (ending === '_complete' ? 'ordinary' + suffix : key) + ending),
        sym('preproc_' + directive)
      )
    );
  const elif = (/** @type {string} */ ending) => choice(arm('elif', ending), arm('elifdef', ending));
  const following = seq(repeat(elif('_either')), optional(arm('else', '_either')));
  const content = choice(
    seq(branch, following),
    seq(empty, repeat(elif('_complete')), choice(seq(elif(''), following), arm('else')))
  );
  if (kind.startsWith('do_') && suffix === '_in_block') {
    rules['_guarded_if_' + key + '_nested'] = () => initializerIf(content);
    rules['_guarded_ifdef_' + key + '_nested'] = () => initializerIfdef(content);
  }
  rules['_guarded_if_' + key] = () => guardedIf(suffix, content);
  rules['_guarded_ifdef_' + key] = () => guardedIfdef(suffix, content);
  for (const [ending, body] of /** @type {const} */ ([
    ['', branch],
    ['_either', choice(branch, empty)],
    ['_complete', empty],
  ])) {
    if (ending === '_complete' && kind !== 'ordinary') continue;
    Object.assign(rules, guardedArmRules(suffix, key, ending, body));
  }
  return rules;
}

/**
 * @param {string} suffix
 * @param {Rule} body
 */
function guardedIf(suffix, body) {
  const ordinary = seamIf(body);
  if (suffix === '_single') return choice(ordinary, initializerIf(body));
  return suffix === '_in_if_block' ? prec(1, ordinary) : ordinary;
}

/**
 * @param {string} suffix
 * @param {string} key
 * @param {string} ending
 * @param {Rule} body
 */
function guardedArmRules(suffix, key, ending, body) {
  /** @type {Record<string, () => Rule>} */
  const rules = {};
  const elifBody = seq(
    preprocessor('elif'),
    field('condition', sym('_preproc_expression')),
    preprocExpressionNewline(),
    body
  );
  const ifBlock = suffix === '_in_if_block';
  rules['_guarded_elif_' + key + ending] = () => (ifBlock ? prec(1, elifBody) : elifBody);
  rules['_guarded_elifdef_' + key + ending] = () =>
    ifBlock
      ? initializerElifdef(body)
      : seq(choice(preprocessor('elifdef'), preprocessor('elifndef')), field('name', sym('_preproc_ifdef_name')), body);
  if (ending !== '_complete')
    rules['_guarded_else_' + key + ending] = () => {
      const ordinary = seq(preprocessor('else'), body);
      return ifBlock
        ? initializerElse(body)
        : suffix === '_single'
          ? choice(initializerElse(body), ordinary)
          : ordinary;
    };
  return rules;
}

/**
 * @param {string} suffix
 * @param {string} kind
 */
function guardedSharedStatement(suffix, kind) {
  const directive = sym('_empty_initializer_content');
  const body =
    kind === 'consteval' ? sym('compound_statement') : choice(sym('_single_statement'), guardedDeclaration());
  return seq(guardedDirectives(kind + suffix), repeat(directive), field('body', body));
}

/** @param {string} key */
function guardedDirectives(key) {
  return choice(...['if', 'ifdef'].map((d) => alias(sym('_guarded_' + d + '_' + key), sym('preproc_' + d))));
}

/**
 * @param {string} suffix
 * @param {RuleOrLiteral} content
 */
function guardedIfdef(suffix, content) {
  if (suffix === '_in_if_block') return initializerIfdef(content);
  const ordinary = seq(
    choice(preprocessor('ifdef'), preprocessor('ifndef')),
    field('name', sym('_preproc_ifdef_name')),
    content,
    preprocessor('endif')
  );
  return suffix === '_single' ? choice(initializerIfdef(content), ordinary) : ordinary;
}

function guardedDeclaration() {
  return choice(
    ...[
      'declaration',
      'type_definition',
      '_empty_declaration',
      'namespace_alias_definition',
      'using_declaration',
      'alias_declaration',
      'static_assert_declaration',
    ].map((name) => sym(name))
  );
}

/**
 * @param {string} suffix
 * @param {string} kind
 */
function splitGuardedDo(suffix, kind) {
  const context = suffix === '_in_if_block' ? suffix : '_in_block';
  const gap = repeat(sym('_empty_initializer_content'));
  const value =
    kind === 'consteval' ? sym('compound_statement') : choice(sym('_single_statement'), guardedDeclaration());
  const opening = guardedDirectives('do_' + kind + context);
  const closing = guardedDirectives('do_close' + context);
  return seq(
    suffix === '_single' ? choice(opening, guardedDirectives('do_' + kind + context + '_nested')) : opening,
    gap,
    field('body', value),
    gap,
    suffix === '_single' ? choice(closing, guardedDirectives('do_close' + context + '_nested')) : closing
  );
}

/** @param {string} kind */
function guardedStatementRules(kind) {
  const open = sym('_guarded_statement_' + kind);
  const pendingDo = kind.startsWith('do_');
  const child = pendingDo
    ? choice(open, guardedDirectives(kind + '_in_block'), guardedDirectives(kind + '_in_block_nested'))
    : choice(open, guardedDirectives(kind + '_single'));
  const prefix = pendingDo ? child : seq(repeat(sym('_empty_initializer_content')), child);
  const body = field('body', prefix);
  const normalHead = seq('if', optional('constexpr'), field('condition', sym('condition_clause')));
  const nested = seq(normalHead, field('consequence', prefix));
  const consequence = choice(sym('_if_consequence'), field('consequence', guardedDeclaration()));
  const alternative = field('alternative', alias(sym('_guarded_alternative_' + kind), sym('else_clause')));
  const end = seq(normalHead, consequence, alternative);
  return {
    ...(pendingDo
      ? {
          ['_guarded_do_statement_' + kind]: () => {
            const inner = kind.slice(3);
            return seq(
              'do',
              field('body', choice(sym('_guarded_statement_' + inner), guardedDirectives(inner + '_single')))
            );
          },
        }
      : {}),
    ['_guarded_attributed_statement_' + kind]: () => seq(repeat1(sym('attribute_declaration')), prefix),
    ['_guarded_case_statement_' + kind]: () =>
      seq(
        choice(
          seq('case', field('value', sym('expression')), optional(seq('...', field('end_value', sym('expression'))))),
          'default'
        ),
        ':',
        prefix
      ),
    ['_guarded_expansion_statement_' + kind]: () => seq('template', 'for', '(', sym('_for_range_loop_body'), ')', body),
    ['_guarded_statement_' + kind]: () =>
      choice(
        ...[
          'if_statement',
          'while_statement',
          'for_statement',
          'for_range_loop',
          'switch_statement',
          'labeled_statement',
          'attributed_statement',
          'case_statement',
          'expansion_statement',
          ...(pendingDo ? ['do_statement'] : []),
        ].map((type) => alias(sym('_guarded_' + type + '_' + kind), sym(type)))
      ),
    ['_guarded_alternative_' + kind]: () => {
      const continuation = seq(repeat(sym('_empty_initializer_content')), prefix);
      return seq('else', kind === 'ordinary' ? optional(continuation) : continuation);
    },
    ['_guarded_if_statement_' + kind]: () =>
      choice(
        nested,
        end,
        ...(kind === 'consteval'
          ? [
              seq(
                'if',
                constevalHead(),
                field('consequence', sym('compound_statement')),
                field('alternative', alias(sym('_terminal_guarded_else'), sym('else_clause')))
              ),
            ]
          : [])
      ),
    ['_guarded_labeled_statement_' + kind]: () => seq(field('label', sym('_statement_identifier')), ':', prefix),
    ['_guarded_while_statement_' + kind]: () => seq('while', field('condition', sym('condition_clause')), body),
    ['_guarded_switch_statement_' + kind]: () => seq('switch', field('condition', sym('condition_clause')), body),
    ['_guarded_for_statement_' + kind]: () => seq('for', '(', sym('_for_statement_body'), ')', body),
    ['_guarded_for_range_loop_' + kind]: () => seq('for', '(', sym('_for_range_loop_body'), ')', body),
  };
}

function tryOpening() {
  return seq('try', '{');
}

/**
 * A conditional without alternatives whose `#if` line ends before `body`, as those of the inherited conditionals do.
 * @param {RuleOrLiteral} body
 */
function seamIf(body) {
  return seq(
    preprocessor('if'),
    field('condition', sym('_preproc_expression')),
    preprocExpressionNewline(),
    body,
    preprocessor('endif')
  );
}

/** @param {NoInfer<GrammarSymbols<'condition_clause'>>} $ */
function ifConditionHead($) {
  return seq(optional('constexpr'), field('condition', $.condition_clause));
}

/** The line end after a directive's expression, as the inherited conditionals spell it. */
function preprocExpressionNewline() {
  return alias(token(/\r\n?|\n\r?/), '\n');
}

function constevalHead() {
  return seq(optional(choice('!', 'not')), 'consteval');
}

/**
 * The items of a conditional branch in the block of an `if` statement, then its next branch if `hasAlternative`. Whether
 * the chain stays valid across branches and later conditionals depends on which branches are enabled, which the tree
 * leaves to a preprocessor.
 * @param {boolean} hasAlternative
 */
function ifBlockBranch(hasAlternative) {
  const items = seq(
    repeat(sym('_if_block_item')),
    repeat(seq(alias(sym('_else_if_continuation'), sym('else_continuation')), repeat(sym('_if_block_item')))),
    // A consteval head takes only a braced `else` after it ([stmt.if]).
    optional(
      seq(alias(sym('_else_if_consteval_continuation'), sym('else_continuation')), repeat(sym('_if_block_item')))
    ),
    optional(seq(alias(sym('_else_continuation'), sym('else_continuation')), repeat(sym('_if_block_item'))))
  );
  if (!hasAlternative) return items;
  const alternative = choice(
    ...['preproc_else', 'preproc_elif', 'preproc_elifdef'].map((name) => alias(sym(`${name}_in_if_block`), sym(name)))
  );
  return seq(items, field('alternative', optional(alternative)));
}

/** @param {RuleOrLiteral} body */
function initializerIf(body) {
  return seq(
    preprocessor('if'),
    field('condition', sym('_preproc_expression')),
    initializerDirectiveNewline(),
    body,
    preprocessor('endif'),
    initializerDirectiveNewline()
  );
}

/** @param {RuleOrLiteral} body */
function initializerIfdef(body) {
  return seq(
    choice(preprocessor('ifdef'), preprocessor('ifndef')),
    field('name', sym('_preproc_ifdef_name')),
    initializerDirectiveNewline(),
    body,
    preprocessor('endif'),
    initializerDirectiveNewline()
  );
}

/** @param {RuleOrLiteral} body */
function initializerElse(body) {
  return seq(preprocessor('else'), initializerDirectiveNewline(), body);
}

/** @param {RuleOrLiteral} body */
function initializerElif(body) {
  return seq(preprocessor('elif'), field('condition', sym('_preproc_expression')), initializerDirectiveNewline(), body);
}

/** @param {RuleOrLiteral} body */
function initializerElifdef(body) {
  return seq(
    choice(preprocessor('elifdef'), preprocessor('elifndef')),
    field('name', sym('_preproc_ifdef_name')),
    initializerDirectiveNewline(),
    body
  );
}

function initializerDirectiveNewline() {
  return seq(repeat(choice(sym('comment'), sym('pragma_operator'))), alias(sym('_preproc_newline'), '\n'));
}

function initializerFollowingArms() {
  return seq(
    repeat(field('alternative', sym('_initializer_elif'))),
    optional(field('alternative', alias(sym('preproc_else_in_initializer'), sym('preproc_else'))))
  );
}

function emptyInitializerBody() {
  return seq(
    repeat(sym('_nested_empty_initializer_content')),
    repeat(field('alternative', sym('_empty_initializer_elif'))),
    optional(field('alternative', alias(sym('preproc_else_without_initializer'), sym('preproc_else'))))
  );
}

/**
 * C's declaration uses _declaration_declarator, whose function declarators take macro attributes; that causes a world of
 * pain for C++, so C++ uses the plain _declarator.
 * @param {NoInfer<GrammarSymbols<'_declarator' | 'gnu_asm_expression' | 'init_declarator' | 'ms_call_modifier'>>} $
 * @returns {Rule}
 */
function declarationItem($) {
  return choice(seq(optional($.ms_call_modifier), $._declarator, optional($.gnu_asm_expression)), $.init_declarator);
}

/**
 * `sizeof(x)`, `sizeof(x[0])`, and `sizeof(f())` read as either a type or an expression, and an even tie let the other
 * readings of the statement decide, so `sizeof(x)[0]` could apply `[0]` to the size of a type `x`. The type reading
 * loses unless the operand is a qualified name or contains an abstract reference declarator. Keeping the reference
 * preference inside sizeof leaves singleton alternative-word macro arguments in direct initializers unchanged.
 * @param {NoInfer<GrammarSymbols<'qualified_type_descriptor' | 'type_descriptor' | '_sizeof_reference_type_descriptor'>>} $
 */
function sizeofTypeOperand($) {
  return choice(
    prec.dynamic(-1, seq('(', field('type', $.type_descriptor), ')')),
    prec.dynamic(2, seq('(', field('type', alias($._sizeof_reference_type_descriptor, $.type_descriptor)), ')')),
    prec.dynamic(1, seq('(', field('type', alias($.qualified_type_descriptor, $.type_descriptor)), ')'))
  );
}

/**
 * @param {NoInfer<GrammarSymbols<'_scope_resolution' | 'qualified_identifier' | 'ms_call_modifier'>>} $
 * @param {RuleOrLiteral} self
 * @param {RuleOrLiteral} pointer
 */
function pointerToMember($, self, pointer, callModifierPrecedence = 2) {
  return seq(
    optional(prec.dynamic(callModifierPrecedence, $.ms_call_modifier)),
    $._scope_resolution,
    field('name', choice(alias(self, $.qualified_identifier), pointer))
  );
}

/**
 * @param {NoInfer<GrammarSymbols<'ms_call_modifier'>>} $
 * @param {Rule | undefined} declarator
 * @param {Rule} [original]
 */
function withPointerDeclarator($, declarator, original = prec.dynamic(1, C.grammar.rules.pointer_declarator)) {
  return withDeclarator(original, declarator, $.ms_call_modifier);
}

/**
 * @param {NoInfer<GrammarSymbols<'ms_call_modifier'>>} $
 * @param {Rule} declarator
 * @param {Rule | string} [operator]
 */
function withReferenceDeclarator($, declarator, operator = choice(...REFERENCE_OPERATORS)) {
  return seq(operator, optional($.ms_call_modifier), declarator);
}

/**
 * @param {Rule} rule
 * @param {Rule | undefined} declarator
 * @param {Rule} [pointerModifier]
 * @returns {Rule}
 */
function withDeclarator(rule, declarator, pointerModifier) {
  const result = replaceRuleField(rule, 'declarator', declarator, pointerModifier);
  if (JSON.stringify(result) === JSON.stringify(rule)) throw new Error('The rule has no declarator field to replace.');
  return result;
}

/**
 * @param {NoInfer<GrammarSymbols<'ms_call_modifier'>>} $
 * @param {Rule} declarator
 */
function parenthesizedDeclarator($, declarator) {
  const parenthesized = seq('(', optional($.ms_call_modifier), field('declarator', declarator), ')');
  return choice(parenthesized, prec(2, seq($.ms_call_modifier, parenthesized)));
}

/**
 * @param {Rule} rule
 * @param {string} name
 * @param {Rule | undefined} replacement
 * @param {Rule} [pointerModifier]
 * @returns {Rule}
 */
function replaceRuleField(rule, name, replacement, pointerModifier) {
  switch (rule.type) {
    case 'FIELD': {
      return rule.name === name ? field(name, replacement ?? rule.content) : rule;
    }
    case 'SEQ': {
      const members = rule.members.map((member) => replaceRuleField(member, name, replacement, pointerModifier));
      return { ...rule, members: pointerModifier ? interleavePointerModifier(members, pointerModifier) : members };
    }
    case 'CHOICE': {
      return {
        ...rule,
        members: rule.members.map((member) => replaceRuleField(member, name, replacement, pointerModifier)),
      };
    }
    case 'PREC':
    case 'PREC_DYNAMIC':
    case 'PREC_LEFT':
    case 'PREC_RIGHT': {
      return { ...rule, content: replaceRuleField(rule.content, name, replacement, pointerModifier) };
    }
    default: {
      return rule;
    }
  }
}

/**
 * @param {Rule[]} members
 * @param {Rule} modifier
 */
function interleavePointerModifier(members, modifier) {
  const index = members.findIndex(
    (member) =>
      member.type === 'REPEAT' && member.content.type === 'SYMBOL' && member.content.name === 'ms_pointer_modifier'
  );
  if (index === -1) return members;
  const pointerModifiers = members[index];
  const qualifiers = members[index + 1];
  if (pointerModifiers?.type !== 'REPEAT' || qualifiers?.type !== 'REPEAT') {
    throw new Error('The pointer modifier and qualifier groups must be adjacent repeats.');
  }
  const modifiers = repeat(choice(pointerModifiers.content, qualifiers.content));
  return [...members.slice(0, index), seq(modifiers, optional(seq(modifier, modifiers))), ...members.slice(index + 2)];
}

/** @param {Rule} rule */
function isContextualCItem(rule) {
  return (
    rule.type === 'ALIAS' &&
    rule.content.type === 'SYMBOL' &&
    [
      '_statement_function_definition',
      '_statement_declaration',
      '_statement_type_definition',
      'preproc_if_in_statement',
      'preproc_ifdef_in_statement',
      'preproc_if_in_header',
      'preproc_ifdef_in_header',
    ].includes(rule.content.name)
  );
}

/**
 * @param {Rule} rule
 */
function isOldStyleFunctionDefinition(rule) {
  return (
    rule.type === 'ALIAS' &&
    rule.content.type === 'SYMBOL' &&
    rule.content.name.includes('_old_style_function_definition')
  );
}

/**
 * @param {NoInfer<GrammarSymbols<'expression'>>} $
 * @param {Rule} pack
 */
function packIndex($, pack) {
  return seq(field('pack', pack), alias(sym('_pack_index_operator'), '...'), '[', field('index', $.expression), ']');
}

/**
 * @param {NoInfer<GrammarSymbols<'co_return_statement' | 'co_yield_statement' | 'for_range_loop' | 'expansion_statement' | 'try_statement' | 'throw_statement'>>} $
 * @param {Rule} original
 */
function withCppStatements($, original) {
  return choice(
    // C2y's `_Defer` is a reserved identifier in C++, where implementations may define it as a macro.
    withoutAlternativesNeeding(original, ['defer_statement']),
    $.co_return_statement,
    $.co_yield_statement,
    $.for_range_loop,
    $.expansion_statement,
    $.try_statement,
    $.throw_statement
  );
}

/** @param {GrammarSymbols<'_assignment_left_expression' | 'expression'>} $ @param {string} operator */
function assignmentFoldOperand($, operator) {
  return ASSIGNMENT_OPERATORS.some((assignment) => assignment === operator)
    ? $._assignment_left_expression
    : $.expression;
}

/** @returns {never} */
function missingOriginalRule() {
  throw new Error('Expected an inherited C grammar rule.');
}

/**
 * @param {Rule} rule
 * @param {'CHOICE' | 'SEQ'} expectedType
 */
function ruleMembers(rule, expectedType) {
  if (rule.type !== expectedType) throw new Error(`Expected an inherited ${expectedType} rule.`);
  return rule.members;
}

/**
 * Points the inherited conflicts at the rules that hold a typedef's tokens before its `;`.
 * @param {SymbolRule<string>[][]} conflicts
 */
function withTypeDefinitionHeads(conflicts) {
  /** @type {Record<string, string>} */
  const heads = {
    type_definition: '_type_definition_head',
    _statement_type_definition: '_statement_type_definition_head',
  };
  return conflicts.map((rules) => rules.map((rule) => sym(heads[rule.name] ?? rule.name)));
}

/**
 * Removes the alternatives that need one of the named rules: a sequence or a nonempty repetition needs every member, and a
 * choice needs only one.
 * @param {Rule} rule
 * @param {string[]} names
 * @returns {Rule}
 */
function withoutAlternativesNeeding(rule, names) {
  const result = withoutNeeded(rule, names);
  if (!result) throw new Error(`Every alternative needs ${names.join(', ')}.`);
  return result;
}

/**
 * @param {Rule} rule
 * @param {string[]} names
 * @returns {Rule | undefined}
 */
function withoutNeeded(rule, names) {
  switch (rule.type) {
    case 'SYMBOL': {
      return names.includes(rule.name) ? undefined : rule;
    }
    case 'SEQ': {
      const members = rule.members.map((member) => withoutNeeded(member, names));
      return members.every(Boolean) ? { ...rule, members: /** @type {Rule[]} */ (members) } : undefined;
    }
    case 'CHOICE': {
      const members = rule.members.map((member) => withoutNeeded(member, names)).filter(Boolean);
      return members.length > 0 ? { ...rule, members: /** @type {Rule[]} */ (members) } : undefined;
    }
    case 'REPEAT': {
      const content = withoutNeeded(rule.content, names);
      return content ? { ...rule, content } : blank();
    }
    case 'REPEAT1':
    case 'FIELD':
    case 'ALIAS':
    case 'TOKEN':
    case 'IMMEDIATE_TOKEN':
    case 'PREC':
    case 'PREC_DYNAMIC':
    case 'PREC_LEFT':
    case 'PREC_RIGHT': {
      const content = withoutNeeded(rule.content, names);
      return content ? { ...rule, content } : undefined;
    }
    default: {
      return rule;
    }
  }
}

/** @param {Rule} rule */
function withoutTrailingSemicolon(rule) {
  const members = ruleMembers(rule, 'SEQ');
  const last = members.at(-1);
  if (last?.type !== 'STRING' || last.value !== ';') throw new Error('Expected an inherited rule ending with `;`.');
  return seq(...members.slice(0, -1));
}

/** @param {Rule} rule */
function commaSep(rule) {
  return optional(commaSep1(rule));
}

/** @param {Rule} rule */
function commaSep1(rule) {
  return seq(rule, repeat(seq(',', rule)));
}

/**
 * @param {string} suffix
 * @param {Parameters<typeof C.preprocIf>[1]} content
 * @param {number} [precedence]
 * @param {boolean} [repeatContent]
 * @returns {Record<string, ($: GrammarSymbols<string>) => Rule>}
 */
function cppPreprocIf(suffix, content, precedence = 0, repeatContent = true) {
  const generated = /** @type {Record<string, ($: GrammarSymbols<string>) => Rule>} */ (
    C.preprocIf(suffix, content, precedence, repeatContent)
  );
  for (const prefix of ['preproc_ifdef', 'preproc_elifdef']) {
    const original = generated[prefix + suffix];
    if (original) generated[prefix + suffix] = ($) => replaceRuleField(original($), 'name', sym('_preproc_ifdef_name'));
  }
  return generated;
}

function inheritedPreprocIfdefRules() {
  return Object.fromEntries(
    Object.entries(C.grammar.rules)
      .filter(([name]) => /^(?:_(?:leading_)?marker_)?preproc_(?:ifdef|elifdef)/.test(name))
      .map(([name, rule]) => [
        name,
        () => replaceRuleField(/** @type {Rule} */ (rule), 'name', sym('_preproc_ifdef_name')),
      ])
  );
}
