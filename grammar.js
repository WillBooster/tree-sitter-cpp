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
const { grammar, alias, blank, choice, field, optional, prec, repeat, repeat1, reserved, seq, sym, token } =
  /** @type {typeof globalThis & import('@willbooster/web-tree-sitter/dsl').DSL} */ (globalThis);

// oxlint-disable-next-line unicorn/prefer-module -- This package is CommonJS, so tree-sitter loads grammar.js as CommonJS.
const C = require('@willbooster/tree-sitter-c/grammar');

const PREC = Object.assign(C.PREC, {
  LAMBDA: 18,
  NEW: C.PREC.CALL + 1,
  // Binds looser than casts and tighter than the multiplicative operators; casts are left-associative so that
  // `(T)a.*b` groups as `((T)a).*b`.
  POINTER_TO_MEMBER: C.PREC.CAST,
  // A built-in type before `...` declares a C-style variadic function, as in `void f(int...)`, not a pack of that type.
  C_VARIADIC_PARAMETER: 10,
  // A function-style cast of a built-in type loses to the declaration reading of the same tokens with parentheses
  // (PREC.PAREN_DECLARATOR), as in `int(x);`, `void (*fp)();`, and `int (*a)[3];`, which [stmt.ambig] prefers, however
  // many calls (+1 each) the rest of the expression reading holds in practice.
  BUILT_IN_CAST: -30,
  // A built-in type passed to a macro, as in `TYPE(float);` and `MACRO(long, x)`, loses to every other reading, even to a
  // cast `unsigned(x)` and to a function type parameter `Foo(int)`.
  MACRO_TYPE_ARGUMENT: -40,
  // Outranks the expression reading `Foo * p(nullptr)` of `Foo* p(nullptr);` (+1 for the call).
  KEYWORD_ARGUMENT_INITIALIZATION: 10,
  // Loses to every function reading, even of `T* begin(T (&a)[N]);` whose parameter is parenthesized, and to the
  // expression reading of `Foo* p(1);`.
  POINTER_ARGUMENT_INITIALIZATION: -100,
  // Loses to any reading without such a parameter, the last-resort pointer initialization included.
  EXPRESSION_KEYWORD_PARAMETER: -1000,
  // Outweigh the call in `T&& t(U());` ([stmt.ambig]). Fields and locals must tie, or each
  // reference-returning member shifts the enclosing macro class toward a function body.
  REFERENCE_DECLARATOR: 2,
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

const REFERENCE_OPERATORS = ['&', '&&'];

const CONTEXTUAL_IDENTIFIER_NAMES = ['typeof', 'typeof_unqual', '__typeof_unqual', '__typeof_unqual__'];
const VA_ARG_CONTEXTUAL_IDENTIFIER_NAMES = ['va_arg', '__builtin_va_arg', ...CONTEXTUAL_IDENTIFIER_NAMES];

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

// A backslash-newline is deleted before tokenization ([lex.phases]), so it may split any word.
const LINE_SPLICE = /\\(?:\r\n?|\n\r?)/;

const preprocIf = cppPreprocIf;
const preprocessor = C.preprocessor;
const blockConditionals = preprocIf('_in_block', () => sym('_block_conditional_item'), 0, false);

// oxlint-disable-next-line unicorn/prefer-module -- This package is CommonJS, so tree-sitter loads grammar.js as CommonJS.
module.exports = C.assertMacroCaseIdentifierSpellsNoKeyword(
  grammar(C, {
    name: 'cpp',
    nameRoles: {
      identifiers: ['identifier', 'type_identifier'],
      uses: { enclosingClass: '_enclosing_class_name' },
      guardedUses: ['_enclosing_class_name'],
      bindings: ['_named_class_head', '_derived_class_head'].map((rule) => ({
        rule,
        field: 'name*',
        role: 'enclosingClass',
        nextScope: '{',
      })),
      scopes: [{ open: '{', close: '}' }],
    },

    externals: (_, original) => [
      sym('raw_string_delimiter'),
      sym('raw_string_content'),
      sym('_template_close'),
      sym('_split_template_close'),
      ...original,
      sym('_macro_call_end'),
      sym('_macro_identifier_end'),
      sym('_declarator_macro_name'),
      sym('_annotation_close'),
      sym('_declarator_macro_call_name'),
      sym('_constructor_macro_call_name'),
      sym('_standalone_macro_call_name'),
      sym('_declaration_marker_name'),
      sym('_macro_declaration_boundary'),
      sym('_annotation_call_name'),
      sym('_member_macro_type_name'),
      sym('_block_macro_call_name'),
      sym('_guarded_arm_end'),
      sym('_block_macro_name'),
      sym('_execution_space_name'),
      sym('_prefixed_macro_call_name'),
    ],

    // The scanner picks other tokens, such as the start of a function attribute, by what the state accepts, so states
    // that differ in them must stay apart.
    mergeableExternals: (_, original) => [
      ...original,
      sym('_preproc_include'),
      sym('_preproc_define'),
      sym('_conditional_marker_ifdef'),
      sym('_conditional_marker_ifndef'),
    ],

    conflicts: ($, original) => [
      [sym('lambda_declarator'), sym('_lambda_macro_call')],
      [sym('_field_declaration_list_item'), sym('_constructor_arm')],
      [sym('preproc_if_in_constructor_head'), sym('_constructor_arm')],
      [sym('preproc_ifdef_in_constructor_head'), sym('_constructor_arm')],
      [
        sym('_declaration_modifiers'),
        sym('parameter_declaration'),
        sym('type_descriptor'),
        sym('_non_pack_sized_type'),
      ],
      [sym('_declaration_modifiers'), sym('parameter_declaration'), sym('type_descriptor')],
      [sym('_declaration_modifiers'), sym('parameter_declaration'), sym('_non_pack_sized_type')],
      [sym('_declaration_modifiers'), sym('parameter_declaration')],
      [sym('_name_argument'), sym('_logical_or_expression')],
      [sym('_lambda_prefix'), sym('_lambda_macro_call')],
      [sym('_untyped_function_declarator')],
      [sym('_untyped_function_declarator'), sym('_function_parameters')],
      [sym('_function_declarator_seq')],
      [sym('_function_parameters')],
      [sym('_function_declaration_declarator'), sym('_function_suffixes')],
      [sym('call_expression'), sym('_macro_argument_words')],
      [sym('concatenated_string'), sym('_property_attribute')],
      [sym('_property_attribute'), sym('_logical_or_expression')],
      [sym('_method_body_split_pointer'), sym('_pointer_head')],
      [sym('_pointer_head'), sym('_abstract_pointer_head')],
      [sym('_function_body_split_pointer'), sym('_pointer_head')],
      [sym('_pointer_head')],
      [sym('_parameter_pointer_macros'), sym('_pointer_macros')],
      [sym('_parameter_pointer_macros')],
      [sym('_method_body_split_reference'), sym('_reference_head')],
      [sym('_pointer_to_member_head')],
      [sym('_pointer_to_member_head'), sym('qualified_identifier'), sym('qualified_operator_cast_identifier')],
      [sym('_pointer_to_member_head'), sym('qualified_type_identifier')],
      [sym('_function_body_split_reference'), sym('_reference_head')],
      [sym('_pointer_to_member_head'), sym('qualified_identifier')],
      [sym('argument_initialized_reference_declarator'), sym('_reference_head')],
      [sym('argument_initialized_rvalue_reference_declarator'), sym('_reference_head')],
      [sym('_pointer_to_member_head'), sym('qualified_identifier'), sym('qualified_type_identifier')],
      [
        sym('_pointer_to_member_head'),
        sym('qualified_identifier'),
        sym('qualified_type_identifier'),
        sym('qualified_operator_cast_identifier'),
      ],
      [sym('_reference_head')],
      [sym('_abstract_pointer_head')],
      [sym('_parameter_declaration_specifiers'), sym('type_descriptor')],
      [sym('_abstract_declarator'), sym('_type_argument')],
      [sym('_declaration_specifiers'), sym('type_descriptor')],
      [sym('type_specifier'), sym('_sized_type_descriptor')],
      [sym('_field_declarator'), sym('attributed_field_declarator'), sym('macro_specifier')],
      [sym('_field_declarator'), sym('attributed_field_declarator'), sym('macro_specifier'), sym('_method_body_name')],
      [sym('_type_declarator'), sym('attributed_type_declarator'), sym('macro_specifier')],
      [sym('_pointer_macros')],
      [sym('_field_declaration_list_item'), sym('_macro_typed_field_declaration')],
      [sym('type_specifier'), sym('_statement_macro_call'), sym('_logical_or_expression')],
      [sym('_statement_macro_call'), sym('_logical_or_expression')],
      [sym('type_specifier'), sym('_catch_all_macro'), sym('_statement_macro_call'), sym('_logical_or_expression')],
      [sym('_member_macro_call'), sym('_catch_all_macro'), sym('_enclosing_class_name')],
      [sym('_top_level_item'), sym('type_specifier'), sym('macro_specifier')],
      [sym('_macro_qualifier_list'), sym('expression_keyword_parameter')],
      [sym('_declaration_modifiers'), sym('_field_declaration_list_item'), sym('using_declaration')],
      [
        sym('_declaration_modifiers'),
        sym('_field_declaration_list_item'),
        sym('friend_declaration'),
        sym('using_declaration'),
      ],
      [
        sym('_declarator'),
        sym('type_specifier'),
        sym('macro_specifier'),
        sym('_catch_all_macro'),
        sym('_enclosing_class_name'),
        sym('_logical_or_expression'),
      ],
      [sym('type_specifier'), sym('expression_statement'), sym('macro_specifier')],
      [sym('auto'), sym('_nonempty_argument_list')],
      [sym('macro_specifier'), sym('_declared_argument')],
      [sym('_declaration_specifiers'), sym('_declared_argument')],
      [sym('_declaration_specifiers'), sym('_type_argument'), sym('_declared_argument')],
      [sym('_bare_post_type_markers'), sym('type_specifier')],
      [sym('_declaration_modifiers'), sym('type_descriptor'), sym('_non_pack_sized_type')],
      [sym('sized_type_specifier'), sym('call_expression'), sym('_non_pack_sized_type')],
      [sym('sized_type_specifier'), sym('_non_pack_sized_type')],
      [sym('storage_class_specifier'), sym('_compound_literal_storage_class_specifier')],
      [sym('variadic_parameter'), sym('_unary_left_fold')],
      [sym('type_specifier'), sym('typeof_specifier'), sym('_class_name')],
      [sym('type_specifier'), sym('_class_name')],
      [sym('type_specifier'), sym('_type_argument')],
      [sym('sized_type_specifier'), sym('call_expression')],
      [sym('type_qualifier'), sym('_new_type_qualifier')],
      [sym('declaration_list'), sym('_body_before_namespace_branch'), sym('_open_namespace_definition')],
      [sym('declaration_list'), sym('_open_namespace_definition')],
      [sym('declaration_list'), sym('_open_linkage_specification')],
      [sym('preproc_if'), sym('_namespace_if_prefix')],
      [sym('preproc_ifdef'), sym('_namespace_ifdef_prefix')],
      [sym('type_specifier'), sym('_nonempty_argument_list')],
      [sym('type_specifier'), sym('_macro_argument_words')],
      [sym('storage_class_specifier'), sym('friend_declaration')],
      [sym('_conditional_function_specifiers'), sym('_declaration_specifiers'), sym('_constructor_specifiers')],
      [sym('try_statement')],
      [sym('if_statement')],
      [$.compound_statement, $._open_compound_statement],
      [sym('pack_index_specifier'), sym('pack_index_expression')],
      [sym('_if_conditional_alternatives')],
      [sym('_single_statement'), sym('_braced_else_clause')],
      [sym('template_method'), sym('sizeof_operand_field_expression')],
      [sym('template_type'), sym('template_method'), sym('sizeof_operand_field_expression')],
      [sym('_logical_or_expression'), sym('parenthesized_qualified_identifier')],
      [sym('type_specifier'), sym('_macro_argument_list')],
      [$._declarator, $.init_declarator],
      [$.expression, $._constant_expression],
      [$._field_conditional_item],
      [$._block_conditional_item],
      [$._namespace_conditional_item],
      [$._field_declaration_list_item, $._field_conditional_item],
      [$._block_item, $._block_conditional_item],
      [$._top_level_item, $._namespace_conditional_item],
      [$.macro_specifier, $._class_name],
      [$._block_item, $._initializer_directive, $._standalone_preproc_directive],
      [$._field_declaration_list_item, $._standalone_preproc_directive],
      [$._block_item, $._standalone_preproc_directive],
      [$._top_level_item, $._standalone_preproc_directive],
      [$.constructor_try_statement],
      [
        $._constructor_initializers,
        $._field_initializer_conditional,
        $._constructor_or_destructor_definition,
        $.constructor_or_destructor_declaration,
      ],
      [
        $.attributed_declarator,
        $._constructor_initializers,
        $._constructor_or_destructor_definition,
        $.constructor_or_destructor_declaration,
      ],
      [$._constructor_initializers, $._field_initializer_conditional, $._constructor_or_destructor_definition],
      [
        $._declarator,
        $.attributed_declarator,
        $._constructor_or_destructor_definition,
        $.constructor_or_destructor_declaration,
      ],
      [$.attributed_declarator, $._constructor_initializers, $._constructor_or_destructor_definition],
      [$._declarator, $.attributed_declarator, $._constructor_or_destructor_definition],
      [$._field_initializer_sequence, $._field_initializers_ending_in_field, $._field_initializer_conditionals],
      [sym('preproc_elif_in_constructor_initializers'), sym('preproc_elif_in_field_initializer_list')],
      [sym('preproc_elifdef_in_constructor_initializers'), sym('preproc_elifdef_in_field_initializer_list')],
      [sym('preproc_if_in_constructor_initializers'), sym('preproc_if_in_field_initializer_list')],
      [sym('preproc_ifdef_in_constructor_initializers'), sym('preproc_ifdef_in_field_initializer_list')],
      [sym('preproc_else_in_constructor_initializers'), sym('preproc_else_in_field_initializer_list')],
      [$._constructor_initializers, $._field_initializer_conditional],
      [$._constructor_initializers],
      [$.type_specifier, $.typeof_specifier, $._ambiguous_name, $._logical_or_expression],
      [$.type_specifier, $.va_arg_expression, $._ambiguous_name, $._logical_or_expression],
      [$._parameter_or_argument_head, $._named_operand],
      [$._declarator, sym('_function_body_name')],
      [$._declarator, $.macro_specifier, sym('_function_body_name')],
      [$._field_declarator, sym('_method_body_name')],
      [$.macro_specifier, sym('_function_body_name')],
      [$._field_declarator, $.macro_specifier, sym('_method_body_name')],
      [$._declarator, $.attributed_declarator, sym('_function_body_name')],
      [$._declarator, sym('_function_body_name'), $.ambiguous_declarator],
      [$._declarator, $.attributed_declarator, $.macro_specifier, sym('_function_body_name')],
      [$._declarator, sym('_function_body_name'), $._argument_initialized_name],
      [$._declarator, $.macro_specifier, sym('_function_body_name'), $._argument_initialized_name],
      [$._field_declarator, $.attributed_field_declarator, sym('_method_body_name')],
      [$.concatenated_string, $._macro_attribute_call],
      [sym('_function_object_declarator'), sym('_function_body_object_attributed')],
      [sym('_method_object_declarator'), sym('_method_body_object_attributed')],
      [$._declarator, $.attributed_declarator, sym('_function_body_unattributed_object')],
      [$._declarator, sym('_function_body_unattributed_object')],
      [sym('_function_body_object_attributed')],
      [sym('_method_body_object_attributed')],
      [sym('_function_body_unattributed_object'), sym('_function_body_attributed_name')],
      [sym('_method_body_unattributed_object'), sym('_method_body_attributed_name')],
      [$.macro_specifier, sym('_method_body_name')],
      [$._declaration_modifiers, $._declaration_specifiers],
      [$._declaration_specifiers, $._macro_typed_method_signature, $._constructor_specifiers],
      [$._declarator, $.macro_specifier, $._enclosing_class_name],
      [$._declarator, $.type_specifier, $.macro_specifier, $._enclosing_class_name],
      [$._method_macro_return_type, $._enclosing_class_name],
      [$._declarator, $._leading_macro_call_expression, $.type_specifier, $.macro_specifier, $._enclosing_class_name],
      [$._declarator, $.type_specifier, $.macro_specifier, $._macro_attribute_call, $._enclosing_class_name],
      [$._named_class_head, $._class_name],
      [$._declarator, $._qualified_constructor_declarator],
      [$._declarator, $._qualified_constructor_declarator, $._logical_or_expression],
      [$._class_declaration_item],
      [$._ambiguous_macro_suffix],
      [$.macro_specifier, $._calling_convention_marker],
      [$._declarator, $.ambiguous_declarator],
      [$.type_specifier, $._class_label_name],
      [$._class_name, $._logical_or_expression],
      [$._class_name, $._scope_macro_name],
      [$.lambda_capture_initializer, $._logical_or_expression],
      [$.expression, $._unary_right_fold, $._binary_fold],
      [$._qualified_ambiguous_name, $.qualified_identifier],
      [$._ambiguous_name, $.qualified_identifier],
      [$._ambiguous_name, $.qualified_identifier, $.qualified_type_identifier],
      [$.type_specifier, $._logical_or_expression, $.macro_specifier, $._ambiguous_name],
      [$.type_specifier, $._logical_or_expression, $._ambiguous_name],
      [$._logical_or_expression, $._ambiguous_name],
      [sym('_logical_or_expression'), sym('_keyword_led_expression')],
      [sym('type_specifier'), sym('qualified_type_descriptor')],
      [sym('_for_statement_body'), sym('init_statement')],
      [sym('type_specifier'), sym('call_expression')],
      [sym('_declaration_modifiers'), sym('using_declaration')],
      [sym('_declaration_specifiers'), sym('_constructor_specifiers')],
      [sym('type_specifier'), sym('sized_type_specifier')],
      [sym('sized_type_specifier')],
      [$._declarator, $.macro_specifier, $._leading_macro_call_expression],
      [$.type_specifier, $._template_macro_name],
      [$.macro_specifier, $._parameter_declarator],
      [$.variadic_declarator, $._named_variadic_declarator],
      [$.declaration, $._statement_declaration],
      [$._sized_type_identifier, $._enum_base_clause],
      [$._non_pack_unnamed_parameter, $._non_pack_sized_type],
      [$._statement_declaration_modifiers, $._declaration_specifiers],
      [$._initialized_declarator, $.condition_declaration],
      [$._non_pack_sized_type],
      [$._declaration_modifiers, $._non_pack_sized_type],
      [$.primitive_type, $._non_pack_unnamed_parameter, $._non_pack_sized_type],
      [$._declarator, $.macro_specifier, $._argument_initialized_name],
      [$._declaration_specifiers, $._empty_declaration, $._statement_empty_declaration],
      [$._declaration_specifiers, $._statement_declaration_specifiers],
      [$._type_definition_head, $._declaration_modifiers, $._statement_declaration_modifiers],
      [$._declaration_modifiers, $._case_body_attributed_statement, $._case_label_attributes],
      [$._type_definition_head, $._field_declaration_list_item],
      [$._type_definition_head, $._declaration_modifiers, $._field_declaration_list_item],
      [$._declaration_specifiers, $._statement_empty_declaration],
      [$._declaration_modifiers, $.attributed_statement, $.case_statement],
      [sym('type_specifier'), sym('typeof_specifier')],
      [$._conditional_function_specifiers],
      [sym('type_specifier'), sym('typeof_specifier'), sym('_logical_or_expression')],
      [sym('type_specifier'), sym('_logical_or_expression'), sym('va_arg_expression')],
      [$._macro_declaration_specifiers],
      [$._type_definition_head, $._declaration_modifiers, $._statement_empty_declaration],
      [$._declaration_modifiers, $._statement_declaration_modifiers],
      [sym('_declarator'), sym('type_specifier'), sym('typeof_specifier'), sym('_logical_or_expression')],
      [sym('_declarator'), sym('attributed_declarator'), sym('type_specifier'), sym('_logical_or_expression')],
      [sym('_declarator'), sym('type_specifier'), sym('_logical_or_expression')],
      [sym('_declarator'), sym('type_specifier'), sym('_logical_or_expression'), sym('va_arg_expression')],
      [$._conditional_function_specifiers, $._declaration_specifiers],
      [$._declaration_modifiers, $._statement_empty_declaration],
      [$._declaration_modifiers, $._empty_declaration, $._statement_empty_declaration],
      [
        $._macro_declaration_specifiers,
        $._declaration_modifiers,
        $.attributed_statement,
        $.case_statement,
        $.using_declaration,
      ],
      [$.type_specifier, $._logical_or_expression, $.macro_specifier],
      [$._class_declaration_item, $._class_name],
      [$.attribute, $._scope_resolution],
      [$._logical_or_expression, $.explicit_object_parameter_declaration],
      [$._declarator, $.attributed_declarator, $._logical_or_expression],
      ...inheritedCppConflicts(original),
      [$.parameter_declaration, $.variadic_parameter_declaration],
      [$.primitive_type, $._non_pack_unnamed_parameter],
      [$.primitive_type, $._non_pack_sized_type],
      [$._class_declaration, $._instantiated_class_name],
      [sym('preproc_elifdef_in_initializer_list'), sym('preproc_elifdef_in_block')],
      [sym('preproc_if_in_initializer_list'), sym('preproc_if_in_block')],
      [sym('preproc_elif_in_initializer_list'), sym('preproc_elif_in_block')],
      [sym('preproc_else_in_initializer_list'), sym('preproc_else_in_block')],
      [sym('preproc_ifdef_in_initializer_list'), sym('preproc_ifdef_in_block')],
      [$.comma_expression, $._initializer_element],
      [$._block_item, $._initializer_directive],
      [$.type_specifier, $.template_type],
      [$.type_specifier, $.optional_type_parameter_declaration],
      [$._declarator, $.type_specifier, $.typeof_specifier],
      [$.storage_class_specifier, $._logical_or_expression],
      [$._declaration_modifiers, $.friend_declaration],
      [$._declaration_modifiers, $.attributed_statement, $.case_statement, $.using_declaration],

      [$.template_function, $.template_type],
      [$.template_function, $.template_type, $._logical_or_expression],
      [$.template_function, $.template_type, $.qualified_identifier],
      [$.template_type, $.qualified_type_identifier],
      [$.qualified_type_identifier, $.qualified_identifier],
      [$._logical_or_expression, $._declarator],
      [$._logical_or_expression, $.structured_binding_declarator],
      [$._logical_or_expression, $.identifier_parameter_pack_expansion],
      [$._logical_or_expression, $._lambda_capture_identifier],
      [$._logical_or_expression, $._lambda_capture],
      [$.structured_binding_declarator, $._lambda_capture_identifier],
      [$._function_declarator_core],
      [$.null, $.expression_keyword_parameter],
      [$._logical_or_expression, $.expression_keyword_parameter],
      [$.expression_keyword_parameter, $.operator_argument],
      [$._declarator, $._argument_initialized_name],
      [$.initializer_pair, $.comma_expression],
      [$._standalone_macro_line, $._guarded_constructor_name],
      [$.expression_statement, $._for_statement_body],
      [$.field_expression, $.template_method, $.template_type],
      [$.field_expression, $.template_method],
      [$.qualified_field_identifier, $.template_method, $.template_type],
      [$.destructor_name, $._template_destructor_name],
      [
        $._annotation_type_specifier,
        $._declarator,
        $.attributed_declarator,
        $.type_specifier,
        $._logical_or_expression,
      ],
      [
        $._annotation_type_specifier,
        $._declarator,
        $.attributed_declarator,
        $.type_specifier,
        $._logical_or_expression,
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
    ],

    inline: ($, original) => [
      ...original,
      $._preproc_ifdef_name,
      $._namespace_identifier,
      $._namespace_specifier,
      $._contextual_identifier,
      $._block_statement_item,
      $._declarator_operand,
      $._untyped_operand,
      $._grouped_operand,
      $._requirement,
      $._template_head,
      $._templated_declaration,
    ],

    supertypes: ($, original) => [...original, $._logical_or_expression],

    precedences: ($) => [
      [$.argument_list, $.type_qualifier],
      [$._expression_not_binary, $._class_name],
    ],

    // The built-in type keywords never lex as names, so that `record(int(x));` cannot declare a function named `int`,
    // except as the name of a macro, as in `#define bool int` and `#if defined(int)`.
    reserved: {
      global: ($) => reservedBuiltinTypes($),
      // A catch after a directive can otherwise start a macro-marked function outside the try, and an else that follows
      // nothing would be a macro marking the block after it.
      marker: ($) => [$._typedef_primitive_type, $._non_pack_builtin_type, 'catch', 'else'],
      macro_name: () => [],
      declarator_operand: ($) => [...reservedBuiltinTypes($), $.this, ...expressionOnlyKeywords($)],
    },

    rules: {
      ...inheritedPreprocIfdefRules(),

      preproc_def: ($, original = missingOriginalRule()) =>
        replaceRuleField(original, 'name', reserved('macro_name', $.identifier)),

      _preproc_expression: (_, original = missingOriginalRule()) => reserved('macro_name', original),

      preproc_defined: ($) => {
        const name = reserved('macro_name', $.identifier);
        return choice(prec(PREC.CALL, seq('defined', '(', name, ')')), seq('defined', name));
      },

      // C++ ([lex.name]) admits only XID characters, while the C grammar also admits C17 Annex D ranges such as U+200B.
      identifier: () => token(identifierCharacters()),

      _preproc_ifdef_name: ($) => reserved('macro_name', $.identifier),

      _top_level_expression_statement: ($, original = missingOriginalRule()) =>
        choice(
          original,
          seq(alias($._standalone_macro_line, $.call_expression), sym('_macro_call_end')),
          seq($.co_yield_expression, ';'),
          prec.dynamic(
            -1,
            choice(seq($.call_expression, sym('_macro_call_end')), seq($.identifier, sym('_macro_identifier_end')))
          )
        ),

      _declaration_specifiers: ($, original = missingOriginalRule()) => {
        const annotation = seq($.storage_class_specifier, alias($._macro_attribute_specifier, $.attribute_specifier));
        const suffix = optional(
          choice(prec.dynamic(-18, $.macro_specifier), alias($._calling_convention_marker, $.macro_specifier))
        );
        return choice(
          seq(original, suffix),
          prec(
            1,
            seq(
              repeat($._declaration_modifiers),
              annotation,
              repeat(choice(annotation, prec(1, alias($._macro_attribute_suffix, $.attribute_specifier)))),
              original,
              suffix
            )
          ),
          seq($.storage_class_specifier, field('type', alias($._method_macro_return_type, $.macro_type_specifier))),
          seq(repeat($._declaration_modifiers), sym('_bare_post_type_markers'))
        );
      },

      _macro_attribute_specifier: unbracedMacroAttribute,
      _macro_attribute_suffix: unbracedMacroAttribute,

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
          seq($._conditional_attributes, $._top_level_item),
          seq(choice(...conditionalForms('function_specifier')), $._top_level_item),
          $.ambiguous_macro_declaration,
          alias($._prefixed_macro_line, $.ambiguous_macro_declaration),
          alias(sym('_function_ambiguous_object_declaration'), $.ambiguous_macro_declaration),
          sym('preproc_if'),
          sym('preproc_ifdef'),
          $.namespace_definition,
          $._conditional_namespace_group,
          $.concept_definition,
          $.namespace_alias_definition,
          $.using_declaration,
          $.alias_declaration,
          $.static_assert_declaration,
          $.consteval_block_declaration,
          $.template_declaration,
          prec.dynamic(-20, seq(alias($.identifier, $.macro_specifier), $.template_declaration)),
          $.template_instantiation,
          $.module_declaration,
          $.export_declaration,
          $.import_declaration,
          $.global_module_fragment_declaration,
          $.private_module_fragment_declaration,
          prec.dynamic(-16, alias($._macro_block_statement, $.expression_statement)),
          alias($._constructor_or_destructor_definition, $.function_definition),
          alias($.operator_cast_definition, $.function_definition),
          alias($.operator_cast_declaration, $.declaration),
          alias($._annotated_declaration, $.declaration),
          alias($._annotated_function_definition, $.function_definition)
        ),

      _block_item: ($) =>
        seq(
          choice(
            $._block_statement_item,
            ...conditionalForms('block'),
            $._shared_block,
            alias($._split_if_statement, $.if_statement)
          ),
          // Follows a statement whose `if` stands in a conditional group, or a macro that expands to an `if`. It cannot
          // start a branch, where recovery that drops the `}` of `} else` would keep the closed block open.
          optional($.else_clause)
        ),
      // Each branch of a conditional group opens a block, whose shared statements and `}` follow the group. A group that
      // closes the block stands outside it, as do the statements after the `}` in its branches.
      _shared_block: ($) =>
        seq(choice(...conditionalForms('open_block')), $._shared_block_body, repeat($.catch_clause)),
      _shared_block_body: () => sharedBlockBody(false),
      _shared_else_body: () => sharedBlockBody(true),
      _shared_block_tail: ($) => seq(optional($._shared_block_items), '}'),
      _shared_block_items: ($) => repeat1($._block_item),
      ...singleItemConditionals('block_end', () =>
        seq('}', repeat(sym('catch_clause')), optional(sym('else_clause')), repeat(sym('_block_item')))
      ),
      ...singleItemConditionals('open_block', () => sym('_open_block_items')),
      _open_block_items: ($) => seq(repeat($._block_item), $._open_statement),
      _open_statement: ($) =>
        choice(
          alias($._open_compound_statement, $.compound_statement),
          alias($._open_if_statement, $.if_statement),
          alias($._open_for_statement, $.for_statement),
          alias($._open_while_statement, $.while_statement),
          alias($._open_try_statement, $.try_statement)
        ),
      _open_if_statement: ($) =>
        seq(
          'if',
          ifConditionHead($),
          choice(
            field('consequence', alias($._open_compound_statement, $.compound_statement)),
            seq(
              field('consequence', $._single_statement),
              field('alternative', alias($._open_else_clause, $.else_clause))
            )
          )
        ),
      _open_else_clause: ($) =>
        seq(
          'else',
          choice(alias($._open_compound_statement, $.compound_statement), alias($._open_if_statement, $.if_statement))
        ),
      _open_for_statement: ($) =>
        seq(
          'for',
          '(',
          $._for_statement_body,
          ')',
          field('body', alias($._open_compound_statement, $.compound_statement))
        ),
      _open_while_statement: ($) =>
        seq(
          'while',
          field('condition', $.condition_clause),
          field('body', alias($._open_compound_statement, $.compound_statement))
        ),
      _open_try_statement: ($) => seq('try', field('body', alias($._open_compound_statement, $.compound_statement))),
      // Tie the shift in compound_statement after `{` and its repetition after any statement. The first token
      // inside the directive then decides whether the block continues or an else header starts.
      _open_compound_statement: ($) => prec(-1, seq('{', optional(prec(0, repeat1($._block_item))))),

      // Only what may appear in a function body, so that a statement starting with a name, such as `CHECK(x == y);`,
      // does not also start definitions that bodies never contain.
      _block_statement_item: ($) =>
        choice(
          ...ruleMembers(C.grammar.rules._block_item, 'CHOICE').filter(
            (member) =>
              !isOldStyleFunctionDefinition(member) &&
              !isContextualCItem(member) &&
              !(
                member.type === 'SYMBOL' &&
                (member.name.startsWith('preproc_if') ||
                  ['_statement_empty_declaration', 'function_definition', 'linkage_specification'].includes(
                    member.name
                  ))
              )
          ),
          $.declaration,
          $.type_definition,
          $._empty_declaration,
          $.namespace_alias_definition,
          $.using_declaration,
          $.alias_declaration,
          $.static_assert_declaration,
          $.consteval_block_declaration,
          alias($._macro_block_statement, $.expression_statement),
          alias($._block_macro_line, $.call_expression),
          alias($._block_macro_name_line, $.expression_statement),
          alias($._annotated_declaration, $.declaration)
        ),

      // A call-like macro annotation leading a declaration on the same line, as in `SET_ALIGN(16) Foo object = {};`. It is
      // the call expression a statement starts with; the scanner ends it as an annotation (`_annotation_close`) only before
      // a name that is no statement or non-object declaration keyword, and a call alone on its line stays a statement
      // (`_macro_call_end`).
      _annotated_declaration: ($) => seq(leadingCallAnnotation($), cppDeclaration($)),
      _annotated_function_definition: ($) => seq(leadingCallAnnotation($), functionDefinition($)),

      _macro_block_statement: ($) =>
        seq(
          choice(
            alias('__try', $.identifier),
            $.call_expression,
            $.macro_specifier,
            alias($._member_macro_call, $.call_expression),
            alias($._catch_all_macro, $.call_expression)
          ),
          $.compound_statement
        ),

      _member_macro_call: ($) =>
        seq(
          field('function', alias(sym('_member_macro_type_name'), $.identifier)),
          field('arguments', $.argument_list)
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

      comment: (_, original = missingOriginalRule()) => {
        if (original.type !== 'TOKEN') throw new Error('Expected an inherited comment token.');
        const [line, ...others] = ruleMembers(original.content, 'CHOICE');
        if (!line) throw new Error('Expected an inherited line comment.');
        return token(choice(withCppLineSplices(line), ...others));
      },

      // An attribute name, as in `#if HAS_CPP_ATTRIBUTE(clang::lifetimebound)`.
      _preproc_scoped_name: ($) =>
        seq(field('scope', alias($.identifier, sym('namespace_identifier'))), '::', field('name', $.identifier)),

      preproc_argument_list: ($) =>
        seq(
          '(',
          commaSep(
            choice(
              $._preproc_expression,
              alias(sym('_preproc_scoped_name'), $.qualified_identifier),
              $.system_lib_string,
              $.string_literal,
              $.operator_argument,
              alias($._declarator_operator_argument, $.operator_argument)
            )
          ),
          ')'
        ),
      _preproc_include_token: ($, original = missingOriginalRule()) => choice(original, $.raw_string_literal),

      _conditional_attributes: () => choice(...conditionalForms('attributes')),
      _conditional_declarator_attributes: ($) => seq($._conditional_attributes, repeat($.attribute_specifier)),
      _conditional_attribute: ($) =>
        prec(-1, choice($.attribute_specifier, $.attribute_declaration, $._conditional_attributes)),
      ...preprocIf('_in_attributes', () => sym('_conditional_attribute'), -1),
      _catch_with_directives: ($) => seq(repeat($._standalone_preproc_directive), $.catch_clause),
      // `#ifdef __cplusplus` guards open and close the braces of `extern "C"` or a namespace in separate conditionals.
      _namespace_conditional_item: ($) =>
        choice(
          conditionalScopeItems('', choice($._top_level_item, $._unmatched_brace)),
          // SWIG balances the braces for editors with `#if 0`. Further items after the brace would split complete blocks.
          alias('{', sym('conditional_body_open'))
        ),
      _unmatched_brace: ($) =>
        choice(
          alias($._open_linkage_specification, $.linkage_specification),
          alias($._open_namespace_definition, $.namespace_definition),
          alias('}', sym('conditional_body_close'))
        ),
      _block_conditional_item: ($) => conditionalScopeItems('_in_block', $._block_item),
      _field_conditional_item: ($) =>
        conditionalScopeItems('_in_field_declaration_list', $._field_declaration_list_item),
      ...preprocIf('', () => sym('_namespace_conditional_item'), 0, false),
      ...blockConditionals,
      ...preprocIf('_in_field_declaration_list', () => sym('_field_conditional_item'), 0, false),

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

      type_specifier: ($) =>
        choice(
          $.struct_specifier,
          $.union_specifier,
          $.enum_specifier,
          $.class_specifier,
          $.sized_type_specifier,
          $.primitive_type,
          $.template_type,
          $.dependent_type,
          $.placeholder_type_specifier,
          $.decltype,
          $.typeof_specifier,
          $.pack_index_specifier,
          prec.right(
            choice(alias($.qualified_type_identifier, $.qualified_identifier), C.grammar.rules._type_identifier)
          ),
          alias(choice(...CONTEXTUAL_IDENTIFIER_NAMES), sym('type_identifier'))
        ),

      typeof_specifier: (_, original = missingOriginalRule()) => prec.dynamic(-1, original),

      type_qualifier: (_, original = missingOriginalRule()) => choice(original, 'mutable', 'constinit', 'consteval'),

      type_descriptor: (_, original = missingOriginalRule()) => prec.right(original),

      alignas_qualifier: ($) =>
        seq(
          choice('alignas', '_Alignas'),
          '(',
          choice(
            $._constant_expression,
            $.type_descriptor,
            $.parameter_pack_expansion,
            alias($.type_parameter_pack_expansion, $.parameter_pack_expansion)
          ),
          ')'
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
              seq(repeat1(alias($._macro_attribute_call, $.attribute_specifier)), field('name', $._class_name)),
              seq(
                choice(
                  $._named_class_head,
                  $._derived_class_head,
                  seq(optional($.virtual_specifier), optional($.base_class_clause))
                ),
                field('body', $.field_declaration_list)
              ),
              prec.dynamic(
                1,
                seq(
                  repeat1(choice($.identifier, alias($._macro_attribute_call, $.attribute_specifier))),
                  choice(
                    seq($._derived_class_head, field('body', $.field_declaration_list)),
                    seq($._named_class_head, field('body', alias($._macro_class_body, $.field_declaration_list)))
                  )
                )
              ),
              // An empty body after macros loses to the braced initializer and the function body of the same tokens, but
              // stays where neither can follow, as in `typedef struct API Empty {} Empty;`.
              prec.dynamic(
                -1,
                seq(
                  repeat1(choice($.identifier, alias($._macro_attribute_call, $.attribute_specifier))),
                  field('name', $._class_name),
                  field('body', alias($._empty_macro_class_body, $.field_declaration_list))
                )
              )
            ),
            optional($.attribute_specifier)
          )
        ),

      _named_class_head: ($) => classHeadName($),

      _derived_class_head: ($) =>
        seq(classHeadName($), choice(seq($.virtual_specifier, optional($.base_class_clause)), $.base_class_clause)),

      _macro_class_body: ($) => seq('{', repeat1($._field_declaration_list_item), '}'),
      _empty_macro_class_body: () => seq('{', '}'),

      class_specifier: ($) => seq('class', $._class_declaration),

      union_specifier: ($) => seq('union', $._class_declaration),

      struct_specifier: ($) => seq('struct', $._class_declaration),

      _class_name: ($) =>
        prec.right(
          choice($._type_identifier, $.template_type, alias($.qualified_type_identifier, $.qualified_identifier))
        ),

      function_definition: ($) => functionDefinition($),

      ...bodyDeclarators('function', ($) =>
        choice(
          $._contextual_identifier,
          $.qualified_identifier,
          $.template_function,
          $.operator_name,
          $.destructor_name
        )
      ),
      ...bodyDeclarators('method', ($) => choice($._field_identifier, $.template_method, $.operator_name)),

      declaration: ($) => cppDeclaration($),

      // The C grammar shares its declarator list across declaration forms, which lacks the C++ declarators and their
      // preference for a parameter list over an initializer.
      // As in `function_definition`, without the C grammar's guarded post-type annotations, whose lookahead reads a
      // direct initializer followed by a prototype (`x(3), f(int);`) as an annotation.
      _conditional_function_definition: ($) =>
        choice(
          seq(
            optional($.ms_call_modifier),
            sym('_conditional_function_specifiers'),
            optional($.ms_call_modifier),
            field('declarator', $._declarator),
            field('body', choice($.compound_statement, $.try_statement))
          ),
          seq(
            choice(...conditionalForms('function_head')),
            field('body', choice($.compound_statement, $.try_statement))
          ),
          seq(
            $._declaration_specifiers,
            optional($.ms_call_modifier),
            sym('_function_body_split'),
            field('body', choice($.compound_statement, $.try_statement))
          )
        ),
      ...singleItemConditionals('function_end', () => choice(';', field('body', sym('compound_statement')))),
      ...singleItemConditionals('function_head', () => sym('_conditional_signature')),
      _conditional_signature: ($) =>
        seq(
          optional($.ms_call_modifier),
          $._declaration_specifiers,
          optional($.ms_call_modifier),
          field('declarator', sym('_function_body_declarator'))
        ),

      _conditional_declaration: ($) =>
        seq(
          prec.dynamic(1, sym('_conditional_function_specifiers')),
          commaSep1(field('declarator', declarationItem($))),
          ';'
        ),

      _statement_declaration: ($) => cppDeclaration($, [sym('_declaration_specifiers')]),

      // A call-shaped operand such as `f()` can be a function type or a call. The narrower default-free path
      // keeps the direct-initializer preference for parenthesized outer names, such as `long(x)(f());`.
      ambiguous_declarator: ($) =>
        prec.dynamic(
          3,
          choice(
            seq(field('declarator', $._declarator), $.parameter_or_argument_list),
            seq(
              field('declarator', $._contextual_identifier),
              alias($._call_parameter_or_argument_list, $.parameter_or_argument_list)
            )
          )
        ),

      parameter_or_argument_list: ($) => parameterOrArgumentList($, $.parameter_or_argument),

      _call_parameter_or_argument_list: ($) =>
        parameterOrArgumentList($, alias($._parameter_or_argument_head, $.parameter_or_argument)),

      parameter_or_argument: ($) =>
        seq($._parameter_or_argument_head, '=', field('value', choice($.expression, $.initializer_list))),

      _parameter_or_argument_head: ($) =>
        seq(field('name', $._ambiguous_name), field('operands', $.parenthesized_operands)),

      _ambiguous_name: ($) =>
        reserved(
          'declarator_operand',
          choice(
            contextualIdentifier($),
            alias($.template_function, sym('template_id')),
            alias($._qualified_ambiguous_name, $.qualified_identifier)
          )
        ),

      _qualified_ambiguous_name: ($) =>
        seq(
          $._scope_resolution,
          field('name', choice($._ambiguous_name, alias($.dependent_identifier, sym('dependent_name'))))
        ),

      parenthesized_operands: ($) =>
        seq('(', choice($._untyped_operand, commaSep(seq($._declaration_or_expression_operand, optional('...')))), ')'),

      _declaration_or_expression_operand: ($) => choice($._named_operand, $.operator_operand),

      _named_operand: ($) => choice($._ambiguous_name, $.postfix_operand),

      _declarator_operand: ($) => choice($._named_operand, $._untyped_operand),

      _untyped_operand: ($) => choice($._grouped_operand, alias($._prefix_operand, $.operator_operand)),

      _grouped_operand: ($) => choice($.parenthesized_operands, alias($._grouped_postfix_operand, $.postfix_operand)),

      operator_operand: ($) => seq(field('left', $._ambiguous_name), $._prefix_operand),

      _prefix_operand: ($) =>
        prec.right(PREC.UNARY, seq(field('operator', choice('*', '&', '&&')), field('right', $._declarator_operand))),

      postfix_operand: ($) => postfixOperand($, $._named_operand),

      _grouped_postfix_operand: ($) => postfixOperand($, $._grouped_operand),

      bracketed_operands: ($) => seq('[', optional($._constant_expression), ']'),

      _constant_expression: ($) => choice($._logical_or_expression, $.conditional_expression),

      // In `Box x(slot(grid[i = 0]) = 0);`, the subscript wins over an abstract GNU variable-length array.
      abstract_array_declarator: ($, original = missingOriginalRule()) =>
        replaceRuleField(
          original,
          'size',
          optional(choice($._constant_expression, prec.dynamic(-1, $.expression), '*'))
        ),

      // A typedef's tokens before its `;` are a rule of their own so that every context a typedef appears in shares their
      // parse states; only the state after the `;` differs by what may follow the typedef.
      _type_definition_head: () => withoutTrailingSemicolon(C.grammar.rules.type_definition),
      type_definition: ($) => seq($._type_definition_head, ';'),
      _statement_type_definition_head: () => withoutTrailingSemicolon(C.grammar.rules._statement_type_definition),
      _statement_type_definition: ($) => seq($._statement_type_definition_head, ';'),

      virtual_specifier: () => choice('final', 'override'),

      _non_macro_declaration_modifiers: ($, original = missingOriginalRule()) => choice(original, 'virtual'),

      explicit_function_specifier: ($) =>
        choice('explicit', prec(PREC.CALL, seq('explicit', '(', $._constant_expression, ')'))),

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
              $._class_name,
              optional('...')
            )
          )
        ),

      enumerator_list: (_, original = missingOriginalRule()) => withStandaloneDirectives(original),
      _enumerator_list_item: (_, original = missingOriginalRule()) => withStandaloneDirectives(original),
      _enumerator_directive: (_, original = missingOriginalRule()) => withStandaloneDirectives(original),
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
              seq(optional($._enum_base_clause), field('body', $.enumerator_list))
            ),
            optional($.attribute_specifier)
          )
        ),

      // A rule of its own so that every context an enum appears in shares the states before its name or body.
      _enum_head: ($) =>
        seq(
          'enum',
          optional(choice('class', 'struct')),
          repeat(choice($.attribute_declaration, $.attribute_specifier))
        ),

      _enum_base_clause: ($) =>
        prec.left(
          seq(
            ':',
            field(
              'base',
              choice(
                alias($.qualified_type_identifier, $.qualified_identifier),
                $._type_identifier,
                $.primitive_type,
                $.sized_type_specifier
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

      _dependent_class_name: ($) => seq('typename', $._class_name),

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

      export_declaration: ($) =>
        prec(
          1,
          seq(
            'export',
            choice(
              $.function_definition,
              $.declaration,
              $.type_definition,
              $._empty_declaration,
              $.template_declaration,
              $.namespace_definition,
              $.namespace_alias_definition,
              $.concept_definition,
              $.template_instantiation,
              $.alias_declaration,
              $.using_declaration,
              $.static_assert_declaration,
              $.import_declaration,
              $.linkage_specification,
              prec.dynamic(1, $.declaration_list)
            )
          )
        ),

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

      ...singleItemConditionals('template_head', () => sym('_template_head')),
      _template_head: ($) => seq('template', field('parameters', $.template_parameter_list)),
      template_declaration: ($) => seq($._template_head, $._templated_declaration),
      _conditional_member_template: ($) => seq(choice(...conditionalForms('template_head')), $._templated_declaration),
      _templated_declaration: ($) =>
        seq(
          optional($.requires_clause),
          repeat(
            choice(
              $._conditional_attributes,
              ...conditionalForms('method_specifier'),
              alias($._macro_attribute_call, $.attribute_specifier)
            )
          ),
          choice(
            $._empty_declaration,
            $.alias_declaration,
            $.declaration,
            $.template_declaration,
            $.function_definition,
            alias(sym('_conditional_function_definition'), $.function_definition),
            $.ambiguous_macro_declaration,
            $.concept_definition,
            $.friend_declaration,
            alias($.constructor_or_destructor_declaration, $.declaration),
            alias($._constructor_or_destructor_definition, $.function_definition),
            alias($.operator_cast_declaration, $.declaration),
            alias($.operator_cast_definition, $.function_definition)
          )
        ),

      _prefixed_macro_line: ($) => seq($._declaration_specifiers, alias($._prefixed_macro_call, $.call_expression)),

      _prefixed_macro_call: ($) => macroLine($, '_prefixed_macro_call_name'),

      ambiguous_macro_declaration: ($) =>
        prec.dynamic(
          -1,
          seq(
            $._declaration_specifiers,
            field('declarator', sym('_function_body_declarator')),
            $._ambiguous_macro_suffix
          )
        ),

      _macro_attribute_call: ($) => seq(field('function', $.identifier), field('arguments', $.argument_list)),

      template_instantiation: ($) =>
        prec(
          1,
          seq(
            optional('extern'),
            'template',
            choice(
              seq(
                $.macro_specifier,
                field('declarator', alias($._qualified_constructor_declarator, $.function_declarator))
              ),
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
              $.template_template_parameter_declaration,
              // Outweighs a parameter of the function type `ENABLE_IF(T)`, which real templates do not have.
              prec.dynamic(20, alias($._template_macro_call, $.call_expression))
            )
          ),
          alias(sym('_template_close'), '>')
        ),

      _template_macro_call: ($) =>
        seq(
          field('function', $._template_macro_name),
          field('arguments', alias($._macro_argument_list, $.argument_list))
        ),
      // A rule of its own, because the generator would otherwise settle on the call at the `(` of `R (*F)(T)`: the
      // associativity of `type_specifier` rules out a conflict with shifting it.
      _template_macro_name: ($) => $.identifier,

      type_parameter_declaration: ($) => prec(1, seq(choice('typename', 'class'), optional($._type_identifier))),

      variadic_type_parameter_declaration: ($) =>
        prec(1, seq(choice('typename', 'class'), '...', optional($._type_identifier))),

      optional_type_parameter_declaration: ($) =>
        seq(
          choice('typename', 'class'),
          optional(field('name', $._type_identifier)),
          '=',
          field('default_type', $.type_descriptor)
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

      // A conditional group in a parameter list holds parameters and commas in any order, since a group may start or end
      // with the comma that separates its parameters from the others.
      ...preprocIf('_in_parameter_list', () => sym('_parameter_clause'), 0, false),

      _parameter_clause_item: ($) =>
        choice(
          $.parameter_declaration,
          $.explicit_object_parameter_declaration,
          $.optional_parameter_declaration,
          $.variadic_parameter_declaration,
          alias($.expression_keyword_parameter, $.parameter_declaration)
        ),

      _parameter_group: () => choice(...conditionalForms('parameter_list')),

      // Parameters separated by commas, with conditional groups anywhere between them.
      _parameter_clause: ($) =>
        choice(
          seq($._parameter_entry, repeat($._parameter_group)),
          seq(repeat1($._parameter_group), optional(seq($._parameter_entry, repeat($._parameter_group)))),
          seq(
            optional($._parameter_clause),
            ',',
            repeat($._parameter_group),
            optional(seq($._parameter_entry, repeat($._parameter_group)))
          )
        ),

      _parameter_entry: ($) =>
        choice(
          $.variadic_parameter,
          seq($._parameter_clause_item, optional($.variadic_parameter)),
          prec.dynamic(
            PREC.C_VARIADIC_PARAMETER,
            seq(alias($._non_pack_unnamed_parameter, $.parameter_declaration), $.variadic_parameter)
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

      _non_pack_builtin_type: () => token(prec(1, choice(...BUILTIN_TYPE_KEYWORDS.map(splicedWord)))),

      _non_pack_sized_type: ($) =>
        replaceRuleField(
          C.grammar.rules.sized_type_specifier,
          'type',
          optional(alias($._non_pack_builtin_type, $.primitive_type))
        ),

      explicit_object_parameter_declaration: ($) => seq($.this, $.parameter_declaration),

      // A parameter list competes with the argument list of a direct initialization. With a built-in type, the argument
      // reading of a parameter such as `int (*pf)()` calls a function-style cast (PREC.BUILT_IN_CAST), which loses; with
      // any other type, `name(*obj)()` in `std::string s(name(*obj)());` is commonly a call, so the parameter reading
      // with parentheses (PREC.PAREN_DECLARATOR) keeps losing to it there.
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
          seq(repeat1($.type_qualifier), $._named_macro_parameter)
        ),

      // `_declarator` whose pointer declarators take leading markers, as in `const void *__sized_by(n) buffer`.
      _parameter_declarator: ($) =>
        choice(
          $.attributed_declarator,
          alias($._parameter_pointer_declarator, $.pointer_declarator),
          $.function_declarator,
          $.array_declarator,
          $.parenthesized_declarator,
          $._contextual_identifier,
          $.reference_declarator,
          alias($.qualified_pointer_declarator, $.qualified_identifier),
          $.qualified_identifier,
          $.template_function,
          $.operator_name,
          $.destructor_name,
          $.structured_binding_declarator
        ),

      _parameter_pointer_declarator: ($) =>
        prec.dynamic(
          1,
          prec.right(
            seq($._pointer_head, optional($._parameter_pointer_macros), field('declarator', $._parameter_declarator))
          )
        ),
      _parameter_pointer_macros: ($) =>
        seq(
          choice(
            // A bare pointer annotation competes with arithmetic such as `i*j*mask` in a direct initializer.
            prec.dynamic(-2, $.macro_specifier),
            alias($._leading_macro_call_expression, $.call_expression),
            $._conditional_macro_specifier
          ),
          repeat(choice(pointerQualifier($), $.macro_specifier, $._conditional_macro_specifier))
        ),

      // The scanner cannot tell a sole all-caps call on its own line in a braced argument from a macro line of a block.
      _macro_line_list: ($) =>
        prec(
          1,
          seq(
            '{',
            choice(alias($._block_macro_line, $.call_expression), alias(sym('_block_macro_name'), $.identifier)),
            '}'
          )
        ),

      _standalone_macro_line: ($) => macroLine($, '_standalone_macro_call_name'),
      _block_macro_line: ($) => macroLine($, '_block_macro_call_name'),
      // A macro without arguments alone on its line, as in `THREAD_GUARD` before `return value;`.
      // Outweighed by the class body of `struct API Kind { FOREIGN(Widget) ELEMENT };`, whose macro calls cost 40.
      _block_macro_name_line: ($) => prec.dynamic(-50, alias(sym('_block_macro_name'), $.identifier)),

      // Prefer an ordinary expression when a macro operand also parses as a type or a lone keyword.
      _macro_argument_list: ($) =>
        seq(
          '(',
          optional(
            callArguments(
              $,
              choice(
                alias($._macro_argument_words, sym('macro_argument_tokens')),
                alias($._macro_property_words, sym('macro_argument_tokens')),
                prec.dynamic(-4, alias($._property, $.parameter_declaration)),
                prec.dynamic(-3, alias($._macro_argument_keyword, sym('macro_argument_tokens'))),
                prec.dynamic(-2, choice($.type_descriptor, $.parameter_list)),
                alias($._macro_qualifier_list, $.argument_list),
                prec.dynamic(-1, alias($._sized_type_descriptor, $.type_descriptor))
              )
            )
          ),
          ')'
        ),
      // The qualifiers of a mocked method, as in `MOCK_METHOD(int, size, (), (const, override));`.
      _macro_qualifier_list: ($) =>
        seq('(', choice($.type_qualifier, 'noexcept'), repeat(seq(',', choice($.identifier, 'noexcept'))), ')'),
      // A macro in place of `catch`, as in `CATCH(...) {}`.
      _catch_all_macro: ($) =>
        seq(
          field('function', choice($.identifier, alias(sym('_member_macro_type_name'), $.identifier))),
          field('arguments', alias($._catch_all_argument, $.argument_list))
        ),
      _catch_all_argument: ($) => seq('(', $.variadic_parameter, ')'),

      _macro_argument_keyword: ($) =>
        choice($.type_qualifier, $.storage_class_specifier, 'class', 'struct', 'enum', 'union', 'alignas'),

      // The operand of `Q_PROPERTY(QList<int> sizes READ sizes)`, whose type is more than a word.
      _macro_property_words: ($) =>
        prec.dynamic(
          -1,
          prec.right(seq(alias($._property, $.parameter_declaration), $.identifier, repeat($._property_attribute)))
        ),
      _property_attribute: ($) => choice($.identifier, $.call_expression, $.number_literal, $.true, $.false),
      _property: ($) =>
        seq(
          repeat($._new_type_qualifier),
          field('type', $.type_specifier),
          repeat($._new_type_qualifier),
          field('declarator', $._property_declarator)
        ),
      // Without macros after `*`, since a list of words could end after each of them.
      _property_declarator: ($) =>
        choice(
          $.identifier,
          alias($._property_pointer, $.pointer_declarator),
          alias($._property_reference, $.reference_declarator)
        ),
      _property_pointer: ($) => seq($._abstract_pointer_head, field('declarator', $._property_declarator)),
      _property_reference: ($) => seq($._reference_head, $._property_declarator),
      _macro_argument_words: ($) =>
        prec.right(
          seq(
            choice($.identifier, $.primitive_type),
            choice($.identifier, $.primitive_type, $.true, $.false),
            repeat(choice($._property_attribute, $.primitive_type)),
            optional($.string_literal)
          )
        ),

      // A first leading marker with arguments, as in `const void *__sized_by(n) buffer`, outranks the reading of its name
      // and arguments as a function declarator (+1) whose following name is a trailing annotation (-1), even with two
      // type arguments (-2 each); system headers write this marker, while a function-typed parameter returning a pointer
      // and annotated after its parameter list is rare.
      _leading_macro_call_expression: ($) => leadingMacroCallRule($, 5, $.identifier),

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

      optional_parameter_declaration: ($) =>
        seq(
          $._declaration_specifiers,
          choice(
            seq(field('declarator', $._parameter_declarator), repeat($._parameter_annotation)),
            seq(optional(field('declarator', $._abstract_declarator)), repeat($.attribute_specifier))
          ),
          '=',
          field(
            'default_value',
            choice(
              $._logical_or_expression,
              $.conditional_expression,
              $.assignment_expression,
              alias($._throw_expression, sym('throw_expression')),
              $.initializer_list
            )
          )
        ),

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

      variadic_declarator: ($) => seq('...', optional(seq($._contextual_identifier, repeat($.attribute_declaration)))),

      // `_variadic_declarator` whose pack is named, as in `T&&... args`.
      _annotatable_variadic_declarator: ($) =>
        choice(
          alias($._named_variadic_declarator, $.variadic_declarator),
          alias($._annotatable_variadic_array_declarator, $.array_declarator),
          alias($._annotatable_variadic_pointer_declarator, $.pointer_declarator),
          alias($._annotatable_variadic_reference_declarator, $.reference_declarator)
        ),

      _named_variadic_declarator: ($) => seq('...', $._contextual_identifier, repeat($.attribute_declaration)),

      _annotatable_variadic_array_declarator: ($) =>
        withDeclarator(C.grammar.rules.array_declarator, $._annotatable_variadic_declarator),

      _annotatable_variadic_pointer_declarator: ($) => pointerDeclarator($, $._annotatable_variadic_declarator, 2),

      _annotatable_variadic_reference_declarator: ($) => withReferenceDeclarator($, $._annotatable_variadic_declarator),

      _variadic_declarator: ($) =>
        choice(
          $.variadic_declarator,
          alias($.variadic_array_declarator, $.array_declarator),
          alias($._unnamed_variadic_array_declarator, $.array_declarator),
          alias($.variadic_pointer_declarator, $.pointer_declarator),
          alias($.variadic_reference_declarator, $.reference_declarator)
        ),

      variadic_array_declarator: ($) => withDeclarator(C.grammar.rules.array_declarator, $._variadic_declarator),

      // `T... []` as one token, so that it outlexes the pack-index token `... [`, and so that every rule ending before
      // `...` need not decide on that token whether a pack index follows.
      _unnamed_variadic_array_declarator: () =>
        field('declarator', alias(token(/\.\.\.\s*\[\s*\]/), sym('variadic_declarator'))),

      // `T*...` is a pack, not an unnamed pointer before the `...` of a C variadic function.
      variadic_pointer_declarator: ($) => pointerDeclarator($, $._variadic_declarator, 2),

      variadic_reference_declarator: ($) => withReferenceDeclarator($, $._variadic_declarator),

      _nonempty_braced_initializer: ($) => seq('{', $._initializer_sequence, '}'),

      _gnu_attributed_object: ($) =>
        seq(field('declarator', sym('_function_object_declarator')), repeat1($.attribute_specifier)),

      init_declarator: ($) =>
        choice(
          seq($._gnu_attributed_object, '=', field('value', $._initializer_value)),
          seq(
            field('declarator', $._declarator),
            field('value', alias($._nonempty_braced_initializer, $.initializer_list))
          ),
          prec.dynamic(
            3,
            seq(field('declarator', sym('_function_object_declarator')), field('value', $.initializer_list))
          ),
          // Parenthesized names in `long(x)(f());` compete with a cast. A plain `Box x(Arg());` can also introduce a prototype.
          withDeclarator(
            replaceRuleField(C.grammar.rules.init_declarator, 'value', $._initializer_value),
            $._declarator
          ),
          seq(
            field('declarator', choice($._declarator, prec.dynamic(1, $.parenthesized_declarator))),
            field('value', alias($._nonempty_argument_list, $.argument_list))
          ),
          // A pointer or reference declarator takes the parameter list that follows its name, so `Foo* p(nullptr);`
          // would otherwise read only as a function taking a parameter of type `nullptr`. These alternatives reduce the
          // declarator before the argument list instead: outranking the expression reading when the argument is one
          // that no parameter can be, and as a last resort otherwise, as in `const T& r(*p);`.
          prec.dynamic(
            PREC.KEYWORD_ARGUMENT_INITIALIZATION,
            seq(
              field('declarator', $._argument_initialized_declarator),
              field('value', alias($.keyword_argument_list, $.argument_list))
            )
          ),
          prec.dynamic(
            PREC.POINTER_ARGUMENT_INITIALIZATION,
            seq(
              field(
                'declarator',
                choice(
                  $._argument_initialized_declarator,
                  alias($.argument_initialized_rvalue_reference_declarator, $.reference_declarator)
                )
              ),
              field('value', $.argument_list)
            )
          )
        ),

      // A single argument that starts with a keyword no parameter starts with, as in `Foo* p(nullptr);`,
      // `T* t(new T);`, and `Node* n(this->head);`; a literal or a name may start the operand of a product instead, as
      // in `scale * measure(5);`.
      keyword_argument_list: ($) => seq('(', $._keyword_led_expression, ')'),

      _keyword_led_expression: ($) =>
        choice(
          $.null,
          $.this,
          $.true,
          $.false,
          $.new_expression,
          $.named_cast_expression,
          $.typeid_expression,
          $.sizeof_expression,
          $.alignof_expression,
          $.offsetof_expression,
          $.co_await_expression,
          $.operator_name,
          alias($._operator_template_function, $.template_function),
          alias($.keyword_led_call_expression, $.call_expression),
          alias($.keyword_led_subscript_expression, $.subscript_expression),
          alias($.keyword_led_field_expression, $.field_expression)
        ),
      keyword_led_call_expression: ($) =>
        prec(PREC.CALL, seq(field('function', $._keyword_led_expression), field('arguments', $.argument_list))),
      keyword_led_subscript_expression: ($) =>
        prec(
          PREC.SUBSCRIPT,
          seq(field('argument', $._keyword_led_expression), field('indices', $.subscript_argument_list))
        ),
      keyword_led_field_expression: ($) =>
        seq(
          prec(PREC.FIELD, seq(field('argument', $._keyword_led_expression), field('operator', choice('.', '->')))),
          field('field', fieldExpressionMember($))
        ),

      _initializer_value: ($) => choice($.expression, $.initializer_list, $._conditional_initializer),

      // A conditional may supply the value, as in `int x =` / `#if A` / `1` / `#else` / `2` / `#endif` / `;`. Every arm
      // takes at most one value and may be empty.
      _conditional_initializer: () => choice(...conditionalForms('initializer')),

      preproc_if_in_initializer: () => initializerIf(initializerArms()),

      preproc_ifdef_in_initializer: () => initializerIfdef(initializerArms()),

      preproc_else_in_initializer: () => initializerElse(optional(sym('_initializer_value'))),

      preproc_elif_in_initializer: () => initializerElif(optional(sym('_initializer_value'))),

      preproc_elifdef_in_initializer: () => initializerElifdef(optional(sym('_initializer_value'))),

      _argument_initialized_declarator: ($) =>
        choice(
          alias($.argument_initialized_pointer_declarator, $.pointer_declarator),
          alias($.argument_initialized_reference_declarator, $.reference_declarator)
        ),

      argument_initialized_pointer_declarator: ($) =>
        pointerDeclarator(
          $,
          choice(
            $._argument_initialized_name,
            alias($.argument_initialized_pointer_declarator, $.pointer_declarator),
            alias($.argument_initialized_reference_declarator, $.reference_declarator)
          )
        ),
      argument_initialized_reference_declarator: ($) =>
        prec.dynamic(1, prec.right(withReferenceDeclarator($, $._argument_initialized_name, '&'))),
      // Only the last-resort reading takes `&&`, so that `ready && notify(nullptr);` stays a logical expression.
      argument_initialized_rvalue_reference_declarator: ($) =>
        prec.dynamic(1, prec.right(withReferenceDeclarator($, $._argument_initialized_name, '&&'))),
      _argument_initialized_name: ($) => choice($._contextual_identifier, $.qualified_identifier),

      operator_cast: ($) =>
        prec.dynamic(
          3,
          prec.right(
            1,
            seq(
              'operator',
              $._declaration_specifiers,
              field('declarator', $._abstract_declarator),
              optional($._function_postfix)
            )
          )
        ),

      // A conversion function named in a member access such as `value.operator bool()`, where the parentheses that follow
      // are the call's arguments rather than a declarator.
      _member_operator_cast: ($) =>
        prec.right(
          seq(
            'operator',
            field('type', choice($.primitive_type, $._type_identifier)),
            optional(field('declarator', alias($._member_operator_cast_pointer, $.abstract_pointer_declarator)))
          )
        ),

      _member_operator_cast_pointer: ($) =>
        prec.right(
          seq('*', optional(field('declarator', alias($._member_operator_cast_pointer, $.abstract_pointer_declarator))))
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
          optional(seq('=', field('value', $._constant_expression)))
        ),
      // Repetition balances hidden nodes so field walks stay cheap on generated tables.
      // Groups of four keep the balancing cost down without many extra parser states.
      _initializer_sequence: ($) => {
        const item = choice(
          seq($._initializer_element, ','),
          seq(optional($._initializer_element), $._initializer_directives)
        );
        const remainder = seq(item, optional(seq(item, optional(item))));
        const last = optional($._initializer_element);
        return choice(
          seq(repeat1(seq(item, item, item, item)), optional(remainder), last),
          seq(remainder, last),
          $._initializer_element
        );
      },

      _initializer_directives: ($) => seq($._initializer_directive, optional(',')),

      _initializer_element: ($, original = missingOriginalRule()) =>
        choice(original, $.parameter_pack_expansion, alias($._macro_prefixed_string, $.concatenated_string)),

      _macro_prefixed_string: ($) =>
        // Below the flat concatenation of `"a" B(1) C(2) "d"`, whose strings would otherwise name the last call.
        prec.dynamic(
          -10,
          prec.right(
            seq(
              $.call_expression,
              stringComponent($),
              repeat(
                choice(contextualIdentifier($), stringComponent($), alias($._macro_attribute_call, $.call_expression))
              )
            )
          )
        ),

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

      _constructor_initializers: ($) =>
        choice(
          $.field_initializer_list,
          seq($._constructor_prefix, optional(choice($.field_initializer_list, $._field_initializer_continuation)))
        ),

      _constructor_prefix: ($) =>
        repeat1(
          choice(
            $.attribute_specifier,
            $.attribute_declaration,
            alias($._constructor_annotation_call, $.call_expression),
            $._standalone_preproc_directive,
            ...conditionalForms('constructor_initializers')
          )
        ),
      _constructor_annotation_call: ($) =>
        seq(
          field('function', alias(sym('_constructor_macro_call_name'), $.identifier)),
          field('arguments', $.argument_list)
        ),
      _constructor_initializer_branch: ($) =>
        choice(...exceptionSpecifiers(), seq($._constructor_initializers, optional(','))),
      _standalone_preproc_directive: ($) =>
        choice($.preproc_include, $.preproc_def, $.preproc_function_def, $.preproc_call),
      ...preprocIf('_in_constructor_initializers', () => sym('_constructor_initializer_branch'), 0, false),

      field_initializer_list: ($) => seq(':', $._field_initializer_sequence),

      _field_initializer_sequence: ($) =>
        choice($._field_initializers_ending_in_field, $._field_initializer_conditionals),

      _field_initializers_ending_in_field: ($) =>
        choice(
          $.field_initializer,
          seq($._field_initializers_ending_in_field, ',', $.field_initializer),
          seq($._field_initializer_conditionals, optional(','), $.field_initializer)
        ),

      _field_initializer_conditionals: ($) =>
        choice(
          $._field_initializer_conditional,
          seq($._field_initializers_ending_in_field, optional(','), $._field_initializer_conditional),
          seq($._field_initializer_conditionals, optional(','), $._field_initializer_conditional)
        ),

      _field_initializer_continuation: ($) => seq(optional(','), $._field_initializer_sequence),

      _field_initializer_conditional: ($) =>
        choice($._standalone_preproc_directive, ...conditionalForms('field_initializer_list')),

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
            choice($._field_identifier, $.template_method, alias($.qualified_field_identifier, $.qualified_identifier)),
            choice($.initializer_list, $.argument_list),
            optional('...')
          )
        ),

      _field_declaration_list_item: ($, original = missingOriginalRule()) =>
        choice(
          original,
          ...cppClassMembers($),
          alias($._conditional_member_template, $.template_declaration),
          seq(
            optional($._member_attribute),
            choice($._conditional_attributes, ...conditionalForms('method_specifier')),
            $._field_declaration_list_item
          ),
          seq($._member_attribute, choice(...conditionalForms('field_declaration_list'))),
          $.preproc_include,
          alias(sym('_method_ambiguous_object_declaration'), $.ambiguous_macro_declaration),
          alias($._ambiguous_member_declaration, $.ambiguous_macro_declaration),
          alias($._macro_typed_method_declaration, $.field_declaration),
          alias($._macro_typed_method_definition, $.function_definition),
          seq(alias($._standalone_macro_line, $.call_expression), sym('_macro_call_end')),
          prec.dynamic(-12, seq(alias($._leading_macro_call_expression, $.call_expression), sym('_macro_call_end'))),
          prec.dynamic(
            -40,
            seq(repeat($.attribute_declaration), alias($._leading_macro_call_expression, $.call_expression))
          ),
          // Outweighs the call beside a declaration of the type `items` without a declarator.
          prec.dynamic(-30, alias($._macro_typed_field_declaration, $.field_declaration))
        ),

      // The macro expands to the type, as in `ARRAY(Item *) items;`.
      _macro_typed_field_declaration: ($) =>
        seq(
          field('type', alias($._leading_macro_call_expression, $.call_expression)),
          commaSep1($._field_declaration_item),
          optional($.attribute_specifier),
          ';'
        ),

      _method_macro_return_type: ($) =>
        seq(
          field('name', alias(sym('_member_macro_type_name'), $.identifier)),
          '(',
          field('type', $.type_descriptor),
          ')'
        ),

      _macro_typed_method_signature: ($) =>
        prec.dynamic(
          -5,
          seq(
            repeat($._declaration_modifiers),
            field('type', alias($._method_macro_return_type, $.macro_type_specifier)),
            field('declarator', sym('_method_body_declarator'))
          )
        ),

      _macro_typed_method_declaration: ($) => seq($._macro_typed_method_signature, ';'),
      _macro_typed_method_definition: ($) => seq($._macro_typed_method_signature, field('body', $.compound_statement)),

      // A type before ':' can start an unnamed bit-field. Prefer its complete width even when, as in
      // `Size : sizeof(int);`, the tokens after the colon also look like a separate declaration.
      class_member_label: ($) =>
        prec.dynamic(-100, seq(optional($.access_specifier), field('name', $._class_label_name), ':')),

      _class_label_name: ($) => prec.right($.identifier),

      bitfield_clause: ($) => seq(':', $._constant_expression),

      field_declaration: ($) =>
        seq($._declaration_specifiers, commaSep($._field_declaration_item), optional($.attribute_specifier), ';'),

      _field_declaration_item: ($) =>
        choice(
          $.bitfield_clause,
          seq(
            field('declarator', $._field_declarator),
            field('default_value', alias($._nonempty_braced_initializer, $.initializer_list))
          ),
          prec.dynamic(
            3,
            seq(
              field('declarator', sym('_method_object_declarator')),
              optional($.bitfield_clause),
              field('default_value', $.initializer_list)
            )
          ),
          seq(
            field('declarator', $._field_declarator),
            optional($.bitfield_clause),
            optional(seq('=', field('default_value', $._initializer_value)))
          )
        ),

      ...singleItemConditionals('method_specifier', () =>
        choice(sym('storage_class_specifier'), sym('explicit_function_specifier'), 'virtual')
      ),
      _member_attribute: ($) => choice($.attribute_declaration, $.attribute_specifier),
      ...singleItemConditionals('method_head', () => sym('_conditional_method_signature')),
      _conditional_method_signature: ($) =>
        seq($._declaration_specifiers, field('declarator', sym('_method_body_declarator'))),
      _split_method: ($) =>
        seq(choice(...conditionalForms('method_head')), field('body', choice($.compound_statement, $.try_statement))),
      inline_method_definition: ($) =>
        seq(
          $._declaration_specifiers,
          choice(
            seq(sym('_method_body_split'), field('body', choice($.compound_statement, $.try_statement))),
            seq(
              field('declarator', $._field_declarator),
              choice(
                field('body', choice($.compound_statement, $.try_statement)),
                ...conditionalForms('function_end'),
                $.pure_virtual_clause
              )
            ),
            seq(
              field('declarator', sym('_method_body_declarator')),
              choice($.default_method_clause, $.delete_method_clause)
            )
          )
        ),

      _ambiguous_member_declaration: ($) =>
        prec.dynamic(
          -1,
          seq($._declaration_specifiers, field('declarator', sym('_method_body_declarator')), $._ambiguous_macro_suffix)
        ),

      _ambiguous_macro_suffix: ($) =>
        seq(
          alias($._unexpanded_macro_call, $.call_expression),
          choice(
            prec.dynamic(
              12,
              seq(
                optional(sym('_macro_declaration_boundary')),
                optional(alias(sym('_declarator_macro_name'), $.identifier)),
                ';'
              )
            ),
            prec.dynamic(-9, sym('_macro_declaration_boundary'))
          )
        ),

      _unexpanded_macro_call: ($) =>
        prec.dynamic(
          3,
          seq(
            field(
              'function',
              choice(
                $.identifier,
                alias(sym('_declarator_macro_call_name'), $.identifier),
                alias(sym('_annotation_call_name'), $.identifier),
                alias(sym('_member_macro_type_name'), $.identifier)
              )
            ),
            field('arguments', $.argument_list)
          )
        ),

      _object_annotation_call: ($) =>
        seq(
          field('function', choice($.identifier, alias(sym('_declarator_macro_call_name'), $.identifier))),
          field('arguments', alias($._nonempty_argument_list, $.argument_list))
        ),

      // Outweighs reading `DWORD` as the macro and `WINAPI` as the type in `DWORD WINAPI run(void *);`.
      _calling_convention_marker: ($) =>
        prec.dynamic(1, field('name', alias(sym('_declaration_marker_name'), $.identifier))),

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
            choice(';', $.pure_virtual_clause)
          )
        ),

      constructor_try_statement: ($) =>
        seq('try', $._constructor_initializers, field('body', $.compound_statement), repeat($._catch_item)),

      ...singleItemConditionals('constructor_head', () => sym('_constructor_head')),
      ...singleItemConditionals('constructor_group', () => sym('_constructor_arm')),
      _constructor_arm: ($) =>
        seq(repeat(alias($._constructor_or_destructor_definition, $.function_definition)), $._constructor_head),
      _constructor_head: ($) =>
        seq(
          repeat($._constructor_specifiers),
          field(
            'declarator',
            choice(
              alias($._untyped_function_declarator, $.function_declarator),
              prec.dynamic(-50, $.function_declarator),
              alias($._annotated_constructor_declarator, $.function_declarator),
              alias($._guarded_constructor_declarator, $.function_declarator)
            )
          ),
          optional(alias(sym('_macro_case_identifier'), $.macro_specifier)),
          optional($.field_initializer_list)
        ),
      _guarded_constructor_name: ($) => alias(sym('_standalone_macro_call_name'), $.identifier),
      _guarded_constructor_declarator: ($) =>
        seq(field('declarator', $._guarded_constructor_name), $._function_declarator_seq),
      _split_constructor: ($) => seq(choice(...conditionalForms('constructor_head')), $._shared_constructor_body),
      conditional_constructor_group: ($) =>
        prec.dynamic(-1, seq(choice(...conditionalForms('constructor_group')), $._shared_constructor_body)),
      _shared_constructor_body: ($) => seq(optional($._constructor_initializers), field('body', $.compound_statement)),

      _constructor_or_destructor_definition: ($) =>
        seq(
          repeat($._constructor_specifiers),
          field(
            'declarator',
            choice(
              alias($._untyped_function_declarator, $.function_declarator),
              prec.dynamic(-50, $.function_declarator),
              alias($._qualified_constructor_declarator, $.function_declarator),
              alias($._annotated_constructor_declarator, $.function_declarator)
            )
          ),
          choice(
            seq(optional($._constructor_initializers), field('body', $.compound_statement)),
            seq(
              optional($._constructor_prefix),
              choice(
                field('body', choice($.try_statement, alias($.constructor_try_statement, $.try_statement))),
                $.default_method_clause,
                $.delete_method_clause,
                $.pure_virtual_clause
              )
            )
          )
        ),

      constructor_or_destructor_declaration: ($) =>
        seq(
          repeat($._constructor_specifiers),
          field(
            'declarator',
            choice(
              alias($._untyped_function_declarator, $.function_declarator),
              prec.dynamic(-50, $.function_declarator),
              alias($._qualified_constructor_declarator, $.function_declarator),
              alias($._annotated_constructor_declarator, $.function_declarator)
            )
          ),
          optional($._constructor_prefix),
          ';'
        ),

      // Takes no macros directly after the parameters, since `MACRO() T name() const;` is a macro line and a member, not a function
      // `MACRO`. The rules that use it also take a `function_declarator`, which has them, below every other reading.
      _untyped_function_declarator: ($) =>
        prec.dynamic(
          1,
          seq(
            field('declarator', $._declarator),
            field('parameters', $.parameter_list),
            optional($._function_suffixes),
            optional($.trailing_return_type),
            optional(seq($._function_postfix, optional($._function_annotations)))
          )
        ),

      _qualified_constructor_declarator: ($) =>
        prec.dynamic(
          3,
          seq(field('declarator', choice($.qualified_identifier, $.destructor_name)), $._function_declarator_seq)
        ),

      _enclosing_class_name: ($) => choice($.identifier, alias(sym('_member_macro_type_name'), $.identifier)),

      _named_macro_parameter: ($) => seq(field('type', $.macro_type_specifier), field('declarator', $.identifier)),
      _constructor_macro_parameters: ($) =>
        seq(
          '(',
          alias($._named_macro_parameter, $.parameter_declaration),
          optional(seq(',', $._parameter_clause)),
          ')'
        ),
      _annotated_constructor_declarator: ($) =>
        prec.dynamic(
          4,
          seq(
            field('declarator', $._enclosing_class_name),
            choice(
              $._function_declarator_seq,
              prec.right(
                seq(
                  field('parameters', alias($._constructor_macro_parameters, $.parameter_list)),
                  optional(alias(sym('_macro_case_identifier'), $.macro_specifier))
                )
              )
            )
          )
        ),

      // Outranks the call expression in `X::~X() = default;`, whose assignment reading lexes `default` as an identifier.
      default_method_clause: () => prec.dynamic(12, seq('=', 'default', ';')),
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
            seq(optional(choice('class', 'struct', 'union', 'typename')), $._class_name, ';')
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

      reference_declarator: ($) =>
        prec.dynamic(PREC.REFERENCE_DECLARATOR, prec.right(withReferenceDeclarator($, $._declarator))),
      // Rules of their own, because each declarator that spelled out its head would have its own copy of the parser states.
      _pointer_head: ($) =>
        seq(
          optional($.ms_based_modifier),
          optional(prec.dynamic(2, $.ms_call_modifier)),
          '*',
          optional($._pointer_qualifiers)
        ),
      _abstract_pointer_head: ($) =>
        seq(optional(prec.dynamic(2, $.ms_call_modifier)), '*', optional($._pointer_qualifiers)),
      _pointer_to_member_head: ($) => seq(optional(prec.dynamic(2, $.ms_call_modifier)), $._scope_resolution),
      _reference_head: ($) => seq(choice(...REFERENCE_OPERATORS), optional($.ms_call_modifier)),
      pointer_declarator: ($) => pointerDeclarator($, $._declarator),
      pointer_field_declarator: ($) => pointerDeclarator($, $._field_declarator),
      pointer_type_declarator: ($) => pointerDeclarator($, $._type_declarator),
      _trailing_macro_pointer_declarator: ($) => pointerDeclarator($, $._trailing_macro_object_declarator),
      abstract_pointer_declarator: ($) =>
        prec.dynamic(
          1,
          prec.right(seq($._abstract_pointer_head, field('declarator', optional($._abstract_declarator))))
        ),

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
      reference_field_declarator: ($) =>
        prec.dynamic(PREC.REFERENCE_DECLARATOR, prec.right(withReferenceDeclarator($, $._field_declarator))),
      reference_type_declarator: ($) => prec.dynamic(1, prec.right(withReferenceDeclarator($, $._type_declarator))),

      abstract_reference_declarator: ($) => prec.right(withReferenceDeclarator($, optional($._abstract_declarator))),

      structured_binding_declarator: ($) =>
        prec.dynamic(
          PREC.STRUCTURED_BINDING,
          seq('[', commaSep1(seq(optional('...'), $._contextual_identifier, repeat($.attribute_declaration))), ']')
        ),

      ref_qualifier: () => choice(...REFERENCE_OPERATORS),

      _function_declarator_seq: ($) =>
        choice(
          $._function_declarator_core,
          ...withFunctionSuffixes($, seq($._function_declarator_core, $._function_postfix))
        ),

      _pointer_qualifiers: ($) => repeat1(pointerQualifier($)),
      _pointer_macros: ($) => {
        const macro = choice($.macro_specifier, $._conditional_macro_specifier);
        return seq(macro, repeat(choice(pointerQualifier($), macro)));
      },

      _function_declarator_core: ($) =>
        choice($._function_parameters, ...withFunctionSuffixes($, seq($._function_parameters, $.trailing_return_type))),

      _function_parameters: ($) => choice(...withFunctionSuffixes($, field('parameters', $.parameter_list))),

      // The specifiers after a parameter list, in any order: an order would only reject invalid code and multiply the
      // parse states.
      _function_suffixes: ($) => prec.right(repeat1(functionSuffix($))),

      _function_annotations: ($) => repeat1($._annotated_function_suffixes),

      // Inlining this sequence in repeat1 grows the Wasm. Shift suffixes so attributes stay on the function.
      _annotated_function_suffixes: ($) => prec.right(seq($._function_annotation, optional($._function_suffixes))),

      // A parameter that starts with an expression keyword, which lexes as a type name where no keyword is expected, so
      // `Foo* p(nullptr);` would otherwise read as a function taking a parameter of that type; as a parameter the keyword
      // is expected, and the parameter it starts weighs so little that the function reading loses, or dies at the tokens
      // that follow it.
      expression_keyword_parameter: ($) =>
        prec.dynamic(
          PREC.EXPRESSION_KEYWORD_PARAMETER,
          seq(optional('::'), field('type', alias(choice(...expressionOnlyKeywords($)), sym('type_identifier'))))
        ),

      _conditional_function_suffix: ($) => choice(...exceptionSpecifiers(), $.attribute_specifier, $.requires_clause),
      ...preprocIf('_in_function_suffix', () => sym('_conditional_function_suffix')),

      _function_annotation: ($) =>
        choice(alias($._function_suffix_macro, $.macro_specifier), ...conditionalForms('function_suffix')),
      _function_suffix_macro: ($) =>
        choice(
          $._declarator_macro_specifier,
          seq(field('name', alias(sym('_annotation_call_name'), $.identifier)), field('arguments', $.argument_list))
        ),

      _sized_type_identifier: ($) => prec.dynamic(-9, $._type_identifier),

      macro_specifier: ($, original = missingOriginalRule()) =>
        choice(
          prec.dynamic(-5, original),
          prec.dynamic(5, field('name', alias(sym('_declaration_marker_name'), $.identifier)))
        ),

      // An unexpanded macro in place of the exception specification, as in `int f() NOEXCEPT {}`. The scanner admits only
      // a name that what follows shows to belong to the declarator (see `scan_declarator_macro_name`); it ranks below
      // any reading without the macro.
      _declarator_macro_specifier: ($) =>
        prec.dynamic(
          -2,
          choice(
            prec.dynamic(-14, field('name', alias(sym('_declarator_macro_name'), $.identifier))),
            seq(
              field('name', alias(sym('_declarator_macro_call_name'), $.identifier)),
              field('arguments', $.argument_list)
            )
          )
        ),

      _function_postfix: ($) => prec.dynamic(40, prec.right(choice(repeat1($.virtual_specifier), $.requires_clause))),

      parenthesized_declarator: ($) => prec.dynamic(PREC.PAREN_DECLARATOR, parenthesizedDeclarator($, $._declarator)),
      parenthesized_field_declarator: ($) =>
        prec.dynamic(PREC.PAREN_DECLARATOR, parenthesizedDeclarator($, $._field_declarator)),
      parenthesized_type_declarator: ($) =>
        prec.dynamic(PREC.PAREN_DECLARATOR, parenthesizedDeclarator($, $._type_declarator)),
      abstract_parenthesized_declarator: ($) => prec(1, parenthesizedDeclarator($, $._abstract_declarator)),
      _initialized_parenthesized_declarator: ($) =>
        parenthesizedDeclarator($, alias($._initialized_parenthesized_content, $._declarator)),

      function_declarator: ($) => prec.dynamic(1, seq(field('declarator', $._declarator), $._function_declarator_seq)),

      function_field_declarator: ($) =>
        prec.dynamic(1, seq(field('declarator', $._field_declarator), $._function_declarator_seq)),

      function_type_declarator: ($) =>
        prec(1, seq(field('declarator', $._type_declarator), $._function_declarator_seq)),

      // Without the postfix of a function declarator, so that a requires clause after a trailing return type such as
      // `-> int (*)(T)` belongs to the declared function.
      abstract_function_declarator: ($) =>
        prec(1, seq(field('declarator', optional($._abstract_declarator)), $._function_declarator_core)),

      trailing_return_type: ($) => seq('->', $.type_descriptor),

      noexcept: ($) => prec.right(seq('noexcept', optional(seq('(', optional($._constant_expression), ')')))),

      throw_specifier: ($) => seq('throw', seq('(', commaSep($.type_descriptor), ')')),

      template_type: ($) =>
        seq(
          field('name', alias($._contextual_identifier, sym('type_identifier'))),
          field('arguments', $.template_argument_list)
        ),

      template_method: ($) =>
        seq(field('name', choice($._field_identifier, $.operator_name)), field('arguments', $.template_argument_list)),

      template_function: ($) =>
        seq(field('name', contextualIdentifier($)), field('arguments', $.template_argument_list)),

      // An explicit template argument list after an operator name, as in `operator+<Int>(a, 1)`, is never a comparison.
      _operator_template_function: ($) =>
        prec(2, seq(field('name', $.operator_name), field('arguments', $.template_argument_list))),

      template_argument_list: ($) =>
        seq(
          '<',
          optional(
            seq(repeat(choice(seq($._template_argument, ','), $._conditional_template_arguments)), $._template_argument)
          ),
          alias(sym('_template_close'), '>')
        ),

      _template_argument: ($) =>
        choice(
          prec.dynamic(3, alias($._template_argument_type_identifier, $.type_descriptor)),
          prec.dynamic(3, $.type_descriptor),
          prec.dynamic(2, alias($.type_parameter_pack_expansion, $.parameter_pack_expansion)),
          prec.dynamic(
            1,
            choice(
              seq($._constant_expression, optional($._conditional_template_suffix)),
              alias($._constant_pack_expansion, $.parameter_pack_expansion)
            )
          )
        ),

      _conditional_template_arguments: () => choice(...conditionalForms('template_arguments')),
      _template_argument_branch: ($) => choice(seq($._template_argument, ','), $._conditional_template_arguments),
      ...preprocIf('_in_template_arguments', () => sym('_template_argument_branch'), 0, false),

      _conditional_template_suffix: () => choice(...conditionalForms('template_suffix')),
      _template_suffix_branch: ($) =>
        choice(
          seq(field('operator', choice('&&', '||', 'and', 'or')), field('right', $._constant_expression)),
          $._conditional_template_suffix
        ),
      ...preprocIf('_in_template_suffix', () => sym('_template_suffix_branch'), 0, false),

      // An unqualified or scoped type name or template-id as a template argument is resolved to a type statically instead
      // of by GLR with `expression`. Nested template argument lists split into enough versions that tree-sitter's version
      // limit could otherwise drop the type interpretation.
      _template_argument_type_identifier: ($) => prec(1, field('type', templateArgumentName($))),

      _template_argument_template_type: ($) =>
        prec(1, seq(field('name', $._type_identifier), field('arguments', $.template_argument_list))),

      _template_argument_qualified_type_identifier: ($) =>
        prec(1, seq($._scope_resolution, field('name', templateArgumentName($)))),

      _namespace_head: ($) =>
        seq(
          optional('inline'),
          'namespace',
          repeat(choice($.attribute_declaration, $.attribute_specifier)),
          optional(
            seq(
              field('name', choice($._namespace_identifier, $.nested_namespace_specifier)),
              repeat(choice($.attribute_specifier, alias($._macro_attribute_call, $.call_expression)))
            )
          )
        ),

      namespace_definition: ($) => seq($._namespace_head, field('body', $.declaration_list)),
      _conditional_namespace_group: ($) =>
        seq(
          alias($._namespace_before_branch, $.namespace_definition),
          repeat($._top_level_item),
          alias($._namespace_after_branch, $.namespace_definition)
        ),
      _namespace_before_branch: ($) =>
        seq($._namespace_head, field('body', alias($._body_before_namespace_branch, $.declaration_list))),
      _body_before_namespace_branch: ($) =>
        seq(
          '{',
          repeat($._top_level_item),
          choice(
            alias($._namespace_if_prefix, sym('preproc_if')),
            alias($._namespace_ifdef_prefix, sym('preproc_ifdef'))
          ),
          '}'
        ),
      _namespace_if_prefix: ($) =>
        seq(preprocessor('if'), ...preprocessorConditionFields(), optional($._namespace_conditional_item)),
      _namespace_ifdef_prefix: ($) =>
        seq(
          choice(preprocessor('ifdef'), preprocessor('ifndef')),
          field('name', sym('_preproc_ifdef_name')),
          optional($._namespace_conditional_item)
        ),
      _namespace_after_branch: ($) =>
        seq($._namespace_head, field('body', alias($._body_after_namespace_branch, $.declaration_list))),
      _body_after_namespace_branch: ($) =>
        seq(
          '{',
          optional(choice(sym('preproc_else'), sym('preproc_elif'), sym('preproc_elifdef'))),
          preprocessor('endif'),
          repeat($._top_level_item),
          '}'
        ),

      namespace_alias_definition: ($) =>
        seq(
          'namespace',
          field('name', $._namespace_identifier),
          '=',
          choice($._namespace_identifier, $.nested_namespace_specifier),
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
            seq(choice('namespace', 'enum'), choice($._contextual_identifier, $.qualified_identifier)),
            commaSep1(
              choice($._contextual_identifier, seq(optional('typename'), $.qualified_identifier, optional('...')))
            )
          ),
          ';'
        ),

      _open_namespace_definition: ($) =>
        prec.dynamic(-1, seq($._namespace_head, field('body', alias('{', sym('conditional_body_open'))))),
      ...singleItemConditionals('function_specifier', () =>
        choice(sym('storage_class_specifier'), alias(sym('_linkage_prefix'), sym('linkage_specification')))
      ),
      _linkage_prefix: ($) => seq('extern', field('value', $.string_literal)),
      _open_linkage_specification: ($) =>
        prec.dynamic(-1, seq($._linkage_prefix, field('body', alias('{', sym('conditional_body_open'))))),

      linkage_specification: ($) =>
        seq(
          $._linkage_prefix,
          field(
            'body',
            choice(
              $.function_definition,
              alias(sym('_conditional_function_definition'), $.function_definition),
              $.declaration,
              $.alias_declaration,
              $.declaration_list
            )
          )
        ),

      alias_declaration: ($) =>
        seq(
          'using',
          field('name', $._type_identifier),
          repeat(
            choice(
              $.attribute_declaration,
              $.attribute_specifier,
              $.ms_declspec_modifier,
              alias($._macro_attribute_call, $.call_expression)
            )
          ),
          '=',
          choice(seq(field('type', $.type_descriptor), ';'), $._conditional_alias_type)
        ),

      _conditional_alias_type: () => choice(...conditionalForms('alias_type')),
      _alias_type_branch: ($) => choice(seq(field('type', $.type_descriptor), ';'), $._conditional_alias_type),
      ...preprocIf('_in_alias_type', () => sym('_alias_type_branch'), 0, false),

      static_assert_declaration: ($) =>
        seq(
          'static_assert',
          '(',
          field('condition', $._constant_expression),
          optional(seq(',', field('message', $._string))),
          ')',
          ';'
        ),

      consteval_block_declaration: ($) => seq('consteval', field('body', $.compound_statement)),

      concept_definition: ($) =>
        seq('concept', field('name', $._contextual_identifier), '=', $._constant_expression, ';'),

      _top_level_statement: ($, original = missingOriginalRule()) => withCppStatements($, original),

      case_statement: (_, original = missingOriginalRule()) => cppCaseValues(original),
      _case_statement_item: ($, original = missingOriginalRule()) =>
        choice(
          original,
          prec.dynamic(1, alias($._block_macro_line, $.call_expression)),
          alias($._block_macro_name_line, $.expression_statement)
        ),
      _single_case_statement: (_, original = missingOriginalRule()) => cppCaseValues(original),

      _unlabeled_non_case_statement: ($, original = missingOriginalRule()) => withCppStatements($, original),

      _single_unattributed_non_case_statement: ($, original = missingOriginalRule()) => withCppStatements($, original),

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

      ...singleItemConditionals('if_consequence', () => sym('_single_statement')),
      ...singleItemConditionals('if_start', () =>
        seq(
          'if',
          '(',
          optional(seq(field('left', sym('_logical_or_expression')), field('operator', choice('&&', '||'))))
        )
      ),
      _split_if_statement: ($) =>
        prec.right(
          seq(
            choice(...conditionalForms('if_start')),
            field('condition', alias($._condition_end, $.condition_clause)),
            field('consequence', $._single_statement),
            optional(field('alternative', $.else_clause))
          )
        ),
      _condition_end: ($) => seq(field('value', $.expression), ')'),
      ...singleItemConditionals('else_header', openElseHeader, () => choice(openElseHeader(), sym('preproc_call'))),
      // The first branch that is not empty opens with an `else`, possibly inside a nested conditional (`#if A` `#if B` `else if (b) {}`
      // `#endif` `#endif`), which tells it from a following conditional of block items, and may continue with simple
      // statements, or after a braced `else` with any block items; a later branch may omit the `else` and hold any
      // block items. Compound statements or directives after any other `else` of the first branch would let error
      // recovery in branches with unbalanced braces (`#ifdef X` `} else if (b) {`) merge the functions that follow
      // into one.
      ...singleItemConditionals(
        'if_alternative',
        () =>
          choice(
            seq(
              ifBranchAlternative(),
              repeat(
                choice(
                  sym('expression_statement'),
                  sym('declaration'),
                  sym('return_statement'),
                  sym('break_statement'),
                  sym('continue_statement')
                )
              )
            ),
            seq(alias(sym('_braced_else_clause'), sym('else_clause')), repeat1(sym('_block_item')))
          ),
        () => seq(optional(ifBranchAlternative()), repeat(sym('_block_item'))),
        true
      ),
      _scope_macro_name: ($) => alias($.identifier, $.macro_specifier),
      // The generator weighs a shift by the precedence of the step before it, so `prec(1)` covers the consequence or
      // the conditional that an `else` follows: a dangling `else` then attaches to the innermost `if` ([stmt.if])
      // without forking. A directive after either stays a conflict, since only the first token of its branch tells an
      // alternative from a following statement.
      if_statement: ($) => {
        const markedBlock = seq($._scope_macro_name, field('consequence', $.compound_statement));
        const consequence = choice(
          markedBlock,
          field('consequence', choice($._single_statement, ...conditionalForms('if_consequence')))
        );
        return seq(
          'if',
          choice(
            seq(
              ifConditionHead($),
              choice(
                // A conditional group may end between the header and its statement, which then follows the group.
                sym('_guarded_arm_end'),
                consequence,
                prec.right(
                  seq(
                    field('consequence', alias($._open_compound_statement, $.compound_statement)),
                    conditionalBlockEnd(true),
                    optional(field('alternative', $.else_clause))
                  )
                ),
                seq(markedBlock, $._scope_macro_name, field('alternative', $.else_clause)),
                prec(1, seq(consequence, field('alternative', $.else_clause))),
                seq(consequence, $._if_conditional_alternatives)
              )
            ),
            seq(
              constevalHead(),
              // Seams stay out of consteval blocks, whose only alternative is a braced `else` ([stmt.if]).
              choice(
                field('consequence', $.compound_statement),
                prec(
                  1,
                  seq(
                    field('consequence', $.compound_statement),
                    field('alternative', alias($._braced_else_clause, $.else_clause))
                  )
                )
              )
            )
          )
        );
      },
      _if_conditional_alternatives: ($) => {
        const conditional = field('alternative', choice(...conditionalForms('if_alternative')));
        return choice(
          conditional,
          prec(1, seq(conditional, field('alternative', $.else_clause))),
          seq(conditional, $._if_conditional_alternatives)
        );
      },

      else_clause: ($, original = missingOriginalRule()) => choice(original, seq('else', sym('_guarded_arm_end'))),
      _braced_else_clause: ($) => seq('else', $.compound_statement),

      // Using prec(1) instead of prec.dynamic(1) causes issues with the
      // range loop's declaration specifiers if `int` is passed in, it'll
      // always prefer the standard for loop and give us a parse error.
      _for_statement_body: ($, original = missingOriginalRule()) => {
        const [initializer, ...rest] = ruleMembers(
          replaceRuleField(original, 'condition', optional(conditionValue($))),
          'SEQ'
        );
        if (!initializer) throw new Error('Expected inherited for-loop initializer alternatives.');
        return prec.dynamic(
          1,
          seq(choice(initializer, field('initializer', choice($.alias_declaration, $.type_definition))), ...rest)
        );
      },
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
          field('value', conditionValue($)),
          repeat(choice(...conditionalForms('condition_tail'))),
          ')'
        ),
      ...singleItemConditionals('condition_tail', () =>
        seq(field('operator', choice('&&', '||', 'and', 'or')), field('right', sym('expression')))
      ),

      condition_declaration: ($) =>
        seq(
          $._declaration_specifiers,
          field('declarator', $._declarator),
          choice(seq('=', field('value', choice($.expression, $.initializer_list))), field('value', $.initializer_list))
        ),

      return_statement: ($, original = missingOriginalRule()) =>
        seq(choice(original, seq('return', $.initializer_list, ';'))),

      co_return_statement: ($) => seq('co_return', optional(choice($.expression, $.initializer_list)), ';'),

      co_yield_expression: ($) =>
        prec.right(
          PREC.ASSIGNMENT,
          seq(field('head', 'co_yield'), field('operand', choice($.expression, $.initializer_list)))
        ),

      throw_statement: ($) => prec(1, seq($._throw_expression, ';')),

      _throw_expression: ($) => prec.right(PREC.ASSIGNMENT, seq('throw', optional($.expression))),

      try_statement: ($) => seq('try', field('body', $.compound_statement), repeat($._catch_item)),

      // A trailing conditional that only defines macros belongs to the enclosing scope.
      _catch_item: ($) =>
        choice(
          $._catch_with_directives,
          prec.dynamic(-1, seq(repeat($._standalone_preproc_directive), $._catch_conditional))
        ),
      _catch_conditional: () => choice(...conditionalForms('catch_clauses')),
      // Share the same nonempty arm sequence across the conditional openers and alternatives.
      _catch_alternative: ($) =>
        choice(
          alias($._else_handlers, sym('preproc_else')),
          alias($._elif_handlers, sym('preproc_elif')),
          alias($._elifdef_handlers, sym('preproc_elifdef'))
        ),
      _catch_arms: ($) =>
        choice(
          seq(repeat1(catchBranchItem($)), optional(field('alternative', $._catch_alternative))),
          field('alternative', $._catch_alternative)
        ),
      _handler_condition: () => seq(...preprocessorConditionFields()),
      preproc_if_in_catch_clauses: ($) =>
        seq(preprocessor('if'), $._handler_condition, optional($._catch_arms), preprocessor('endif')),
      preproc_ifdef_in_catch_clauses: ($) =>
        seq(
          choice(preprocessor('ifdef'), preprocessor('ifndef')),
          field('name', sym('_preproc_ifdef_name')),
          optional($._catch_arms),
          preprocessor('endif')
        ),
      _elif_handlers: ($) => seq(preprocessor('elif'), $._handler_condition, optional($._catch_arms)),
      _elifdef_handlers: ($) =>
        seq(
          choice(preprocessor('elifdef'), preprocessor('elifndef')),
          field('name', sym('_preproc_ifdef_name')),
          optional($._catch_arms)
        ),
      _else_handlers: ($) => seq(preprocessor('else'), repeat(catchBranchItem($))),

      // A macro that expands to nothing before a call, as in Qt's `emit label->renamed(name);`.
      expression_statement: ($, original = missingOriginalRule()) =>
        choice(
          original,
          prec.dynamic(
            -20,
            seq(
              alias($.identifier, $.macro_specifier),
              alias(choice(sym('_marked_member_call'), sym('_marked_name_call')), $.call_expression),
              ';'
            )
          ),
          prec.dynamic(-50, seq(alias(sym('_statement_macro_call'), $.call_expression), ';'))
        ),
      // Statements that a macro runs, as in `DEBUG(log() << "size"; print(size););` and `DEBUG(for (int x : xs) log(x));`.
      _statement_macro_call: ($) =>
        seq(field('function', $.identifier), field('arguments', alias($._statement_argument_list, $.argument_list))),
      _statement_argument_list: ($) =>
        seq(
          '(',
          optional(seq($.expression, ',')),
          choice(
            seq(
              repeat1(
                choice(
                  alias($._argument_expression_statement, $.expression_statement),
                  $.declaration,
                  $.if_statement,
                  $.for_statement,
                  $.for_range_loop,
                  $.while_statement,
                  $.do_statement,
                  $.switch_statement,
                  $.return_statement,
                  $.break_statement,
                  $.continue_statement,
                  $.goto_statement,
                  $.try_statement,
                  $.compound_statement
                )
              ),
              optional(choice($.expression, $._unterminated_statement))
            ),
            $._unterminated_statement
          ),
          ')'
        ),
      // Without a comma expression, which error recovery would make of the arguments around an unreadable one.
      _argument_expression_statement: ($) => seq($.expression, ';'),
      _unterminated_statement: ($) =>
        choice(
          alias($._unterminated_for_statement, $.for_statement),
          alias($._unterminated_for_range_loop, $.for_range_loop),
          alias($._unterminated_if_statement, $.if_statement)
        ),
      _unterminated_body: ($) => choice($.expression, $._unterminated_statement),
      _unterminated_for_statement: ($) =>
        seq('for', '(', $._for_statement_body, ')', field('body', $._unterminated_body)),
      _unterminated_for_range_loop: ($) =>
        seq('for', '(', $._for_range_loop_body, ')', field('body', $._unterminated_body)),
      _unterminated_if_statement: ($) =>
        seq(
          'if',
          field('condition', $.condition_clause),
          choice(
            field('consequence', $._unterminated_body),
            seq(
              field('consequence', $._single_statement),
              field('alternative', alias($._unterminated_else_clause, $.else_clause))
            )
          )
        ),
      _unterminated_else_clause: ($) => seq('else', $._unterminated_body),
      // The object is a name so that `count -1` stays a subtraction instead of a marked `-1`.
      _marked_member_call: ($) =>
        seq(field('function', alias(sym('_marked_member'), $.field_expression)), field('arguments', $.argument_list)),
      _marked_name_call: ($) => seq(field('function', $.identifier), field('arguments', $.argument_list)),
      _marked_member: ($) =>
        seq(
          field(
            'argument',
            choice(
              $.identifier,
              $.this,
              alias(sym('_marked_member'), $.field_expression),
              alias(sym('_marked_member_call'), $.call_expression)
            )
          ),
          field('operator', choice('.', '->')),
          field('field', $._field_identifier)
        ),

      catch_clause: ($) =>
        seq(
          'catch',
          field('parameters', alias($._catch_parameter_list, $.parameter_list)),
          field('body', $.compound_statement)
        ),
      _catch_parameter_list: ($) => seq('(', choice($.parameter_declaration, $.variadic_parameter), ')'),

      _expression_not_binary: ($, original = missingOriginalRule()) => choice(...nonBinaryExpressions($, original)),

      _string: ($) => choice(stringComponent($), $.concatenated_string),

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
        prec(
          PREC.SUBSCRIPT,
          seq(field('argument', $._logical_or_expression), field('indices', $.subscript_argument_list))
        ),

      subscript_argument_list: ($) =>
        seq('[', commaSep(choice($.expression, $.parameter_pack_expansion, $.initializer_list)), ']'),

      call_expression: ($, original = missingOriginalRule()) =>
        choice(
          prec.dynamic(1, replaceRuleField(original, 'function', $._logical_or_expression)),
          prec.dynamic(
            PREC.BUILT_IN_CAST,
            seq(
              field(
                'function',
                choice(
                  $.primitive_type,
                  alias(choice('unsigned', 'signed', 'long', 'short'), $.sized_type_specifier),
                  alias($._dependent_class_name, $.dependent_type),
                  $.placeholder_type_specifier,
                  $.decltype
                )
              ),
              field('arguments', $.argument_list)
            )
          )
        ),

      // The member designator may name a nested member or an array element, as in `offsetof(S, a.b[2])`.
      offsetof_expression: (_, original = missingOriginalRule()) =>
        choice(
          original,
          prec(
            PREC.OFFSETOF,
            seq(
              'offsetof',
              '(',
              field('type', sym('type_descriptor')),
              ',',
              field('member', sym('_field_identifier')),
              repeat1(choice(seq('.', field('member', sym('_field_identifier'))), seq('[', sym('expression'), ']'))),
              ')'
            )
          )
        ),

      co_await_expression: ($) =>
        prec.left(PREC.UNARY, seq(field('operator', 'co_await'), field('argument', $._logical_or_expression))),

      new_expression: ($) => {
        const parenthesizedType = seq('(', field('type', $.type_descriptor), ')');
        const initializer = field('arguments', choice($.argument_list, $.initializer_list));
        const placement = field('placement', choice($.argument_list, alias($._nothrow_placement, $.argument_list)));
        return prec.right(
          PREC.NEW,
          seq(
            optional('::'),
            'new',
            choice(
              seq(
                optional(placement),
                repeat($._new_type_qualifier),
                field('type', $.type_specifier),
                repeat($._new_type_qualifier),
                field('declarator', optional($._new_declarator)),
                optional(initializer)
              ),
              parenthesizedType,
              // Two parenthesized groups also read as a placement and a parenthesized type. Real code means a type and
              // its initializer (`new (Handle)(arg)`), except after `std::nothrow`, which `_nothrow_placement` lexes
              // apart.
              prec.dynamic(10, seq(parenthesizedType, initializer)),
              seq(placement, parenthesizedType),
              // Outweighs a call of the two-group form, which `new (p) (T)(x)` would otherwise read as.
              prec.dynamic(20, seq(placement, parenthesizedType, initializer))
            )
          )
        );
      },

      // `nothrow` is a keyword after `new (std::`, so every placement accepts this form, with any further arguments.
      _nothrow_placement: ($) =>
        seq('(', alias($._std_nothrow, $.qualified_identifier), optional(seq(',', callArguments($))), ')'),
      _std_nothrow: ($) =>
        seq(field('scope', $._namespace_identifier), '::', field('name', alias('nothrow', $.identifier))),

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
      new_declarator: ($) => newArrayDimension($, $.expression),
      _new_array_dimension: ($) => newArrayDimension($, $._constant_expression),

      // `[]` as one token keeps `delete[] P;` from reading as `delete` of a lambda whose all-caps `P` is a macro.
      _array_delete_operator: () => prec(PREC.LAMBDA + 1, seq(optional('::'), 'delete', choice('[]', seq('[', ']')))),

      delete_expression: ($) =>
        seq(choice(seq(optional('::'), 'delete'), $._array_delete_operator), $._logical_or_expression),

      field_expression: ($) =>
        seq(
          prec(PREC.FIELD, seq(field('argument', $._logical_or_expression), field('operator', choice('.', '->')))),
          field('field', fieldExpressionMember($))
        ),

      type_requirement: ($) => seq('typename', $._class_name, ';'),

      compound_requirement: ($) =>
        seq('{', $.expression, '}', optional('noexcept'), optional($.trailing_return_type), ';'),

      simple_requirement: ($) => seq(choice($.expression, $.comma_expression), ';'),

      nested_requirement: ($) => seq('requires', field('constraint', $._logical_or_expression), ';'),

      _requirement: ($) =>
        choice($.simple_requirement, $.type_requirement, $.compound_requirement, $.nested_requirement),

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
        prec.right(
          choice(
            seq(
              optional($._lambda_prefix),
              field('parameters', $.parameter_list),
              optional($._lambda_suffixes),
              optional($.trailing_return_type),
              optional($.requires_clause)
            ),
            $._lambda_prefix,
            seq(
              optional($._lambda_prefix),
              alias($._lambda_macro_call, $.macro_specifier),
              optional($._lambda_suffixes),
              optional($.trailing_return_type)
            ),
            seq(optional($._lambda_prefix), $.trailing_return_type)
          )
        ),
      _lambda_prefix: ($) =>
        repeat1(
          choice(
            lambdaSuffix($),
            alias($._lambda_macro_name, $.macro_specifier),
            alias($._lambda_execution_space, $.macro_specifier),
            ...conditionalForms('function_suffix')
          )
        ),
      _lambda_macro_name: ($) => field('name', $.identifier),
      _lambda_execution_space: ($) => field('name', alias(sym('_execution_space_name'), $.identifier)),
      // `MACRO(x) {` is a macro call or a macro and the lambda's parameters. Names and calls alone are arguments, as in
      // `[&] REQUIRES(mutex) {}`; whatever else can declare parameters does, as in `[=] HOST_DEVICE (T &x) {}`.
      _lambda_macro_call: ($) =>
        choice(
          prec.dynamic(10, seq($._lambda_macro_name, field('arguments', alias($._name_arguments, $.argument_list)))),
          prec.dynamic(-10, seq($._lambda_macro_name, field('arguments', $.argument_list)))
        ),
      _name_arguments: ($) => seq('(', $._name_argument, repeat(seq(',', $._name_argument)), ')'),
      _name_argument: ($) => choice($.identifier, $.qualified_identifier, $.call_expression),
      _lambda_suffixes: ($) => prec.right(repeat1(choice(lambdaSuffix($), $._function_annotation))),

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

      lambda_default_capture: () => choice('=', '&'),

      _lambda_capture_identifier: ($) =>
        seq(
          optional('&'),
          choice(
            $._contextual_identifier,
            $.qualified_identifier,
            alias($.identifier_parameter_pack_expansion, $.parameter_pack_expansion)
          )
        ),

      lambda_capture_initializer: ($) =>
        seq(
          optional('&'),
          optional('...'),
          choice(
            seq(
              field('left', $._contextual_identifier),
              choice(
                seq('=', field('right', choice($.expression, $.initializer_list))),
                field('right', $.initializer_list)
              )
            ),
            seq(field('left', $.identifier), field('right', $.argument_list))
          )
        ),

      _lambda_capture: ($) =>
        choice(seq(optional('*'), $.this), $._lambda_capture_identifier, $.lambda_capture_initializer),

      _fold_operator: () => choice(...FOLD_OPERATORS),
      _unary_left_fold: ($) =>
        seq(field('left', '...'), field('operator', $._fold_operator), field('right', $._logical_or_expression)),
      _unary_right_fold: ($) =>
        choice(
          ...FOLD_OPERATORS.map((operator) =>
            seq(field('left', $._logical_or_expression), field('operator', operator), field('right', '...'))
          )
        ),
      _binary_fold: ($) =>
        choice(
          ...FOLD_OPERATORS.map((operator) =>
            seq(
              field('left', $._logical_or_expression),
              field('operator', operator),
              '...',
              operator,
              field('right', $._logical_or_expression)
            )
          )
        ),

      fold_expression: ($) => seq('(', choice($._unary_right_fold, $._unary_left_fold, $._binary_fold), ')'),

      // pack-index-specifier and pack-index-expression ([dcl.type.pack.index], [expr.prim.pack.index]). One `...[`
      // token keeps the pack name from conflicting with every other `...` that can follow a name. It admits the space
      // real code puts in `members... [I]`.
      pack_index_specifier: ($) =>
        seq(
          field('pack', alias($.identifier, sym('type_identifier'))),
          $._pack_index_open,
          field('index', $.expression),
          ']'
        ),
      pack_index_expression: ($) =>
        seq(field('pack', $.identifier), $._pack_index_open, field('index', $.expression), ']'),
      _pack_index_open: () => alias(token(/\.\.\.\s*\[/), '...['),

      parameter_pack_expansion: ($) => packExpansion(choice($.expression, $.initializer_list)),
      _constant_pack_expansion: ($) => packExpansion($._constant_expression),

      type_parameter_pack_expansion: ($) => seq(field('pattern', $.type_descriptor), '...'),

      identifier_parameter_pack_expansion: ($) => seq(field('pattern', $._contextual_identifier), '...'),

      sizeof_expression: ($) =>
        prec.right(
          PREC.SIZEOF,
          choice(
            seq('sizeof', field('value', $._logical_or_expression)),
            // `sizeof(x)` reads `x` as an expression rather than as a type when it can be either, but `sizeof(ns::T)`
            // and `sizeof(T<int>)` read a type.
            prec.dynamic(-1, seq('sizeof', '(', field('type', $.type_descriptor), ')')),
            prec.dynamic(
              1,
              seq('sizeof', '(', field('type', alias($.qualified_type_descriptor, $.type_descriptor)), ')')
            ),
            seq('sizeof', '...', '(', field('value', $._contextual_identifier), ')'),
            // A size cannot take a postfix operator, so one after `sizeof(ns::x)` makes `ns::x` an expression. This
            // outweighs the type reading of the qualified name together with the postfix expression applied to it.
            prec.dynamic(2, seq('sizeof', field('value', $._sizeof_qualified_postfix_expression)))
          )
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
      parenthesized_qualified_identifier: ($) => seq('(', choice($.qualified_identifier, $.template_function), ')'),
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
        field('type', choice(alias($.qualified_type_identifier, $.qualified_identifier), $.template_type)),

      unary_expression: ($, original = missingOriginalRule()) =>
        choice(
          replaceRuleField(original, 'argument', $._logical_or_expression),
          prec.left(
            PREC.UNARY,
            seq(field('operator', choice('not', 'compl')), field('argument', $._logical_or_expression))
          )
        ),

      binary_expression: ($, original = missingOriginalRule()) => {
        /** @type {[string, number][]} */
        const table = [['<=>', PREC.THREE_WAY], ...ALTERNATIVE_BINARY_OPERATORS];

        const operands = replaceRuleField(
          replaceRuleField(original, 'left', $._logical_or_expression),
          'right',
          $._logical_or_expression
        );
        const inherited = ruleMembers(operands, 'CHOICE').map((rule) => {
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
              seq(
                field('left', $._logical_or_expression),
                field('operator', operator),
                field('right', $._logical_or_expression)
              )
            );
          })
        );
      },

      cast_expression: ($, original = missingOriginalRule()) =>
        prec.left(PREC.CAST, replaceRuleField(original, 'value', $._logical_or_expression)),

      pointer_expression: ($, original = missingOriginalRule()) =>
        replaceRuleField(original, 'argument', $._logical_or_expression),

      update_expression: ($, original = missingOriginalRule()) =>
        replaceRuleField(original, 'argument', $._logical_or_expression),

      conditional_expression: ($, original = missingOriginalRule()) =>
        replaceRuleField(
          replaceRuleField(original, 'condition', $._logical_or_expression),
          'alternative',
          // A bit-field width consumes the longest conditional-expression, including an assignment in this arm.
          cppExpression($, prec(PREC.ASSIGNMENT - 1, $._logical_or_expression))
        ),

      // The compound_statement is added to parse macros taking statements as arguments, e.g. MYFORLOOP(1, 10, i, { foo(i); bar(i); })
      // The operator arguments are added to parse macros taking operators as arguments, e.g. DEFINE_COMPARISON(NE, !=)
      argument_list: ($) => choice(seq('(', optional($._conditional_initializer), ')'), $._nonempty_argument_list),
      // A type passed to a macro that no expression can spell. The qualifiers are only the two that types in arguments
      // start with, so that others, as in `__attribute__((noreturn))`, stay names.
      _type_argument: ($) => {
        const type = field('type', $.type_specifier);
        const qualifiers = repeat1($._new_type_qualifier);
        const declarator = field('declarator', choice($.abstract_pointer_declarator, $.abstract_reference_declarator));
        return choice(
          seq(qualifiers, type, optional(qualifiers), optional(declarator)),
          seq(type, choice(qualifiers, seq(optional(qualifiers), declarator))),
          field(
            'type',
            choice(
              $.sized_type_specifier,
              $.struct_specifier,
              $.union_specifier,
              $.enum_specifier,
              $.class_specifier,
              $.dependent_type
            )
          )
        );
      },
      // A variable that a macro declares, as in `ASSIGN_OR_RETURN(auto *item, find(key))`.
      _declared_argument: ($) =>
        seq(
          repeat($._new_type_qualifier),
          field('type', $.type_specifier),
          repeat($._new_type_qualifier),
          field(
            'declarator',
            choice(
              $.identifier,
              $.pointer_declarator,
              $.reference_declarator,
              $.array_declarator,
              $.function_declarator,
              $.structured_binding_declarator
            )
          )
        ),
      _initialized_argument: ($) => seq($._declared_argument, '=', field('default_value', $.expression)),
      _nonempty_argument_list: ($) => seq('(', callArguments($), ')'),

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
          // Not the `&&` token: accepting it here would make `&&label` in `f(1, &&label)` lex as one token.
          seq('&', '&')
        ),

      destructor_name: ($) => prec(1, seq('~', $._contextual_identifier)),

      _template_destructor_name: ($) => prec(1, seq('~', $._contextual_identifier, $.template_argument_list)),

      // Only after `.` or `->`: an expression starting with `~Ts...[0]` is a complement, and [expr.prim.id.qual] forbids
      // `A::~Ts...[0]`.
      _pack_index_destructor_name: ($) => seq('~', $.pack_index_specifier),

      compound_literal_expression: ($, original = missingOriginalRule()) =>
        choice(
          original,
          seq(
            field(
              'type',
              choice(
                $._class_name,
                alias($._dependent_class_name, $.dependent_type),
                $.placeholder_type_specifier,
                $.decltype,
                $.pack_index_specifier,
                $.primitive_type,
                alias(choice('unsigned', 'signed', 'long', 'short'), $.sized_type_specifier)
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
                  $.pack_index_specifier,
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
              prec.dynamic(1, seq(optional('template'), contextualIdentifier($))),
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

      _logical_or_expression: ($) =>
        choice(
          ...nonBinaryExpressions($, C.grammar.rules._expression_not_binary).filter(
            (rule) => rule.type !== 'SYMBOL' || !['conditional_expression', 'assignment_expression'].includes(rule.name)
          ),
          $.binary_expression,
          alias($.pointer_to_member_expression, $.binary_expression),
          $.named_cast_expression,
          $.typeid_expression
        ),

      expression: ($) => cppExpression($, $._logical_or_expression),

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
          seq(
            field('left', $._logical_or_expression),
            field('operator', choice('.*', '->*')),
            field('right', $._logical_or_expression)
          )
        ),

      assignment_expression: ($) =>
        prec.right(
          PREC.ASSIGNMENT,
          seq(
            field('left', $._logical_or_expression),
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
        prec.right(PREC.UNARY, seq('^^', choice('::', $._logical_or_expression, $.primitive_type))),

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
        const literal = stringComponent($);
        const name = contextualIdentifier($);
        const macro = alias($._macro_attribute_call, $.call_expression);
        const part = choice(name, literal, macro);
        return prec.right(seq(choice(seq(name, literal), seq(literal, part)), repeat(part)));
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

      literal_suffix: () => token.immediate(identifierCharacters()),

      _string_suffix: () => token.immediate(stringLiteralSuffix()),

      _suffixed_string: ($) =>
        seq(choice($.string_literal, $.raw_string_literal), alias($._string_suffix, $.literal_suffix)),

      user_defined_literal: ($) => seq(choice($.number_literal, $.char_literal), $.literal_suffix),

      _type_identifier: ($, original = missingOriginalRule()) =>
        choice(original, alias(choice(...CONTEXTUAL_IDENTIFIER_NAMES), sym('type_identifier'))),

      _contextual_identifier: ($) => contextualIdentifier($),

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
          seq(field('function', name), field('arguments', alias($._macro_argument_list, $.argument_list)))
        ),

      _sized_type_descriptor: ($) => field('type', $.sized_type_specifier),
    },
  })
);

// Each rule on the left repeated almost every parser state of the rule on the right, which accepts all that it accepts.
// oxlint-disable-next-line unicorn/prefer-module -- This package is CommonJS, so tree-sitter loads grammar.js as CommonJS.
mergeRules(module.exports.grammar, {
  _sized_type_name: 'sized_type_specifier',
  _type_name_specifier: 'type_specifier',
});

/** @param {NoInfer<GrammarSymbols<'parenthesized_operands' | 'bracketed_operands'>>} $ @param {Rule} operand */
function postfixOperand($, operand) {
  return prec.left(PREC.CALL, seq(field('operand', operand), choice($.parenthesized_operands, $.bracketed_operands)));
}

/** @param {NoInfer<GrammarSymbols<'_declaration_or_expression_operand' | 'parameter_or_argument'>>} $ @param {Rule} required */
function parameterOrArgumentList($, required) {
  return seq(
    '(',
    repeat(seq($._declaration_or_expression_operand, ',')),
    required,
    repeat(seq(',', choice($.parameter_or_argument, $._declaration_or_expression_operand))),
    optional('...'),
    ')'
  );
}

/** @param {NoInfer<GrammarSymbols<'_type_identifier' | '_template_argument_template_type' | 'template_type' | '_template_argument_qualified_type_identifier' | 'qualified_identifier'>>} $ */
function templateArgumentName($) {
  return choice(
    $._type_identifier,
    alias($._template_argument_template_type, $.template_type),
    alias($._template_argument_qualified_type_identifier, $.qualified_identifier)
  );
}

/** @param {NoInfer<GrammarSymbols<'identifier'>>} $ */
function contextualIdentifier($) {
  return choice($.identifier, alias(choice(...VA_ARG_CONTEXTUAL_IDENTIFIER_NAMES), $.identifier));
}

/** @param {NoInfer<GrammarSymbols<'_non_pack_builtin_type'>>} $ */
function reservedBuiltinTypes($) {
  return [$._non_pack_builtin_type, 'unsigned', 'signed', 'long', 'short', 'auto'];
}

/** @param {NoInfer<GrammarSymbols<'true' | 'false'>>} $ */
function expressionOnlyKeywords($) {
  return [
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
    'co_yield',
    'throw',
    'requires',
    'static_cast',
    'dynamic_cast',
    'const_cast',
    'reinterpret_cast',
    'typeid',
    'noexcept',
    'not',
    'compl',
    'operator',
  ];
}

/** @param {GrammarSymbols<'string_literal' | 'raw_string_literal' | '_suffixed_string' | 'user_defined_literal'>} $ */
function stringComponent($) {
  return choice($.string_literal, $.raw_string_literal, alias($._suffixed_string, $.user_defined_literal));
}

function stringLiteralSuffix() {
  const splices = repeat(/\\[ \t\v\f]*(?:\r\n?|\n)/);
  const hex = seq(splices, /[0-9A-Fa-f]/);
  const fourHex = seq(hex, hex, hex, hex);
  const universalCharacter = seq(
    '\\',
    splices,
    choice(
      seq('u', fourHex),
      seq('U', fourHex, fourHex),
      seq('u', splices, '{', repeat1(hex), splices, '}'),
      seq('N', splices, '{', repeat1(seq(splices, /[A-Za-z0-9 -]/)), splices, '}')
    )
  );
  const first = choice(/[\p{XID_Start}_$]/u, universalCharacter);
  const rest = choice(/[\p{XID_Continue}$]/u, universalCharacter);
  return seq(splices, first, repeat(seq(splices, rest)));
}

/**
 * A leading marker with arguments in a parameter's pointer declarator.
 * @param {NoInfer<GrammarSymbols<'_macro_argument_list' | 'argument_list'>>} $
 * @param {number} precedence
 * @param {Rule} name
 */
function leadingMacroCallRule($, precedence, name) {
  return prec.dynamic(
    precedence,
    seq(field('function', name), field('arguments', alias($._macro_argument_list, $.argument_list)))
  );
}

/**
 * The arguments of a call, where `extra` replaces the type, declaration and lone-keyword arguments.
 * @param {NoInfer<GrammarSymbols<'expression' | 'initializer_list' | '_macro_line_list' | '_conditional_initializer' | 'parameter_pack_expansion' | '_macro_prefixed_string' | 'concatenated_string' | 'compound_statement' | 'operator_argument' | '_declarator_operator_argument' | 'identifier' | 'primitive_type'>>} $
 * @param {Rule} [extra]
 */
function callArguments($, extra) {
  const argument = choice(
    $.expression,
    $.initializer_list,
    alias($._macro_line_list, $.initializer_list),
    $.parameter_pack_expansion,
    alias($._macro_prefixed_string, $.concatenated_string),
    $.compound_statement,
    $.operator_argument,
    prec.dynamic(PREC.MACRO_TYPE_ARGUMENT, $.primitive_type),
    ...(extra
      ? [extra]
      : [
          prec.dynamic(
            PREC.MACRO_TYPE_ARGUMENT,
            choice(
              alias(sym('_type_argument'), sym('type_descriptor')),
              alias(sym('_declared_argument'), sym('parameter_declaration')),
              alias(sym('_initialized_argument'), sym('optional_parameter_declaration')),
              sym('parameter_list')
            )
          ),
          alias(choice('class', 'struct', 'union', 'enum', 'const', 'volatile', 'auto'), $.identifier),
          // Macros emulate concepts with `REQUIRES_EXPR((T))(requires(a<T>))`.
          sym('requires_clause'),
        ])
  );
  const anyArgument = choice(argument, alias($._declarator_operator_argument, $.operator_argument));
  return choice(argument, seq(anyArgument, repeat1(seq(',', choice(anyArgument, $._conditional_initializer)))));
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
 * @param {NoInfer<GrammarSymbols<'template_declaration' | 'inline_method_definition' | 'function_definition' | '_constructor_or_destructor_definition' | 'constructor_or_destructor_declaration' | 'declaration' | 'operator_cast_definition' | 'operator_cast_declaration' | 'friend_declaration' | 'access_specifier' | 'class_member_label' | 'alias_declaration' | 'using_declaration' | 'type_definition' | 'static_assert_declaration' | 'consteval_block_declaration'>>} $
 * @returns {RuleOrLiteral[]}
 */
function cppClassMembers($) {
  return [
    $.template_declaration,
    alias($.inline_method_definition, $.function_definition),
    alias(sym('_split_method'), $.function_definition),
    alias(sym('_split_constructor'), $.function_definition),
    sym('conditional_constructor_group'),
    alias($._constructor_or_destructor_definition, $.function_definition),
    alias($.constructor_or_destructor_declaration, $.declaration),
    alias($.operator_cast_definition, $.function_definition),
    alias($.operator_cast_declaration, $.declaration),
    $.friend_declaration,
    // A label in a function body competes with the access specifier of a macro-annotated class.
    // Outweigh the accumulated precedence of declarations in long member lists without disabling label recovery.
    prec.dynamic(1000, seq($.access_specifier, ':')),
    $.class_member_label,
    $.alias_declaration,
    $.using_declaration,
    $.type_definition,
    $.static_assert_declaration,
    $.consteval_block_declaration,
    ';',
  ];
}

/**
 * @param {NoInfer<GrammarSymbols<'identifier' | 'co_await_expression' | 'requires_expression' | 'template_function' | 'qualified_identifier' | 'operator_name' | '_operator_template_function' | 'new_expression' | 'delete_expression' | 'lambda_expression' | 'this' | 'user_defined_literal' | 'fold_expression' | 'pack_index_expression' | 'reflect_expression'>>} $
 * @param {Rule} original
 * @returns {Rule[]}
 */
function nonBinaryExpressions($, original) {
  return [
    ...ruleMembers(original, 'CHOICE').filter((rule) => rule.type !== 'SYMBOL' || rule.name !== 'countof_expression'),
    alias(choice(...CONTEXTUAL_IDENTIFIER_NAMES), $.identifier),
    $.co_await_expression,
    $.requires_expression,
    $.template_function,
    $.qualified_identifier,
    $.operator_name,
    alias($._operator_template_function, $.template_function),
    $.new_expression,
    $.delete_expression,
    $.lambda_expression,
    $.this,
    $.user_defined_literal,
    $.fold_expression,
    $.pack_index_expression,
    $.reflect_expression,
  ];
}

/**
 * @param {NoInfer<GrammarSymbols<'_field_identifier' | '_member_operator_cast' | '_pack_index_destructor_name' | '_template_destructor_name' | 'dependent_field_identifier' | 'destructor_name' | 'operator_cast' | 'operator_name' | 'qualified_field_identifier' | 'qualified_identifier' | 'template_method'>>} $
 * @returns {Rule}
 */
function fieldExpressionMember($) {
  return choice(
    prec.dynamic(1, $._field_identifier),
    alias($.qualified_field_identifier, $.qualified_identifier),
    $.destructor_name,
    alias($._template_destructor_name, $.destructor_name),
    alias($._pack_index_destructor_name, $.destructor_name),
    $.template_method,
    alias($.dependent_field_identifier, sym('dependent_name')),
    $.operator_name,
    alias($._member_operator_cast, $.operator_cast)
  );
}

/**
 * @param {NoInfer<GrammarSymbols<'ms_call_modifier' | '_declarator' | 'compound_statement' | 'try_statement' | 'default_method_clause' | 'delete_method_clause'>>} $
 */
function functionDefinition($) {
  const head = [optional($.ms_call_modifier), ...declarationHead(), optional($.ms_call_modifier)];
  return choice(
    seq(...head, field('declarator', $._declarator), field('body', choice($.compound_statement, $.try_statement))),
    seq(
      ...head,
      field('declarator', sym('_function_body_declarator')),
      choice($.default_method_clause, $.delete_method_clause)
    )
  );
}

/** @param {NoInfer<GrammarSymbols<'call_expression' | 'attribute_specifier'>>} $ */
function leadingCallAnnotation($) {
  return seq(alias($.call_expression, $.attribute_specifier), sym('_annotation_close'));
}

/**
 * @param {string} context
 * @param {() => Rule} item
 * @param {() => Rule} [laterItem] the content of an `#elif`, `#elifdef`, or `#else` branch
 * @returns {Record<string, () => Rule>}
 */
function singleItemConditionals(context, item, laterItem = item, emptyFirstArm = false) {
  const suffix = '_in_' + context;
  /** @param {string} infix */
  const alternative = (infix = '') =>
    field(
      'alternative',
      choice(
        ...['preproc_else', 'preproc_elif', 'preproc_elifdef'].map((name) =>
          alias(sym(name + infix + suffix), sym(name))
        )
      )
    );
  /** @param {() => Rule} armItem */
  const arm = (armItem) => seq(armItem(), optional(alternative()));
  // Only the item of the first branch tells the conditional from its surroundings, so the branch after an empty first
  // one has to hold it.
  const firstArm = () => (emptyFirstArm ? choice(arm(item), alternative('_after_empty')) : arm(item));
  return {
    ['preproc_if' + suffix]: () =>
      seq(preprocessor('if'), ...preprocessorConditionFields(), firstArm(), preprocessor('endif')),
    ['preproc_ifdef' + suffix]: () =>
      seq(
        choice(preprocessor('ifdef'), preprocessor('ifndef')),
        field('name', sym('_preproc_ifdef_name')),
        firstArm(),
        preprocessor('endif')
      ),
    ['preproc_else' + suffix]: () => seq(preprocessor('else'), laterItem()),
    ['preproc_elif' + suffix]: () => seq(preprocessor('elif'), ...preprocessorConditionFields(), arm(laterItem)),
    ['preproc_elifdef' + suffix]: () =>
      seq(
        choice(preprocessor('elifdef'), preprocessor('elifndef')),
        field('name', sym('_preproc_ifdef_name')),
        arm(laterItem)
      ),
    ...(emptyFirstArm && {
      ['preproc_else_after_empty' + suffix]: () => seq(preprocessor('else'), item()),
      ['preproc_elif_after_empty' + suffix]: () =>
        seq(preprocessor('elif'), ...preprocessorConditionFields(), firstArm()),
      ['preproc_elifdef_after_empty' + suffix]: () =>
        seq(
          choice(preprocessor('elifdef'), preprocessor('elifndef')),
          field('name', sym('_preproc_ifdef_name')),
          firstArm()
        ),
    }),
  };
}

/** @param {boolean} inIf */
function sharedBlockBody(inIf) {
  return choice(
    alias(sym('_shared_block_tail'), sym('compound_statement')),
    seq(optional(alias(sym('_shared_block_items'), sym('compound_statement'))), conditionalBlockEnd(inIf))
  );
}

/** @param {boolean} inIf */
function conditionalBlockEnd(inIf) {
  /** @param {string} context */
  const group = (context) => {
    const conditional = choice(...conditionalForms(context));
    return inIf ? field('alternative', conditional) : conditional;
  };
  return choice(group('block_end'), seq(group('else_header'), sym(inIf ? '_shared_else_body' : '_shared_block_body')));
}

function openElseHeader() {
  return seq('}', alias(sym('_open_else_clause'), sym('else_clause')));
}

function ifBranchAlternative() {
  // `else` never begins a branch of block items, so the branch outweighs readings of `else` as a type name, such as the
  // `ambiguous_declarator` of `else g(h(t));`.
  return prec.dynamic(
    10,
    choice(sym('else_clause'), seq(choice(...conditionalForms('if_alternative')), optional(sym('else_clause'))))
  );
}

function preprocessorConditionFields() {
  return [field('condition', sym('_preproc_expression')), alias(token(/\r\n?|\n\r?/), '\n')];
}

/**
 * @param {NoInfer<GrammarSymbols<'init_declarator' | '_declarator' | 'gnu_asm_expression' | 'ms_call_modifier' | 'ambiguous_declarator'>>} $
 * @param {Rule[]} [head]
 */
function cppDeclaration($, head = declarationHead()) {
  return seq(...head, commaSep1(choice(field('declarator', declarationItem($)), sym('_gnu_attributed_object'))), ';');
}

function declarationHead() {
  return [sym('_declaration_specifiers'), optional(sym('_conditional_declarator_attributes'))];
}

/** @param {NoInfer<GrammarSymbols<'type_qualifier' | 'ref_qualifier' | 'gnu_asm_expression' | 'attribute_specifier' | 'attribute_declaration'>>} $ */
function functionSuffix($) {
  return choice(
    $.type_qualifier,
    $.ref_qualifier,
    ...exceptionSpecifiers(),
    $.gnu_asm_expression,
    $.attribute_specifier,
    $.attribute_declaration
  );
}

/** @param {NoInfer<GrammarSymbols<'lambda_specifier'>> & Parameters<typeof functionSuffix>[0]} $ */
function lambdaSuffix($) {
  return choice($.lambda_specifier, withoutAlternativesNeeding(functionSuffix($), ['type_qualifier']));
}

/**
 * `head` alone or followed by specifiers and macros. The specifiers always belong to the function; whether a macro does
 * or stands for its body depends on what follows the macro.
 * @param {NoInfer<GrammarSymbols<'_function_suffixes' | '_function_annotations'>>} $
 * @param {Rule} head
 */
function withFunctionSuffixes($, head) {
  // Only the head gets the precedence: after the specifiers, it would decide silently whether the next macro is a suffix.
  const suffixed = (/** @type {Rule[]} */ ...rest) => prec(1, seq(head, prec(0, seq($._function_suffixes, ...rest))));
  return [head, suffixed(), seq(head, $._function_annotations), suffixed($._function_annotations)];
}

function exceptionSpecifiers() {
  return [sym('noexcept'), sym('throw_specifier')];
}

/** @param {NoInfer<GrammarSymbols<'expression' | 'comma_expression' | 'condition_declaration' | 'declaration'>>} $ */
function conditionValue($) {
  return choice($.expression, $.comma_expression, alias($.condition_declaration, $.declaration));
}

/** @param {NoInfer<GrammarSymbols<'condition_clause' | 'identifier' | 'macro_specifier'>>} $ */
function ifConditionHead($) {
  return seq(
    optional(choice('constexpr', alias($.identifier, $.macro_specifier))),
    field('condition', $.condition_clause)
  );
}

function constevalHead() {
  return seq(optional(choice('!', 'not')), 'consteval');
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

function initializerArms() {
  return seq(
    optional(sym('_initializer_value')),
    repeat(
      field(
        'alternative',
        choice(
          alias(sym('preproc_elif_in_initializer'), sym('preproc_elif')),
          alias(sym('preproc_elifdef_in_initializer'), sym('preproc_elifdef'))
        )
      )
    ),
    optional(field('alternative', alias(sym('preproc_else_in_initializer'), sym('preproc_else'))))
  );
}

/** @param {string} context */
function conditionalForms(context) {
  return ['preproc_if', 'preproc_ifdef'].map((form) => alias(sym(form + '_in_' + context), sym(form)));
}

/** @param {NoInfer<GrammarSymbols<'identifier' | 'template_type' | 'qualified_type_identifier' | 'qualified_identifier'>>} $ */
function classHeadName($) {
  return field(
    'name',
    choice(
      alias($.identifier, sym('type_identifier')),
      $.template_type,
      alias($.qualified_type_identifier, $.qualified_identifier)
    )
  );
}

/**
 * C's declaration uses _declaration_declarator, whose function declarators take macro attributes; that causes a world of
 * pain for C++, so C++ uses the plain _declarator.
 * @param {NoInfer<GrammarSymbols<'_declarator' | 'gnu_asm_expression' | 'init_declarator' | 'ms_call_modifier' | 'ambiguous_declarator'>>} $
 * @returns {Rule}
 */
function declarationItem($) {
  return choice(
    seq(optional($.ms_call_modifier), $._declarator, optional($.gnu_asm_expression)),
    $.init_declarator,
    $.ambiguous_declarator
  );
}

/**
 * @param {NoInfer<GrammarSymbols<'_pointer_to_member_head' | 'qualified_identifier'>>} $
 * @param {RuleOrLiteral} self
 * @param {RuleOrLiteral} pointer
 */
function pointerToMember($, self, pointer) {
  return seq($._pointer_to_member_head, field('name', choice(alias(self, $.qualified_identifier), pointer)));
}

/**
 * @param {NoInfer<GrammarSymbols<'_pointer_head' | '_pointer_macros'>>} $
 * @param {Rule} declarator
 * @param {number} [weight]
 */
function pointerDeclarator($, declarator, weight = 1) {
  return prec.dynamic(
    weight,
    prec.right(seq($._pointer_head, optional($._pointer_macros), field('declarator', declarator)))
  );
}

/**
 * @param {NoInfer<GrammarSymbols<'_reference_head' | 'ms_call_modifier'>>} $
 * @param {Rule} declarator
 * @param {Rule | string} [operator]
 */
function withReferenceDeclarator($, declarator, operator) {
  return seq(operator ? seq(operator, optional($.ms_call_modifier)) : $._reference_head, declarator);
}

/** @param {GrammarSymbols<'expression' | 'initializer_list'>} $ */
function objectInitializer($) {
  return choice(field('value', $.initializer_list), seq('=', field('value', choice($.expression, $.initializer_list))));
}

/**
 * @typedef {GrammarSymbols<'_contextual_identifier' | 'qualified_identifier' | 'template_function' | 'operator_name' | 'destructor_name' | '_field_identifier' | 'template_method' | '_pointer_head' | '_pointer_macros' | '_pointer_to_member_head' | '_reference_head' | 'ms_call_modifier' | 'parenthesized_declarator' | 'function_declarator' | 'pointer_declarator' | 'reference_declarator' | '_function_declarator_seq' | 'structured_binding_declarator' | 'array_declarator' | 'attributed_declarator' | 'attribute_declaration' | '_declaration_specifiers' | '_object_annotation_call' | 'expression' | 'call_expression' | 'initializer_list'>} BodyDeclaratorSymbols
 */

/**
 * @param {'function' | 'method'} kind
 * @param {($: BodyDeclaratorSymbols) => Rule} name
 * @returns {Record<string, ($: BodyDeclaratorSymbols) => Rule>}
 */
function bodyDeclarators(kind, name) {
  const prefix = `_${kind}_body_`;
  const rule = (/** @type {string} */ part) => sym(prefix + part);
  return {
    [prefix + 'split']: ($) =>
      choice(
        ...conditionalForms(kind + '_declarator_head'),
        field('declarator', alias(rule('split_pointer'), $.pointer_declarator)),
        field('declarator', alias(rule('split_reference'), $.reference_declarator))
      ),
    [prefix + 'split_pointer']: () => seq('*', rule('split')),
    [prefix + 'split_reference']: () => seq(choice(...REFERENCE_OPERATORS), rule('split')),
    ...singleItemConditionals(kind + '_declarator_head', () => rule('branch')),
    [prefix + 'branch']: () =>
      seq(
        repeat(sym('_standalone_preproc_directive')),
        field('declarator', rule('declarator')),
        repeat(sym('_standalone_preproc_directive'))
      ),
    [`_${kind}_ambiguous_object_declaration`]: ($) =>
      prec.dynamic(
        0,
        seq(
          $._declaration_specifiers,
          field('declarator', sym(`_${kind}_object_declarator`)),
          repeat1(alias($._object_annotation_call, $.call_expression)),
          optional(prec.dynamic(18, objectInitializer($))),
          repeat(
            seq(
              ',',
              field('declarator', sym(kind === 'function' ? '_declarator' : '_field_declarator')),
              optional(objectInitializer($))
            )
          ),
          ';'
        )
      ),
    [`_${kind}_object_declarator`]: ($) =>
      choice(rule('unattributed_object'), alias(rule('object_attributed'), $.attributed_declarator)),
    [prefix + 'unattributed_object']: ($) =>
      choice(rule('name'), rule('object_binding'), ...(kind === 'function' ? [$.structured_binding_declarator] : [])),
    [prefix + 'object_binding']: ($) =>
      choice(
        alias(rule('object_pointer'), $.pointer_declarator),
        alias(rule('object_reference'), $.reference_declarator),
        alias(rule('object_array'), $.array_declarator),
        alias(rule('object_group'), $.parenthesized_declarator),
        alias(rule('object_callback'), $.function_declarator),
        alias(rule('object_member_pointer'), $.qualified_identifier)
      ),
    [prefix + 'object_pointer']: ($) => pointerDeclarator($, sym(`_${kind}_object_declarator`)),
    [prefix + 'object_reference']: ($) => prec.right(withReferenceDeclarator($, sym(`_${kind}_object_declarator`))),
    [prefix + 'object_array']: () =>
      withDeclarator(C.grammar.rules.array_declarator, sym(`_${kind}_object_declarator`)),
    [prefix + 'object_group']: ($) => parenthesizedDeclarator($, rule('object_binding')),
    [prefix + 'object_callback']: ($) =>
      seq(field('declarator', alias(rule('object_group'), $.parenthesized_declarator)), $._function_declarator_seq),
    [prefix + 'object_member_pointer']: ($) =>
      pointerToMember($, rule('object_member_pointer'), alias(rule('object_pointer'), $.pointer_declarator)),
    [prefix + 'object_attributed']: ($) => seq(rule('unattributed_object'), repeat1($.attribute_declaration)),
    [prefix + 'name']: ($) => choice(name($), alias(rule('parenthesized_name'), $.parenthesized_declarator)),
    [prefix + 'parenthesized_name']: ($) => parenthesizedDeclarator($, rule('name')),
    [prefix + 'declarator']: ($) =>
      choice(
        alias(rule('function'), $.function_declarator),
        alias(rule('pointer'), $.pointer_declarator),
        alias(rule('reference'), $.reference_declarator),
        alias(rule('array'), $.array_declarator),
        alias(rule('group'), $.parenthesized_declarator)
      ),
    [prefix + 'function']: ($) =>
      prec.dynamic(
        1,
        seq(
          field(
            'declarator',
            choice(
              rule('name'),
              alias(rule('attributed_name'), $.attributed_declarator),
              alias(rule('group'), $.parenthesized_declarator)
            )
          ),
          $._function_declarator_seq
        )
      ),
    [prefix + 'attributed_name']: ($) => seq(rule('name'), repeat1($.attribute_declaration)),
    [prefix + 'array']: ($) =>
      withDeclarator(C.grammar.rules.array_declarator, alias(rule('group'), $.parenthesized_declarator)),
    [prefix + 'pointer']: ($) => pointerDeclarator($, rule('declarator')),
    [prefix + 'reference']: ($) => prec.dynamic(1, prec.right(withReferenceDeclarator($, rule('declarator')))),
    [prefix + 'group']: ($) => parenthesizedDeclarator($, rule('declarator')),
  };
}

/**
 * @param {Rule} rule
 * @param {Rule} declarator
 * @returns {Rule}
 */
function withDeclarator(rule, declarator) {
  const result = replaceRuleField(rule, 'declarator', declarator);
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
 * @param {Rule} replacement
 * @returns {Rule}
 */
function replaceRuleField(rule, name, replacement) {
  switch (rule.type) {
    case 'FIELD': {
      return rule.name === name ? field(name, replacement) : rule;
    }
    case 'SEQ': {
      const members = rule.members.map((member) => replaceRuleField(member, name, replacement));
      return { ...rule, members };
    }
    case 'CHOICE': {
      return {
        ...rule,
        members: rule.members.map((member) => replaceRuleField(member, name, replacement)),
      };
    }
    case 'PREC':
    case 'PREC_DYNAMIC':
    case 'PREC_LEFT':
    case 'PREC_RIGHT': {
      return { ...rule, content: replaceRuleField(rule.content, name, replacement) };
    }
    default: {
      return rule;
    }
  }
}

/**
 * @param {{ rules: Record<string, Rule>, conflicts: string[][], supertypes: string[] }} grammar
 * @param {Record<string, string>} replacements The name of the rule to use instead of each key
 */
function mergeRules(grammar, replacements) {
  for (const name of Object.keys(replacements)) delete grammar.rules[name];
  for (const [name, rule] of Object.entries(grammar.rules)) grammar.rules[name] = replaceSymbols(rule, replacements);
  const conflicts = grammar.conflicts.map((names) =>
    [...new Set(names.map((name) => replacements[name] ?? name))].toSorted()
  );
  grammar.conflicts = uniqueByContent(conflicts);
  grammar.supertypes = grammar.supertypes.filter((name) => !(name in replacements));
}

/** @param {Rule} rule */
function withStandaloneDirectives(rule) {
  return replaceSymbols(rule, { preproc_call: '_standalone_preproc_directive' });
}

/**
 * @param {Rule} rule
 * @param {Record<string, string>} replacements
 * @returns {Rule}
 */
function replaceSymbols(rule, replacements) {
  if (rule.type === 'SYMBOL') return sym(replacements[rule.name] ?? rule.name);
  if ('members' in rule) {
    const members = rule.members.map((member) => replaceSymbols(member, replacements));
    return { ...rule, members: rule.type === 'CHOICE' ? uniqueByContent(members) : members };
  }
  if (!('content' in rule)) return rule;
  const content = replaceSymbols(rule.content, replacements);
  const isOwnName = rule.type === 'ALIAS' && content.type === 'SYMBOL' && content.name === rule.value;
  return isOwnName ? content : /** @type {Rule} */ ({ ...rule, content });
}

/**
 * @template T
 * @param {T[]} values
 */
function uniqueByContent(values) {
  return [...new Map(values.map((value) => [JSON.stringify(value), value])).values()];
}

/** @param {NoInfer<GrammarSymbols<'attribute_declaration' | 'ms_pointer_modifier' | 'type_qualifier' | 'attribute_specifier' | 'ms_call_modifier'>>} $ */
function pointerQualifier($) {
  return choice(
    $.attribute_declaration,
    $.ms_pointer_modifier,
    $.type_qualifier,
    $.attribute_specifier,
    prec(-1, $.ms_call_modifier)
  );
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
 * A macro call alone on its line, whose name the scanner tokenizes as `name`.
 * @param {NoInfer<GrammarSymbols<'identifier' | 'argument_list' | '_macro_argument_list'>>} $
 * @param {string} name
 */
function macroLine($, name) {
  return seq(
    field('function', alias(sym(name), $.identifier)),
    field('arguments', alias($._macro_argument_list, $.argument_list))
  );
}

/**
 * @param {NoInfer<GrammarSymbols<'co_return_statement' | 'for_range_loop' | 'expansion_statement' | 'try_statement' | 'throw_statement'>>} $
 * @param {Rule} original
 */
function withCppStatements($, original) {
  return choice(
    // C2y's `_Defer` is a reserved identifier in C++, where implementations may define it as a macro.
    withoutAlternativesNeeding(original, ['defer_statement']),
    $.co_return_statement,
    $.for_range_loop,
    $.expansion_statement,
    $.try_statement,
    $.throw_statement
  );
}

/**
 * @param {GrammarSymbols<'conditional_expression' | 'assignment_expression' | 'co_yield_expression' | '_throw_expression'>} $
 * @param {Rule} logicalOr
 */
function cppExpression($, logicalOr) {
  return choice(
    logicalOr,
    $.conditional_expression,
    $.assignment_expression,
    $.co_yield_expression,
    alias($._throw_expression, sym('throw_expression'))
  );
}

/** @param {Rule} pattern */
function packExpansion(pattern) {
  return prec(-1, seq(field('pattern', pattern), '...'));
}

/** @param {GrammarSymbols<'_new_array_dimension' | 'new_declarator'>} $ @param {Rule} length */
function newArrayDimension($, length) {
  return prec.right(seq('[', field('length', length), ']', optional(alias($._new_array_dimension, $.new_declarator))));
}

/** @param {Rule} rule */
function cppCaseValues(rule) {
  return replaceRuleField(
    replaceRuleField(rule, 'value', sym('_constant_expression')),
    'end_value',
    sym('_constant_expression')
  );
}

/**
 * @param {unknown} _
 * @param {Rule} [original]
 */
function unbracedMacroAttribute(_, original = missingOriginalRule()) {
  return withoutAlternativesNeeding(original, ['_braced_function_attribute_start']);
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
 * @param {SymbolRule<string>[][]} conflicts
 */
function inheritedCppConflicts(conflicts) {
  /** @type {Record<string, string>} */
  const replacements = {
    expression: '_logical_or_expression',
    type_definition: '_type_definition_head',
    _statement_type_definition: '_statement_type_definition_head',
  };
  return conflicts.map((rules) => rules.map((rule) => sym(replacements[rule.name] ?? rule.name)));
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

/** @param {NoInfer<GrammarSymbols<'_standalone_preproc_directive' | 'catch_clause' | '_catch_conditional'>>} $ */
function catchBranchItem($) {
  return choice($._standalone_preproc_directive, $.catch_clause, $._catch_conditional);
}

// A guard can select a handler in one arm and a class member or other sibling in the next.
// Prefer keeping a group of only handlers with its try statement.
/**
 * @param {string} suffix
 * @param {Rule} item
 */
function conditionalScopeItems(suffix, item) {
  const guards = ['preproc_if', 'preproc_ifdef'].map((name) =>
    suffix ? alias(sym(name + suffix), sym(name)) : sym(name)
  );
  const catchClause = sym('catch_clause');
  const handlers = seq(repeat(choice(...guards, sym('_standalone_preproc_directive'), catchClause)), catchClause);
  return choice(repeat1(item), prec.dynamic(-2, seq(handlers, repeat(item))));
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

/** @param {Rule} rule @returns {Rule} */
function withCppLineSplices(rule) {
  if (rule.type === 'PATTERN' && rule.value === LINE_SPLICE.source) {
    return { ...rule, value: /\\[ \t\v\f]*(?:\r\n?|\n\r?)/.source };
  }
  if ('members' in rule) return { ...rule, members: rule.members.map(withCppLineSplices) };
  if ('content' in rule) return { ...rule, content: withCppLineSplices(rule.content) };
  return rule;
}

function identifierCharacters() {
  return seq(
    /\p{XID_Start}|\$|_|\\u[0-9A-Fa-f]{4}|\\U[0-9A-Fa-f]{8}/u,
    repeat(seq(repeat(LINE_SPLICE), /\p{XID_Continue}|\$|\\u[0-9A-Fa-f]{4}|\\U[0-9A-Fa-f]{8}/u))
  );
}

/** @param {string} word */
function splicedWord(word) {
  return new RegExp(word.split('').join(`(?:${LINE_SPLICE.source})*`));
}
