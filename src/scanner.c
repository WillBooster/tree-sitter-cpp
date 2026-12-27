// code-gauge-allow-file fileNcss -- The C scanner's extras and directive dispatch index this grammar's external-token enum, so they live beside the C++ tokens.
#include "tree_sitter/alloc.h"
#include "tree_sitter/parser.h"
#include "asciiWord.h"
#include "conditionalMacro.h"
#include "emptyDirectives.h"
#include "cppTrivia.h"
#include "macroLine.h"

#include <stdint.h>
#include <string.h>

enum TokenType {
    RAW_STRING_DELIMITER,
    RAW_STRING_CONTENT,
    TEMPLATE_CLOSE,
    SPLIT_TEMPLATE_CLOSE,
    PRAGMA_OPERATOR,
    PREPROC_ARG,
    PREPROC_NEWLINE,
    PREPROC_LPAREN,
    PREPROC_DIRECTIVE_ARG,
    PREPROC_FUNCTION_NAME,
    FUNCTION_ATTRIBUTE_START,
    POST_TYPE_FUNCTION_ATTRIBUTE_START,
    POST_TYPE_FUNCTION_ATTRIBUTE_SUFFIX,
    TRAILING_MACRO_ATTRIBUTE_NAME,
    TRAILING_OBJECT_DECLARATION_START,
    CONDITIONAL_MARKER_IFDEF,
    CONDITIONAL_MARKER_IFNDEF,
    LEADING_CONDITIONAL_MARKER_IFDEF,
    LEADING_CONDITIONAL_MARKER_IFNDEF,
    GNU_RAW_STRING_BODY,
    RAW_MACRO_TYPE_TAIL,
    BRACED_FUNCTION_ATTRIBUTE_START,
    BRACED_MACRO_TYPE_START,
    DIRECTIVE_CONTEXT,
    PREPROC_EMPTY,
    PREPROC_INCLUDE,
    PREPROC_DEFINE,
    PREPROC_IF,
    PREPROC_IFDEF,
    PREPROC_IFNDEF,
    PREPROC_ELSE,
    PREPROC_ELIF,
    PREPROC_ELIFDEF,
    PREPROC_ELIFNDEF,
    PREPROC_ENDIF,
    PREPROC_PRAGMA,
    PREPROC_DIRECTIVE,
    MACRO_CALL_END,
    MACRO_IDENTIFIER_END,
    DECLARATOR_MACRO_NAME,
    ANNOTATION_CLOSE,
    DECLARATOR_MACRO_CALL_NAME,
    CONSTRUCTOR_MACRO_CALL_NAME,
    STANDALONE_MACRO_CALL_NAME,
    DECLARATION_MARKER_NAME,
    MACRO_DECLARATION_BOUNDARY,
    ANNOTATION_CALL_NAME,
    MEMBER_MACRO_TYPE_NAME,
    BLOCK_MACRO_CALL_NAME,
    GUARDED_ARM_END,
    BLOCK_MACRO_NAME,
    EXECUTION_SPACE_NAME,
    PREFIXED_MACRO_CALL_NAME,
    TOKEN_COUNT
};

static const PreprocDirectiveSymbols directive_symbols = {
    .include = PREPROC_INCLUDE,
    .define = PREPROC_DEFINE,
    .preproc_if = PREPROC_IF,
    .ifdef = PREPROC_IFDEF,
    .ifndef = PREPROC_IFNDEF,
    .preproc_else = PREPROC_ELSE,
    .elif = PREPROC_ELIF,
    .elifdef = PREPROC_ELIFDEF,
    .elifndef = PREPROC_ELIFNDEF,
    .endif = PREPROC_ENDIF,
    .pragma = PREPROC_PRAGMA,
    .directive = PREPROC_DIRECTIVE,
};

/// C++ [lex.string] limits raw-string d-char-sequences to 16 characters.
#define MAX_DELIMITER_LENGTH 16

/// A trivia run from which no macro line ends, for the macro-line tokens that `valid` marks (bit 0 for the call end, bit 1
/// for the identifier end), or after which no conditional branch ends (bit 2); every scan starting inside it reaches the same token with no more newlines, so it fails too.
/// It depends only on the source text, so it is kept across scanner states.
typedef struct {
    uint32_t start, end;
    uint8_t valid;
} MacroLineMiss;

typedef struct {
    EmptyDirectives directives;
    bool pending_template_close;
    uint32_t pending_macro_identifiers;
    /// The byte after the last null directive scanned, which ends a line like a newline; zero when none.
    uint32_t null_directive_end;
    MacroLineMiss macro_line_miss;
    /// The end byte of a comment that a line break separates from the token before it; zero when none. Like
    /// `macro_line_miss`, it depends only on the source text.
    uint32_t later_line_comment_end;
    /// The byte of the first token after trivia that contains a line break, as found by a macro-line scan; zero when
    /// none. The parser lexes each comment in the trivia on its own and scans again after it, where the break is no
    /// longer visible. Like `macro_line_miss`, it depends only on the source text.
    uint32_t line_break_trivia_end;
    uint8_t delimiter_length;
    int32_t delimiter[MAX_DELIMITER_LENGTH];
} Scanner;

typedef struct {
    Scanner *scanner;
    TSLexer *lexer;
    const bool *valid_symbols;
    const TSLexerCheckpoint *end;
    bool error_recovery;
} CppHashContext;

/// Words that cannot continue a declaration that a conditional marker starts.
static const char *const reserved_words[] = {"namespace", "using", "export", "module", "import"};
#define MACRO_CALL_NESTING_LIMIT 64
#define RESERVED_WORD_COUNT (sizeof(reserved_words) / sizeof(reserved_words[0]))

#if defined(__GNUC__) || defined(__clang__)
#define SCANNER_NOINLINE __attribute__((noinline))
#else
#define SCANNER_NOINLINE
#endif

static inline bool has_unspaced_cpp_tokens(const bool *valid_symbols);
static inline bool can_start_spaced_cpp_token(uint32_t c, const Scanner *scanner, const bool *valid_symbols);
static SCANNER_NOINLINE bool scan_token_spaced_fast(Scanner *scanner, TSLexer *lexer, const bool *valid_symbols);
static SCANNER_NOINLINE bool scan_token_slow(Scanner *scanner, TSLexer *lexer, const bool *valid_symbols);
static bool scan_token(Scanner *scanner, TSLexer *lexer, const bool *valid_symbols);
static inline bool any_preproc_body_valid(const bool *valid_symbols);
static inline bool any_attribute_valid(const bool *valid_symbols);
static bool in_error_recovery(const bool *valid_symbols);
static bool scan_error_recovery_directive(Scanner *scanner, TSLexer *lexer, const bool *valid_symbols);
static bool scan_raw_string_token(Scanner *scanner, TSLexer *lexer, const bool *valid_symbols);
static bool scan_raw_string_delimiter(Scanner *scanner, TSLexer *lexer);
static bool scan_raw_string_content(Scanner *scanner, TSLexer *lexer);
static bool scan_annotation_close(Scanner *scanner, TSLexer *lexer, const bool *valid_symbols);
static bool scan_annotation_name_follower(Scanner *scanner, TSLexer *lexer, const bool *valid_symbols);
static bool annotation_scope_follows(TSLexer *lexer);
static bool scan_annotation_follower_word(TSLexer *lexer, char *word, size_t capacity);
static bool scan_macro_declaration_boundary(Scanner *scanner, TSLexer *lexer);
static bool scan_macro_statement_end(Scanner *scanner, TSLexer *lexer, const bool *valid_symbols);
static bool scan_macro_line_end(Scanner *scanner, TSLexer *lexer, const bool *valid_symbols, uint32_t start, uint32_t *end);
static inline bool is_macro_call_continuation(int32_t c);
typedef enum { MACRO_LINE_INVALID, MACRO_LINE_NAME, MACRO_LINE_CALL, MACRO_LINE_BOUNDARY } MacroLineKind;
static MacroLineKind scan_following_macro_line(Scanner *scanner, TSLexer *lexer, bool after_call);
static MacroLineKind following_call_line(Scanner *scanner, TSLexer *lexer);
static MacroLineKind following_boundary_line(Scanner *scanner, TSLexer *lexer);
static bool declarator_group_follows(Scanner *scanner, TSLexer *lexer);
static bool scan_group_arm(Scanner *scanner, TSLexer *lexer, char *word, unsigned capacity);
static bool scan_group_declarator_line(Scanner *scanner, TSLexer *lexer);
static bool scan_group_directive(TSLexer *lexer, char *word, unsigned capacity);
static void skip_group_line(TSLexer *lexer);
static bool inline_namespace_follows(Scanner *scanner, TSLexer *lexer);
static bool macro_arguments_end_line(Scanner *scanner, TSLexer *lexer);
static bool scan_macro_identifier_boundary(Scanner *scanner, TSLexer *lexer);
static bool only_extras_valid(const EmptyDirectives *state, const bool *valid_symbols);
static bool scan_extras(Scanner *scanner, TSLexer *lexer, const bool *valid_symbols);
static bool scan_empty_directive_extra(EmptyDirectives *state, TSLexer *lexer, const bool *valid_symbols, bool error_recovery);
static bool scan_preprocessor_token(EmptyDirectives *state, TSLexer *lexer, const bool *valid_symbols);
static bool scan_spaced_token(Scanner *scanner, TSLexer *lexer, const bool *valid_symbols, bool pending_close);
static bool scan_unconsumed_spaced_token(Scanner *scanner, TSLexer *lexer, const bool *valid_symbols, bool pending_close, bool newline, const TSLexerCheckpoint *header_end);
static bool can_start_peeked_spaced_token(int32_t peeked, const Scanner *scanner, const bool *valid_symbols);
static bool scan_preproc_tokens(EmptyDirectives *state, TSLexer *lexer, const bool *valid_symbols);
static bool scan_cpp_hash_directive(Scanner *scanner, TSLexer *lexer, const bool *valid_symbols, const TSLexerCheckpoint *header_end, bool error_recovery);
static bool scan_guarded_arm_end(Scanner *scanner, TSLexer *lexer, const TSLexerCheckpoint *header_end);
static bool ends_conditional_arm(const char *word);
static bool scan_cpp_active_directive(const CppHashContext *ctx, const CppDirectiveWord *directive);
static bool scan_cpp_ifdef_directive(const CppHashContext *ctx, const CppDirectiveWord *directive, bool ifdef);
static bool reject_cpp_directive(const CppHashContext *ctx);
static bool check_cpp_ifdef_line(EmptyDirectives *state, TSLexer *lexer, const CppDirectiveWord *directive, const TSLexerCheckpoint *end);
static bool check_cpp_empty_tail_line(EmptyDirectives *state, TSLexer *lexer, const CppDirectiveWord *directive, const TSLexerCheckpoint *end);
static bool scan_cpp_conditional_marker(const CppHashContext *ctx, bool ifdef, bool at_line_end);
static bool scan_conditional_macro_at_line_end(TSLexer *lexer, bool ifdef, const ConditionalMacroSymbols *symbols, const bool *valid_symbols);
static bool is_cpp_space(int32_t c);
static bool scan_template_close(Scanner *scanner, TSLexer *lexer, const bool *valid_symbols, bool pending_close);
static bool skip_template_splices(TSLexer *lexer, bool skip);
static bool starts_line(const Scanner *scanner, TSLexer *lexer, bool in_block);
static void note_later_line_comment(Scanner *scanner, TSLexer *lexer, bool newline);
static bool scan_declarator_macro_name(Scanner *scanner, TSLexer *lexer, const bool *valid_symbols, bool newline);
static bool member_type_follows_macro(int32_t next, const bool *valid_symbols);
static bool scan_declarator_macro_call(Scanner *scanner, TSLexer *lexer, const bool *valid_symbols, bool newline);
static inline bool standalone_call_valid(const bool *valid_symbols, bool starts_line);
static bool scan_macro_line_follower(Scanner *scanner, TSLexer *lexer, const bool *valid_symbols, bool newline);
static bool scan_member_macro_type_follower(Scanner *scanner, TSLexer *lexer, const bool *valid_symbols, bool starts_line);
static bool scan_lowercase_macro_call(Scanner *scanner, TSLexer *lexer, const bool *valid_symbols, const AsciiWord *name, bool newline);
static inline bool starts_declarator_macro_scan(int32_t c);
static bool can_start_declarator_macro(int32_t c, const bool *valid_symbols);
static bool shallow_macro_arguments(TSLexer *lexer, const PragmaTrivia *trivia);
static bool scan_declarator_continuation(Scanner *scanner, TSLexer *lexer, bool newline);
static bool scan_macro_follower_word(Scanner *scanner, TSLexer *lexer, bool newline);
static bool scan_function_clause(Scanner *scanner, TSLexer *lexer);
static bool scan_declaration_attribute(Scanner *scanner, TSLexer *lexer, const bool *valid_symbols, bool consumed_backslash);
static bool scan_leading_attribute_or_type(TSLexer *lexer, const MacroAttributeSymbols *symbols, bool member, bool consumed_backslash);
static bool scan_return_macro(TSLexer *lexer, const PragmaTrivia *trivia, bool member, const TSLexerCheckpoint *start);
static bool starts_macro_scan(int32_t c, bool consumed_backslash);
static bool scan_macro_name_rest(TSLexer *lexer, MacroName *name, bool has_name);
static inline void reset(Scanner *scanner);
static inline void advance(TSLexer *lexer);

void *tree_sitter_cpp_external_scanner_create(void) {
    Scanner *scanner = ts_calloc(1, sizeof(Scanner));
    if (scanner) scanner->directives.spaced_splices = true;
    return scanner;
}

void tree_sitter_cpp_external_scanner_destroy(void *payload) {
    Scanner *scanner = (Scanner *)payload;
    empty_directives_release(&scanner->directives);
    ts_free(scanner);
}

enum {
    SERIALIZED_READY = 1,
    SERIALIZED_PENDING_TEMPLATE_CLOSE = 2,
    SERIALIZED_ANCHORED = 4,
    SERIALIZED_FLAGS = SERIALIZED_READY | SERIALIZED_PENDING_TEMPLATE_CLOSE | SERIALIZED_ANCHORED,
    SERIALIZED_PREFIX = 1 + 2 * sizeof(uint32_t),
};

unsigned tree_sitter_cpp_external_scanner_serialize(void *payload, char *buffer) {
    Scanner *scanner = (Scanner *)payload;
    _Static_assert(SERIALIZED_PREFIX + MAX_DELIMITER_LENGTH * sizeof(int32_t) < TREE_SITTER_SERIALIZATION_BUFFER_SIZE,
                   "Serialized scanner state is too long!");
    buffer[0] = (scanner->directives.ready ? SERIALIZED_READY : 0) |
        (scanner->directives.anchored ? SERIALIZED_ANCHORED : 0) |
        (scanner->pending_template_close ? SERIALIZED_PENDING_TEMPLATE_CLOSE : 0);
    if (!scanner->pending_template_close && !scanner->pending_macro_identifiers && !scanner->null_directive_end &&
        !scanner->delimiter_length) {
        return 1;
    }
    size_t size = scanner->delimiter_length * sizeof(int32_t);
    memcpy(buffer + 1, &scanner->pending_macro_identifiers, sizeof(uint32_t));
    memcpy(buffer + 1 + sizeof(uint32_t), &scanner->null_directive_end, sizeof(uint32_t));
    memcpy(buffer + SERIALIZED_PREFIX, scanner->delimiter, size);
    return (unsigned)(size + SERIALIZED_PREFIX);
}

void tree_sitter_cpp_external_scanner_deserialize(void *payload, const char *buffer, unsigned length) {
    Scanner *scanner = (Scanner *)payload;
    reset(scanner);
    scanner->directives.ready = length && (buffer[0] & SERIALIZED_READY);
    scanner->directives.anchored = length && (buffer[0] & SERIALIZED_ANCHORED);
    size_t prefix = SERIALIZED_PREFIX;
    if (length < prefix || length - prefix > sizeof(scanner->delimiter) ||
        (length - prefix) % sizeof(int32_t) != 0 || (unsigned char)buffer[0] > SERIALIZED_FLAGS) return;
    scanner->pending_template_close = buffer[0] & SERIALIZED_PENDING_TEMPLATE_CLOSE;
    memcpy(&scanner->pending_macro_identifiers, buffer + 1, sizeof(uint32_t));
    memcpy(&scanner->null_directive_end, buffer + 1 + sizeof(uint32_t), sizeof(uint32_t));
    scanner->delimiter_length = (length - prefix) / sizeof(int32_t);
    memcpy(scanner->delimiter, buffer + prefix, length - prefix);
}

bool tree_sitter_cpp_external_scanner_scan(void *payload, TSLexer *lexer, const bool *valid_symbols) {
    Scanner *scanner = (Scanner *)payload;
    const EmptyDirectives *state = &scanner->directives;
    int32_t look = lexer->lookahead;
    if (look > 0 && look < 0x80 && look != '\\' && state->ready && !state->starts && !state->failed &&
        !scanner->pending_template_close && !has_unspaced_cpp_tokens(valid_symbols)) {
        if (look == ' ' || (uint32_t)(look - '\t') < 5) {
            return scan_token_spaced_fast(scanner, lexer, valid_symbols);
        }
        if (!can_start_spaced_cpp_token((uint32_t)look, scanner, valid_symbols)) return false;
    }
    return scan_token_slow(scanner, lexer, valid_symbols);
}

static inline bool has_unspaced_cpp_tokens(const bool *valid_symbols) {
    _Static_assert(RAW_STRING_DELIMITER == 0 && RAW_STRING_CONTENT == 1 &&
        PREPROC_ARG == 5 && PREPROC_NEWLINE == 6 && PREPROC_LPAREN == 7 &&
        PREPROC_DIRECTIVE_ARG == 8 && PREPROC_FUNCTION_NAME == 9 &&
        GNU_RAW_STRING_BODY == 19 && RAW_MACRO_TYPE_TAIL == 20 &&
        MACRO_CALL_END == 37 && MACRO_IDENTIFIER_END == 38,
        "unspaced token layout");
    uint16_t v0 = 0, v5 = 0, v19 = 0, v37 = 0;
    uint32_t v6 = 0;
    memcpy(&v0, valid_symbols, sizeof v0);
    memcpy(&v5, valid_symbols + PREPROC_ARG, sizeof v5);
    memcpy(&v6, valid_symbols + PREPROC_NEWLINE, sizeof v6);
    memcpy(&v19, valid_symbols + GNU_RAW_STRING_BODY, sizeof v19);
    memcpy(&v37, valid_symbols + MACRO_CALL_END, sizeof v37);
    return (v0 | v5 | v6 | v19 | v37) != 0 || valid_symbols[ANNOTATION_CLOSE] || valid_symbols[MACRO_DECLARATION_BOUNDARY];
}

static inline bool declarator_macro_valid(const bool *valid_symbols) {
    return (valid_symbols[MEMBER_MACRO_TYPE_NAME] && !any_attribute_valid(valid_symbols)) || valid_symbols[ANNOTATION_CALL_NAME] || valid_symbols[DECLARATOR_MACRO_NAME] || valid_symbols[DECLARATOR_MACRO_CALL_NAME] || valid_symbols[CONSTRUCTOR_MACRO_CALL_NAME] || valid_symbols[STANDALONE_MACRO_CALL_NAME] || valid_symbols[PREFIXED_MACRO_CALL_NAME] || valid_symbols[BLOCK_MACRO_CALL_NAME] ||
        (valid_symbols[DECLARATION_MARKER_NAME] && !any_attribute_valid(valid_symbols));
}

static inline bool can_start_spaced_cpp_token(uint32_t c, const Scanner *scanner, const bool *valid_symbols) {
    if (c == '#') return scanner->directives.directive_starts.count > 0;
    if (c == '>') return valid_symbols[TEMPLATE_CLOSE] || valid_symbols[SPLIT_TEMPLATE_CLOSE];
    if (c == '/') return declarator_macro_valid(valid_symbols) || valid_symbols[GUARDED_ARM_END];
    if (!((preproc_identifier_start_ascii[c / 64] >> (c % 64)) & 1)) return false;
    return any_attribute_valid(valid_symbols) ||
        (declarator_macro_valid(valid_symbols) && ((c - 'A') < 26u || c == '_' || valid_symbols[ANNOTATION_CALL_NAME] || valid_symbols[MEMBER_MACRO_TYPE_NAME])) ||
        (valid_symbols[TRAILING_OBJECT_DECLARATION_START] && peek_object_starter((uint16_t)c)) ||
        (c == '_' && (valid_symbols[EXECUTION_SPACE_NAME] || (valid_symbols[PRAGMA_OPERATOR] && scanner->directives.pragmas)));
}

static SCANNER_NOINLINE bool scan_token_spaced_fast(Scanner *scanner, TSLexer *lexer, const bool *valid_symbols) {
    int32_t peeked = peek_after_ascii_spaces(lexer);
    if (peeked > 0 && !can_start_spaced_cpp_token((uint32_t)peeked, scanner, valid_symbols)) return false;
    return scan_token_slow(scanner, lexer, valid_symbols);
}

static SCANNER_NOINLINE bool scan_token_slow(Scanner *scanner, TSLexer *lexer, const bool *valid_symbols) {
    bool found = scan_token(scanner, lexer, valid_symbols);
    if (!found) return false;
    if (lexer->result_symbol == PREPROC_EMPTY) {
        // A macro-identifier count already looked past this directive.
        TSLexerPosition end;
        lexer->get_mark_end(lexer, &end);
        scanner->null_directive_end = end.bytes;
        return true;
    }
    if (lexer->result_symbol != MACRO_IDENTIFIER_END) scanner->pending_macro_identifiers = 0;
    else scanner->pending_template_close = false;
    return true;
}

static bool scan_token(Scanner *scanner, TSLexer *lexer, const bool *valid_symbols) {
    EmptyDirectives *state = &scanner->directives;
    if (only_extras_valid(state, valid_symbols)) return scan_extras(scanner, lexer, valid_symbols);
    if (!state->ready && valid_symbols[DIRECTIVE_CONTEXT]) return empty_directives_initialize(state, lexer, DIRECTIVE_CONTEXT);
    bool error_recovery = in_error_recovery(valid_symbols);
    if (scan_empty_directive_extra(state, lexer, valid_symbols, error_recovery)) return true;
    if (error_recovery) return scan_error_recovery_directive(scanner, lexer, valid_symbols);
    if (valid_symbols[RAW_STRING_DELIMITER] || valid_symbols[RAW_STRING_CONTENT]) {
        return scan_raw_string_token(scanner, lexer, valid_symbols);
    }
    if (valid_symbols[MACRO_DECLARATION_BOUNDARY]) return scan_macro_declaration_boundary(scanner, lexer);
    if (valid_symbols[ANNOTATION_CLOSE]) return scan_annotation_close(scanner, lexer, valid_symbols);
    if (valid_symbols[MACRO_CALL_END] || valid_symbols[MACRO_IDENTIFIER_END]) {
        return scan_macro_statement_end(scanner, lexer, valid_symbols);
    }
    bool pending_close = scanner->pending_template_close;
    scanner->pending_template_close = false;
    if (!valid_symbols[PREPROC_NEWLINE] && empty_directives_at_line_end(state, lexer)) return false;
    if (any_preproc_body_valid(valid_symbols)) return scan_preprocessor_token(state, lexer, valid_symbols);
    return scan_spaced_token(scanner, lexer, valid_symbols, pending_close);
}

static inline bool any_preproc_body_valid(const bool *valid_symbols) {
    _Static_assert(PREPROC_FUNCTION_NAME - PREPROC_ARG == 4 && RAW_MACRO_TYPE_TAIL - GNU_RAW_STRING_BODY == 1,
        "preproc body tokens are contiguous");
    uint64_t head = 0;
    uint16_t raw = 0;
    memcpy(&head, valid_symbols + PREPROC_ARG, 5);
    memcpy(&raw, valid_symbols + GNU_RAW_STRING_BODY, 2);
    return (head | raw) != 0;
}

static inline bool any_attribute_valid(const bool *valid_symbols) {
    _Static_assert(TRAILING_MACRO_ATTRIBUTE_NAME - FUNCTION_ATTRIBUTE_START == 3,
        "attribute tokens are contiguous");
    uint32_t bits = 0;
    memcpy(&bits, valid_symbols + FUNCTION_ATTRIBUTE_START, 4);
    return bits != 0;
}

static bool in_error_recovery(const bool *valid_symbols) {
    return valid_symbols[RAW_STRING_DELIMITER] && valid_symbols[RAW_STRING_CONTENT];
}

static bool scan_error_recovery_directive(Scanner *scanner, TSLexer *lexer, const bool *valid_symbols) {
    scanner->pending_template_close = false;
    bool consumed_backslash = false;
    skip_leading_spaces_and_splices(lexer, is_cpp_space, NULL, &consumed_backslash);
    return !consumed_backslash && lexer->lookahead == '#' &&
        scan_cpp_hash_directive(scanner, lexer, valid_symbols, NULL, true);
}

static bool scan_preprocessor_token(EmptyDirectives *state, TSLexer *lexer, const bool *valid_symbols) {
    if (valid_symbols[GNU_RAW_STRING_BODY]) {
        lexer->result_symbol = GNU_RAW_STRING_BODY;
        return scan_gnu_raw_string_token(lexer);
    }
    if (valid_symbols[RAW_MACRO_TYPE_TAIL]) {
        lexer->result_symbol = RAW_MACRO_TYPE_TAIL;
        return scan_raw_macro_type_tail(lexer, &(PragmaTrivia){empty_directives_skip, state});
    }
    if (valid_symbols[PREPROC_FUNCTION_NAME]) {
        lexer->result_symbol = PREPROC_FUNCTION_NAME;
        return scan_function_macro_name(lexer, valid_symbols[PRAGMA_OPERATOR], PRAGMA_OPERATOR);
    }
    return scan_preproc_tokens(state, lexer, valid_symbols);
}

static bool scan_spaced_token(Scanner *scanner, TSLexer *lexer, const bool *valid_symbols, bool pending_close) {
    if (pending_close) {
        if (!skip_template_splices(lexer, true)) return false;
        pending_close = lexer->lookahead == '>';
    } else if (!can_start_peeked_spaced_token(peek_after_ascii_spaces(lexer), scanner, valid_symbols)) {
        return false;
    }
    bool newline = declarator_macro_valid(valid_symbols) && starts_line(scanner, lexer, valid_symbols[BLOCK_MACRO_CALL_NAME]);
    bool consumed_backslash = false;
    TSLexerCheckpoint start;
    if (valid_symbols[GUARDED_ARM_END]) lexer->get_checkpoint(lexer, &start);
    skip_leading_spaces_and_splices(lexer, is_cpp_space, &newline, &consumed_backslash);
    if (!consumed_backslash) {
        return scan_unconsumed_spaced_token(scanner, lexer, valid_symbols, pending_close, newline,
            valid_symbols[GUARDED_ARM_END] ? &start : NULL);
    }
    return scan_declaration_attribute(scanner, lexer, valid_symbols, true);
}

static bool scan_unconsumed_spaced_token(Scanner *scanner, TSLexer *lexer, const bool *valid_symbols, bool pending_close, bool newline, const TSLexerCheckpoint *header_end) {
    if (lexer->lookahead == '#') return scan_cpp_hash_directive(scanner, lexer, valid_symbols, header_end, false);
    if (header_end && lexer->lookahead == '/') {
        note_later_line_comment(scanner, lexer, newline);
        return scan_guarded_arm_end(scanner, lexer, header_end);
    }
    if ((valid_symbols[TEMPLATE_CLOSE] || valid_symbols[SPLIT_TEMPLATE_CLOSE]) && lexer->lookahead == '>') {
        return scan_template_close(scanner, lexer, valid_symbols, pending_close);
    }
    if (valid_symbols[EXECUTION_SPACE_NAME] && lexer->lookahead == '_') {
        AsciiWord name = {0};
        return scan_ascii_word(lexer, &name) && scan_lowercase_macro_call(scanner, lexer, valid_symbols, &name, newline);
    }
    if (can_start_declarator_macro(lexer->lookahead, valid_symbols)) {
        if (lexer->lookahead == '/') {
            note_later_line_comment(scanner, lexer, newline);
            return false;
        }
        return scan_declarator_macro_name(scanner, lexer, valid_symbols, newline);
    }
    return scan_declaration_attribute(scanner, lexer, valid_symbols, false);
}

static bool can_start_declarator_macro(int32_t c, const bool *valid_symbols) {
    if (starts_declarator_macro_scan(c))
        return declarator_macro_valid(valid_symbols) || (valid_symbols[FUNCTION_ATTRIBUTE_START] && valid_symbols[DECLARATION_MARKER_NAME]);
    return c >= 'a' && c <= 'z' && declarator_macro_valid(valid_symbols) &&
        (valid_symbols[ANNOTATION_CALL_NAME] || valid_symbols[MEMBER_MACRO_TYPE_NAME]);
}

static bool can_start_peeked_spaced_token(int32_t peeked, const Scanner *scanner, const bool *valid_symbols) {
    if (peeked < 0) return true;
    if (peeked == '#') return empty_directives_has_directives(&scanner->directives);
    if (peeked == '>') return valid_symbols[TEMPLATE_CLOSE] || valid_symbols[SPLIT_TEMPLATE_CLOSE];
    if (peeked == '/') return declarator_macro_valid(valid_symbols) || valid_symbols[GUARDED_ARM_END];
    if (!starts_macro_scan(peeked, false)) return false;
    return any_attribute_valid(valid_symbols) ||
        (declarator_macro_valid(valid_symbols) && ((peeked >= 'A' && peeked <= 'Z') || peeked == '_' || valid_symbols[ANNOTATION_CALL_NAME] || valid_symbols[MEMBER_MACRO_TYPE_NAME])) ||
        (valid_symbols[TRAILING_OBJECT_DECLARATION_START] && peek_object_starter((uint16_t)peeked)) ||
        (peeked == '_' && (valid_symbols[EXECUTION_SPACE_NAME] || (valid_symbols[PRAGMA_OPERATOR] && empty_directives_pragma_possible(&scanner->directives))));
}

// A directive token takes its line break, so the next scan starts at the first column. A class member below a directive
// must not count as starting its line, which would make `MACRO(name()) override;` a type and its declarator.
static bool starts_line(const Scanner *scanner, TSLexer *lexer, bool in_block) {
    TSLexerPosition position;
    lexer->get_position(lexer, &position);
    return (in_block && position.column == 0) || position.bytes == scanner->later_line_comment_end;
}

/// The parser lexes a comment as a token of its own and scans again after it, so a line break before or inside the
/// comment is recorded for that scan, which would otherwise take a name after the comment to be on the declarator's line.
static void note_later_line_comment(Scanner *scanner, TSLexer *lexer, bool newline) {
    if (!skip_cpp_comment(lexer, &newline) || !newline) return;
    TSLexerPosition position;
    lexer->get_position(lexer, &position);
    scanner->later_line_comment_end = position.bytes;
}

static bool followed_by_marked_declarator(Scanner *scanner, TSLexer *lexer) {
    AsciiWord type = {0}, method = {0};
    bool newline = false;
    if (!scan_ascii_word(lexer, &type) || !type.length ||
        !skip_cpp_trivia(lexer, &newline, &scanner->directives, NULL)) return false;
    if (lexer->lookahead == ':' || lexer->lookahead == '(' || lexer->lookahead == '*' || lexer->lookahead == '&') return true;
    return scan_ascii_word(lexer, &method) &&
        skip_cpp_trivia(lexer, &newline, &scanner->directives, NULL) && lexer->lookahead == '(';
}

// Look past the name before claiming it: the same spelling can start the next declaration.
static bool scan_declarator_macro_name(Scanner *scanner, TSLexer *lexer, const bool *valid_symbols, bool newline) {
    AsciiWord name = {0};
    if (!might_start_declarator_macro(lexer)) return false;
    TSLexerCheckpoint start;
    if (valid_symbols[FUNCTION_ATTRIBUTE_START]) lexer->get_checkpoint(lexer, &start);
    if (!scan_ascii_word(lexer, &name)) return false;
    if (use_lowercase_macro_scan(&name, valid_symbols[FUNCTION_ATTRIBUTE_START]))
        return scan_lowercase_macro_call(scanner, lexer, valid_symbols, &name, newline);
    lexer->mark_end(lexer);
    bool line_end = false;
    if (!skip_cpp_trivia(lexer, &line_end, &scanner->directives, NULL)) return false;
    if (lexer->lookahead == '(' && valid_symbols[FUNCTION_ATTRIBUTE_START])
        return scan_return_macro(lexer, &(PragmaTrivia){empty_directives_skip, &scanner->directives}, valid_symbols[MEMBER_MACRO_TYPE_NAME], &start);
    if (!name.upper || name.lower) return false;
    if (lexer->lookahead == '(') return scan_declarator_macro_call(scanner, lexer, valid_symbols, newline);
    lexer->result_symbol = DECLARATOR_MACRO_NAME;
    if (name.ends_in_declaration_marker && valid_symbols[DECLARATION_MARKER_NAME] && preproc_identifier_character(lexer->lookahead, false)) {
        lexer->result_symbol = DECLARATION_MARKER_NAME;
        return !line_end && followed_by_marked_declarator(scanner, lexer);
    }
    if (valid_symbols[DECLARATOR_MACRO_NAME]) return scan_declarator_continuation(scanner, lexer, newline);
    lexer->result_symbol = BLOCK_MACRO_NAME;
    // A single letter is a template parameter, as in `T` above `copy(value);`.
    return valid_symbols[BLOCK_MACRO_NAME] && newline && line_end && name.length > 1 && statement_follows_macro_name(&scanner->directives, lexer);
}

static bool scan_lowercase_macro_call(Scanner *scanner, TSLexer *lexer, const bool *valid_symbols, const AsciiWord *name, bool newline) {
    if (ascii_word_is(name, pragma_word)) {
        lexer->result_symbol = PRAGMA_OPERATOR;
        return valid_symbols[PRAGMA_OPERATOR] &&
            scan_pragma_suffix_end_with(lexer, true, &(PragmaTrivia){empty_directives_skip, &scanner->directives});
    }
    // CUDA's execution spaces take no arguments, so the parentheses in `[] __device__(vertex_t) {}` are parameters.
    if (valid_symbols[EXECUTION_SPACE_NAME] && (ascii_word_is(name, "__device__") || ascii_word_is(name, "__host__"))) {
        lexer->mark_end(lexer);
        lexer->result_symbol = EXECUTION_SPACE_NAME;
        return true;
    }
    if (!valid_symbols[ANNOTATION_CALL_NAME] && !valid_symbols[MEMBER_MACRO_TYPE_NAME]) return false;
    if (!can_name_annotation_call(name)) return false;
    lexer->mark_end(lexer);
    bool line_end = false;
    const PragmaTrivia trivia = {empty_directives_skip, &scanner->directives};
    if (!skip_cpp_trivia(lexer, &line_end, &scanner->directives, NULL) || lexer->lookahead != '(' ||
        !balanced_macro_call(lexer, &trivia)) return false;
    line_end = false;
    if (!skip_cpp_trivia(lexer, &line_end, &scanner->directives, NULL)) return false;
    lexer->result_symbol = ANNOTATION_CALL_NAME;
    if (!line_end && !newline && valid_symbols[MEMBER_MACRO_TYPE_NAME] && preproc_identifier_character(lexer->lookahead, false))
        return scan_member_macro_type_follower(scanner, lexer, valid_symbols, false);
    return valid_symbols[ANNOTATION_CALL_NAME] && scan_declarator_continuation(scanner, lexer, newline);
}

static bool balanced_macro_call(TSLexer *lexer, const PragmaTrivia *trivia) {
    uint32_t count, size;
    const unsigned char *units = lexer->peek_units(lexer, &count, &size);
    if (size == 1) {
        unsigned depth = 1;
        for (uint32_t i = 1; i < count; i++) {
            unsigned char c = units[i];
            if (c == '(' && ++depth > MACRO_CALL_NESTING_LIMIT) return false;
            if (c == ')' && --depth == 0) {
                lexer->advance_units(lexer, i + 1, 0, i + 1);
                return true;
            }
            bool simple = ascii_identifier_unit(c, true) || c == '(' || c == ')' || c == ' ' || c == ',' || c == ':' || c == '*';
            if (!simple) break;
        }
    }
    return shallow_macro_arguments(lexer, trivia);
}

static bool shallow_macro_arguments(TSLexer *lexer, const PragmaTrivia *trivia) {
    lexer->advance(lexer, false);
    unsigned depth = 1, nested = 0, braces = 0;
    MacroArgumentWord word = {0};
    while (depth) {
        // Every enclosing call scans a nested call's arguments again, so a limit on the nesting keeps the parse linear.
        if (depth + nested > MACRO_CALL_NESTING_LIMIT) return false;
        if (scan_pragma_empty(lexer, trivia)) {
            word = (MacroArgumentWord){0};
            continue;
        }
        int32_t c = lexer->lookahead;
        if (pragma_eof(lexer) || function_macro_group_separator(c, depth, nested, false, braces)) return false;
        MacroArgumentToken token = function_macro_argument_token(lexer, &word, NULL);
        if (token == MACRO_ARGUMENT_INVALID) return false;
        if (token == MACRO_ARGUMENT_CONSUMED) continue;
        function_macro_argument_word(&word, c);
        if (!function_macro_group(c, '(', ')', &depth, &nested, &braces)) return false;
        lexer->advance(lexer, false);
    }
    return nested == 0;
}

static bool scan_declarator_macro_call(Scanner *scanner, TSLexer *lexer, const bool *valid_symbols, bool newline) {
    const PragmaTrivia trivia = {empty_directives_skip, &scanner->directives};
    if (!balanced_macro_call(lexer, &trivia)) return false;
    bool after_newline = false;
    if (!skip_cpp_trivia(lexer, &after_newline, &scanner->directives, NULL)) return false;
    lexer->result_symbol = valid_symbols[DECLARATOR_MACRO_CALL_NAME] ? DECLARATOR_MACRO_CALL_NAME : CONSTRUCTOR_MACRO_CALL_NAME;
    if (newline && member_type_follows_macro(lexer->lookahead, valid_symbols)) {
        lexer->result_symbol = MEMBER_MACRO_TYPE_NAME;
        return true;
    }
    if (after_newline && valid_symbols[PREFIXED_MACRO_CALL_NAME] && !newline &&
        preproc_identifier_character(lexer->lookahead, false)) {
        lexer->result_symbol = PREFIXED_MACRO_CALL_NAME;
        return starts_prefixed_declaration(lexer, &scanner->directives);
    }
    if (after_newline && standalone_call_valid(valid_symbols, newline)) {
        return scan_macro_line_follower(scanner, lexer, valid_symbols, newline);
    }
    if (after_newline && valid_symbols[DECLARATOR_MACRO_CALL_NAME] &&
        (lexer->lookahead == '#' || lexer->lookahead == '}' || lexer->lookahead == '~')) return true;
    if (!after_newline && valid_symbols[MEMBER_MACRO_TYPE_NAME] && preproc_identifier_character(lexer->lookahead, false)) {
        return scan_member_macro_type_follower(scanner, lexer, valid_symbols, newline);
    }
    return valid_symbols[lexer->result_symbol] && scan_declarator_continuation(scanner, lexer, newline);
}

static bool member_type_follows_macro(int32_t next, const bool *valid_symbols) {
    return valid_symbols[MEMBER_MACRO_TYPE_NAME] &&
        (next == '=' || (next == ':' && !valid_symbols[BLOCK_MACRO_CALL_NAME]) ||
         (next == '{' && !valid_symbols[TRAILING_OBJECT_DECLARATION_START]));
}

// `MACRO (condition)` after an `if` in a function body also ends its line.
static inline bool standalone_call_valid(const bool *valid_symbols, bool starts_line) {
    return valid_symbols[BLOCK_MACRO_CALL_NAME] ? starts_line : valid_symbols[STANDALONE_MACRO_CALL_NAME];
}

static bool scan_member_macro_type_follower(Scanner *scanner, TSLexer *lexer, const bool *valid_symbols, bool starts_line) {
    AsciiWord name = {0};
    if (!scan_ascii_word(lexer, &name)) return false;
    bool newline = false;
    if (starts_line && signature_suffix_word(&name)) {
        lexer->result_symbol = MEMBER_MACRO_TYPE_NAME;
        return true;
    }
    if (!signature_suffix_word(&name) && skip_cpp_trivia(lexer, &newline, &scanner->directives, NULL) &&
        lexer->lookahead == '(') {
        lexer->result_symbol = MEMBER_MACRO_TYPE_NAME;
        return true;
    }
    return valid_symbols[lexer->result_symbol] && ((!name.lower && name.upper) || macro_follower_word(&name));
}

static bool scan_macro_line_follower(Scanner *scanner, TSLexer *lexer, const bool *valid_symbols, bool newline) {
    MacroLineFollower follower = {0};
    if (!read_macro_line_follower(&scanner->directives, lexer, &follower)) return false;
    bool in_block = valid_symbols[BLOCK_MACRO_CALL_NAME];
    if (follower_begins_macro_line_item(&scanner->directives, lexer, &follower, in_block)) {
        lexer->result_symbol = in_block ? BLOCK_MACRO_CALL_NAME : STANDALONE_MACRO_CALL_NAME;
        return true;
    }
    if (follower.attributed || (follower.name && (follower.first == '_' || !follower.word.lower))) return false;
    return valid_symbols[lexer->result_symbol] && (follower.name || scan_declarator_continuation(scanner, lexer, newline));
}

/// A macro name's first character, or the start of a comment that may put the name on a later line.
static inline bool starts_declarator_macro_scan(int32_t c) {
    return (c >= 'A' && c <= 'Z') || c == '_' || c == '/';
}

static bool scan_declarator_continuation(Scanner *scanner, TSLexer *lexer, bool newline) {
    int32_t c = lexer->lookahead;
    if (c == '{') return !newline || lexer->result_symbol != CONSTRUCTOR_MACRO_CALL_NAME;
    if (c == ';' || c == '[' || (c == '&' && !newline)) return true;
    if (c == ':' || c == '-') {
        advance(lexer);
        return c == '-' ? lexer->lookahead == '>' : lexer->lookahead != c;
    }
    if (c == '=') {
        advance(lexer);
        return scan_function_clause(scanner, lexer);
    }
    return scan_macro_follower_word(scanner, lexer, newline);
}

static bool scan_macro_follower_word(Scanner *scanner, TSLexer *lexer, bool newline) {
    AsciiWord word = {0};
    if (!scan_ascii_word(lexer, &word)) return false;
    if (newline && lexer->result_symbol == DECLARATOR_MACRO_NAME) {
        return ascii_word_is(&word, "override") || ascii_word_is(&word, "final") || ascii_word_is(&word, "__attribute__");
    }
    if ((word.upper && !word.lower) || macro_follower_word(&word)) return true;
    return can_name_annotation_call(&word) && skip_cpp_trivia(lexer, &newline, &scanner->directives, NULL) &&
        lexer->lookahead == '(';
}

/// Scans what follows the `=` of `= default`, `= delete`, or `= 0;`. Any other value is the default argument of a
/// parameter, whose trailing name annotates the parameter, as in `void f(int (*callback)(int) UNUSED = nullptr)` and
/// `(*callback)(int) UNUSED = 0)`.
static bool scan_function_clause(Scanner *scanner, TSLexer *lexer) {
    bool line_end = false;
    AsciiWord word = {0};
    if (!skip_cpp_trivia(lexer, &line_end, &scanner->directives, NULL) || !scan_ascii_word(lexer, &word)) return false;
    if (ascii_word_is(&word, "default") || ascii_word_is(&word, "delete")) return true;
    return ascii_word_is(&word, "0") && skip_cpp_trivia(lexer, &line_end, &scanner->directives, NULL) &&
        lexer->lookahead == ';';
}

static bool only_extras_valid(const EmptyDirectives *state, const bool *valid_symbols) {
    static const uint8_t extras[DIRECTIVE_CONTEXT] = {
        [PRAGMA_OPERATOR] = 0xff,
        [TRAILING_OBJECT_DECLARATION_START] = 0xff,
        [CONDITIONAL_MARKER_IFDEF] = 0xff, [CONDITIONAL_MARKER_IFNDEF] = 0xff,
        [LEADING_CONDITIONAL_MARKER_IFDEF] = 0xff, [LEADING_CONDITIONAL_MARKER_IFNDEF] = 0xff,
    };
    _Static_assert(DIRECTIVE_CONTEXT == 23 && PREPROC_DIRECTIVE == 36 &&
        MACRO_CALL_END == 37 && TOKEN_COUNT == 53, "extras layout");
    if (!state->ready) return false;
    if (valid_symbols[MACRO_CALL_END] || valid_symbols[MACRO_IDENTIFIER_END] || declarator_macro_valid(valid_symbols) ||
        valid_symbols[ANNOTATION_CLOSE] || valid_symbols[MACRO_DECLARATION_BOUNDARY] ||
        valid_symbols[GUARDED_ARM_END] || valid_symbols[EXECUTION_SPACE_NAME]) {
        return false;
    }
    return empty_directives_only_valid(valid_symbols, extras, sizeof extras);
}

// Fails without consuming a character unless a directive, pragma, or object-declaration guard can start here, since
// the lexer rereads from the start what a failed scan consumed.
static bool scan_extras(Scanner *scanner, TSLexer *lexer, const bool *valid_symbols) {
    EmptyDirectives *state = &scanner->directives;
    if (valid_symbols[PREPROC_EMPTY] && empty_directives_consume(lexer, state, true)) {
        lexer->mark_end(lexer);
        lexer->result_symbol = PREPROC_EMPTY;
        return true;
    }
    bool allow_directive = empty_directives_has_directives(state);
    bool allow_object = valid_symbols[TRAILING_OBJECT_DECLARATION_START];
    bool allow_pragma = valid_symbols[PRAGMA_OPERATOR] && state->pragmas;
    PeekExtrasKind kind = peek_extras_kind(lexer, allow_directive, allow_object, allow_pragma);
    if (kind == PEEK_EXTRAS_NONE) return false;
    bool at_line_end = kind != PEEK_EXTRAS_DIRECTIVE && empty_directives_at_line_end(state, lexer);
    if (kind == PEEK_EXTRAS_DECLARATION && at_line_end) return false;
    bool consumed_backslash = false;
    skip_leading_spaces_and_splices(lexer, is_cpp_space, NULL, &consumed_backslash);
    if (!consumed_backslash && lexer->lookahead == '#') {
        return allow_directive && scan_cpp_hash_directive(scanner, lexer, valid_symbols, NULL, false);
    }
    if ((!allow_object && !allow_pragma) || at_line_end) return false;
    return scan_declaration_attribute(scanner, lexer, valid_symbols, consumed_backslash);
}

static bool scan_empty_directive_extra(EmptyDirectives *state, TSLexer *lexer, const bool *valid_symbols, bool error_recovery) {
    bool directive_body = !error_recovery && (valid_symbols[PREPROC_NEWLINE] || valid_symbols[PREPROC_LPAREN] ||
        valid_symbols[PREPROC_ARG] || valid_symbols[PREPROC_DIRECTIVE_ARG] || valid_symbols[GNU_RAW_STRING_BODY]);
    bool macro_name = !error_recovery && valid_symbols[PREPROC_FUNCTION_NAME];
    if (valid_symbols[PREPROC_EMPTY] && !macro_name && (!directive_body || lexer->lookahead == '#') &&
        empty_directives_consume(lexer, state, true)) {
        lexer->mark_end(lexer);
        lexer->result_symbol = PREPROC_EMPTY;
        return true;
    }
    return false;
}

static bool scan_raw_string_token(Scanner *scanner, TSLexer *lexer, const bool *valid_symbols) {
    if (valid_symbols[RAW_STRING_DELIMITER] && valid_symbols[RAW_STRING_CONTENT]) return false;
    scanner->pending_template_close = false;
    lexer->result_symbol = valid_symbols[RAW_STRING_DELIMITER] ? RAW_STRING_DELIMITER : RAW_STRING_CONTENT;
    return valid_symbols[RAW_STRING_DELIMITER]
        ? scan_raw_string_delimiter(scanner, lexer)
        : scan_raw_string_content(scanner, lexer);
}

static bool scan_raw_string_delimiter(Scanner *scanner, TSLexer *lexer) {
    if (scanner->delimiter_length > 0) {
        for (int i = 0; i < scanner->delimiter_length; ++i) {
            if (lexer->lookahead != scanner->delimiter[i]) return false;
            advance(lexer);
        }
        reset(scanner);
        return true;
    }

    for (;;) {
        if (lexer->lookahead == '(') return scanner->delimiter_length > 0;
        if (scanner->delimiter_length >= MAX_DELIMITER_LENGTH || at_eof(lexer) || lexer->lookahead == '\\' ||
            is_unicode_whitespace(lexer->lookahead)) {
            return false;
        }
        scanner->delimiter[scanner->delimiter_length++] = lexer->lookahead;
        advance(lexer);
    }
}

static bool scan_raw_string_content(Scanner *scanner, TSLexer *lexer) {
    for (int delimiter_index = -1; !at_eof(lexer); advance(lexer)) {
        if (delimiter_index == scanner->delimiter_length && lexer->lookahead == '"') return true;
        if (delimiter_index >= 0) {
            bool matches = delimiter_index < scanner->delimiter_length &&
                lexer->lookahead == scanner->delimiter[delimiter_index];
            delimiter_index = matches ? delimiter_index + 1 : -1;
        }
        if (delimiter_index == -1 && lexer->lookahead == ')') {
            lexer->mark_end(lexer);
            delimiter_index = 0;
        }
    }
    lexer->mark_end(lexer);
    return true;
}

// Ends a leading call annotation before a name or `::` on the same line. A call alone on its line ends the statement
// instead, and a statement or non-object declaration keyword after the call leaves it a call.
static bool scan_annotation_close(Scanner *scanner, TSLexer *lexer, const bool *valid_symbols) {
    TSLexerPosition position;
    lexer->get_position(lexer, &position);
    // A null directive just ended the line.
    bool line_start = scanner->null_directive_end && position.bytes == scanner->null_directive_end;
    while (!line_start && (lexer->lookahead == ' ' || lexer->lookahead == '\t')) lexer->advance(lexer, true);
    lexer->get_position(lexer, &position);
    line_start = line_start || (scanner->line_break_trivia_end && position.bytes == scanner->line_break_trivia_end);
    int32_t c = lexer->lookahead;
    bool name = (c | 0x20) - 'a' < 26u || c == '_';
    if (line_start || (!name && c != ':')) {
        if (!valid_symbols[MACRO_CALL_END] && !valid_symbols[MACRO_IDENTIFIER_END]) return false;
        return scan_macro_statement_end(scanner, lexer, valid_symbols);
    }
    lexer->mark_end(lexer);
    lexer->result_symbol = ANNOTATION_CLOSE;
    return name ? scan_annotation_name_follower(scanner, lexer, valid_symbols) : annotation_scope_follows(lexer);
}

static bool scan_annotation_name_follower(Scanner *scanner, TSLexer *lexer, const bool *valid_symbols) {
    char word[24];
    if (!scan_annotation_follower_word(lexer, word, sizeof word)) return true;
    if (strcmp(word, pragma_word) == 0 && valid_symbols[PRAGMA_OPERATOR] &&
        empty_directives_pragma_possible(&scanner->directives)) {
        // The pragma is an extra, after which the parser scans for the annotation's end again.
        lexer->result_symbol = PRAGMA_OPERATOR;
        return scan_pragma_suffix_end_with(lexer, true, &(PragmaTrivia){empty_directives_skip, &scanner->directives});
    }
    return !annotation_follower_rejected(word);
}

static bool annotation_scope_follows(TSLexer *lexer) {
    lexer->advance(lexer, false);
    return lexer->lookahead == ':';
}

/// Reads the name after a call into `word`; false when it does not fit, as no keyword does.
static bool scan_annotation_follower_word(TSLexer *lexer, char *word, size_t capacity) {
    size_t length = 0;
    for (int32_t c = lexer->lookahead; (c | 0x20) - 'a' < 26u || c == '_' || (c - '0') < 10u; c = lexer->lookahead) {
        if (length == capacity - 1) return false;
        word[length++] = (char)c;
        lexer->advance(lexer, false);
    }
    word[length] = 0;
    return true;
}

static bool scan_macro_statement_end(Scanner *scanner, TSLexer *lexer, const bool *valid_symbols) {
    TSLexerPosition position;
    lexer->get_position(lexer, &position);
    uint8_t valid = (valid_symbols[MACRO_CALL_END] ? 1 : 0) | (valid_symbols[MACRO_IDENTIFIER_END] ? 2 : 0);
    MacroLineMiss *miss = &scanner->macro_line_miss;
    bool counted = scanner->pending_macro_identifiers != 0;
    if (!counted && miss->valid == valid && miss->start <= position.bytes && position.bytes <= miss->end) return false;
    uint32_t end = 0;
    if (scan_macro_line_end(scanner, lexer, valid_symbols, position.bytes, &end)) return true;
    if (!counted && end) *miss = (MacroLineMiss){.start = position.bytes, .end = end, .valid = valid};
    return false;
}

static bool scan_macro_declaration_boundary(Scanner *scanner, TSLexer *lexer) {
    lexer->mark_end(lexer);
    bool newline = false;
    if (!skip_cpp_trivia(lexer, &newline, &scanner->directives, NULL)) return false;
    lexer->result_symbol = MACRO_DECLARATION_BOUNDARY;
    return newline || at_eof(lexer) || lexer->lookahead == '}';
}

// Sets `*end` to the byte of the first character after the trivia.
static bool scan_macro_line_end(Scanner *scanner, TSLexer *lexer, const bool *valid_symbols, uint32_t start, uint32_t *end) {
    bool newline = scanner->null_directive_end && start == scanner->null_directive_end;
    lexer->mark_end(lexer);
    if (!skip_cpp_trivia(lexer, &newline, &scanner->directives, end)) return false;
    TSLexerPosition position;
    lexer->get_position(lexer, &position);
    *end = position.bytes;
    if (newline) scanner->line_break_trivia_end = *end;
    if (at_eof(lexer)) {
        scanner->pending_macro_identifiers = 0;
        lexer->result_symbol = valid_symbols[MACRO_CALL_END] ? MACRO_CALL_END : MACRO_IDENTIFIER_END;
        return true;
    }
    if (!newline) return false;
    if (valid_symbols[MACRO_CALL_END] && !is_macro_call_continuation(lexer->lookahead)) {
        lexer->result_symbol = MACRO_CALL_END;
        return true;
    }
    if (!valid_symbols[MACRO_IDENTIFIER_END] || !scan_macro_identifier_boundary(scanner, lexer)) return false;
    lexer->result_symbol = MACRO_IDENTIFIER_END;
    return true;
}

static inline bool is_macro_call_continuation(int32_t c) {
    if ((uint32_t)c >= 0x80u) return false;
    static const uint64_t mask_lo =
        (1ULL << 0) | (1ULL << '!') | (1ULL << '%') | (1ULL << '&') | (1ULL << '(') |
        (1ULL << '*') | (1ULL << '+') | (1ULL << ',') | (1ULL << '-') | (1ULL << '.') |
        (1ULL << '/') | (1ULL << ':') | (1ULL << ';') | (1ULL << '<') | (1ULL << '=') |
        (1ULL << '>') | (1ULL << '?');
    static const uint64_t mask_hi =
        (1ULL << ('[' - 64)) | (1ULL << ('^' - 64)) | (1ULL << ('{' - 64)) |
        (1ULL << ('|' - 64)) | (1ULL << ('~' - 64));
    uint64_t mask = (uint32_t)c < 64u ? mask_lo : mask_hi;
    return ((mask >> ((uint32_t)c & 63u)) & 1ULL) != 0;
}

static bool scan_macro_identifier_boundary(Scanner *scanner, TSLexer *lexer) {
    if (scanner->pending_macro_identifiers) {
        scanner->pending_macro_identifiers--;
        return true;
    }
    uint32_t remaining = 0;
    bool after_call = false;
    for (;;) {
        MacroLineKind line = scan_following_macro_line(scanner, lexer, after_call);
        if (line == MACRO_LINE_BOUNDARY) break;
        if (line == MACRO_LINE_INVALID) return false;
        after_call = line == MACRO_LINE_CALL;
        if (!after_call) remaining++;
    }
    scanner->pending_macro_identifiers = remaining;
    return true;
}

static MacroLineKind scan_following_macro_line(Scanner *scanner, TSLexer *lexer, bool after_call) {
    static const char *const starters[] = {"class", "concept", "decltype", "enum", "export", "namespace", "struct", "template", "union", "using"};
    if (lexer->lookahead == '#' || lexer->lookahead == '}' || at_eof(lexer)) return following_boundary_line(scanner, lexer);
    char word[FUNCTION_MACRO_KEYWORD_MAX_LENGTH + 1] = {0};
    MacroName name = {.word = word, .capacity = sizeof(word) - 1, .ascii = true, .lookahead_only = true};
    if (!scan_macro_name_rest(lexer, &name, false)) return MACRO_LINE_INVALID;
    if (name.ascii && function_macro_word_in(word, starters, sizeof(starters) / sizeof(starters[0]))) return MACRO_LINE_BOUNDARY;
    if (name.ascii && strcmp(word, "inline") == 0)
        return inline_namespace_follows(scanner, lexer) ? MACRO_LINE_BOUNDARY : MACRO_LINE_INVALID;
    bool newline = false;
    if (after_call || !skip_cpp_trivia(lexer, &newline, &scanner->directives, NULL)) return MACRO_LINE_INVALID;
    if (newline || at_eof(lexer)) return MACRO_LINE_NAME;
    return following_call_line(scanner, lexer);
}

// A literal argument, as in `SUPPRESS_WARNING("-Wall")`, shows that a call without a body is no function declarator.
static MacroLineKind following_call_line(Scanner *scanner, TSLexer *lexer) {
    if (lexer->lookahead != '(') return MACRO_LINE_INVALID;
    const PragmaTrivia trivia = {empty_directives_skip, &scanner->directives};
    bool literal = false, unterminated_raw = false, newline = false;
    lexer->advance(lexer, false);
    if (function_macro_group_contents(lexer, '(', ')', &literal, &unterminated_raw, false, true, &trivia) != MACRO_GROUP_BALANCED ||
        !skip_cpp_trivia(lexer, &newline, &scanner->directives, NULL) || (!newline && !at_eof(lexer))) return MACRO_LINE_INVALID;
    return literal && lexer->lookahead != '{' ? MACRO_LINE_BOUNDARY : MACRO_LINE_CALL;
}

static MacroLineKind following_boundary_line(Scanner *scanner, TSLexer *lexer) {
    return lexer->lookahead == '#' && declarator_group_follows(scanner, lexer) ? MACRO_LINE_INVALID : MACRO_LINE_BOUNDARY;
}

// A macro on its own line can be the return type. Require one call-shaped declarator per
// branch and a shared body before suppressing the macro statement boundary.
static bool declarator_group_follows(Scanner *scanner, TSLexer *lexer) {
    char word[10];
    if (!scan_group_directive(lexer, word, sizeof word) ||
        (strcmp(word, "if") != 0 && strcmp(word, "ifdef") != 0 && strcmp(word, "ifndef") != 0)) return false;
    do {
        if (!scan_group_arm(scanner, lexer, word, sizeof word)) return false;
    } while (strcmp(word, "endif") != 0);
    skip_group_line(lexer);
    return lexer->lookahead == '{';
}

static bool scan_group_arm(Scanner *scanner, TSLexer *lexer, char *word, unsigned capacity) {
    bool has_declarator = false;
    do {
        skip_group_line(lexer);
        if (lexer->lookahead != '#') {
            if (has_declarator || !scan_group_declarator_line(scanner, lexer)) return false;
            has_declarator = true;
        }
        if (!scan_group_directive(lexer, word, capacity) || strncmp(word, "if", 2) == 0) return false;
    } while (strcmp(word, "endif") != 0 && strcmp(word, "else") != 0 && strncmp(word, "elif", 4) != 0);
    return has_declarator;
}

static bool scan_group_declarator_line(Scanner *scanner, TSLexer *lexer) {
    char word[FUNCTION_MACRO_KEYWORD_MAX_LENGTH + 1] = {0};
    MacroName name = {.word = word, .capacity = sizeof(word) - 1, .ascii = true, .lookahead_only = true};
    bool newline = false;
    return scan_macro_name_rest(lexer, &name, false) && !(name.ascii && function_macro_keyword(word)) &&
        skip_cpp_trivia(lexer, &newline, &scanner->directives, NULL) && !newline &&
        macro_arguments_end_line(scanner, lexer) && lexer->lookahead == '#';
}

// Reads the name of the directive at `#` without marking the token end, which `empty_directives_scan_word` moves.
static bool scan_group_directive(TSLexer *lexer, char *word, unsigned capacity) {
    lexer->advance(lexer, false);
    while (lexer->lookahead == ' ' || lexer->lookahead == '\t') lexer->advance(lexer, false);
    unsigned length = 0;
    while (lexer->lookahead >= 'a' && lexer->lookahead <= 'z') {
        if (length + 1 >= capacity) return false;
        word[length++] = (char)lexer->lookahead;
        lexer->advance(lexer, false);
    }
    word[length] = '\0';
    return length > 0;
}

// Skips the rest of the line, its line splices included, and the whitespace that follows it.
static void skip_group_line(TSLexer *lexer) {
    skip_cpp_line_comment_body(lexer);
    while (is_unicode_whitespace(lexer->lookahead)) lexer->advance(lexer, false);
}

static bool macro_arguments_end_line(Scanner *scanner, TSLexer *lexer) {
    const PragmaTrivia trivia = {empty_directives_skip, &scanner->directives};
    bool newline = false;
    return lexer->lookahead == '(' && balanced_macro_call(lexer, &trivia) &&
        skip_cpp_trivia(lexer, &newline, &scanner->directives, NULL) && (newline || at_eof(lexer));
}

static bool inline_namespace_follows(Scanner *scanner, TSLexer *lexer) {
    char word[FUNCTION_MACRO_KEYWORD_MAX_LENGTH + 1] = {0};
    MacroName next = {.word = word, .capacity = sizeof(word) - 1, .ascii = true, .lookahead_only = true};
    bool newline = false;
    return skip_cpp_trivia(lexer, &newline, &scanner->directives, NULL) && !newline &&
        scan_macro_name_rest(lexer, &next, false) && next.ascii && strcmp(word, "namespace") == 0;
}

// code-gauge-allow functionCognitiveComplexity -- External-token validity selects one preprocessor lexing mode and preserves its token range.
// code-gauge-allow functionNcss -- External-token validity selects one preprocessor lexing mode and preserves its token range.
static bool scan_preproc_tokens(EmptyDirectives *state, TSLexer *lexer, const bool *valid_symbols) {
    bool directive_text = !valid_symbols[PREPROC_ARG] && valid_symbols[PREPROC_DIRECTIVE_ARG];
    PreprocArgumentMode argument_mode = preproc_argument_mode(
        valid_symbols[PREPROC_ARG], valid_symbols[PREPROC_DIRECTIVE_ARG], valid_symbols[PREPROC_LPAREN]);
    TSSymbol argument_symbol = directive_text ? PREPROC_DIRECTIVE_ARG : PREPROC_ARG;
    bool argument_valid = valid_symbols[PREPROC_ARG] || directive_text;
    while (valid_symbols[PREPROC_LPAREN] && lexer->lookahead == '\\') {
        lexer->advance(lexer, true);
        if (!scan_preproc_newline(lexer, true)) return false;
    }
    if (valid_symbols[PREPROC_LPAREN] && lexer->lookahead == '(') {
        lexer->advance(lexer, false);
        lexer->mark_end(lexer);
        lexer->result_symbol = PREPROC_LPAREN;
        return true;
    }
    if (valid_symbols[PREPROC_NEWLINE]) {
        for (;;) {
            while (pragma_space(lexer->lookahead) && lexer->lookahead != '\n' && lexer->lookahead != '\r') {
                lexer->advance(lexer, true);
            }
            if (lexer->lookahead != '\\') break;
            lexer->advance(lexer, false);
            lexer->mark_end(lexer);
            if (!scan_preproc_newline(lexer, true)) {
                lexer->result_symbol = argument_symbol;
                return argument_valid && scan_preproc_arg(lexer, true, argument_mode);
            }
        }
        if (pragma_eof(lexer) || scan_preproc_newline(lexer, false)) {
            lexer->mark_end(lexer);
            lexer->result_symbol = PREPROC_NEWLINE;
            return true;
        }
    }
    if (argument_valid) {
        lexer->result_symbol = argument_symbol;
        return scan_preproc_arg(lexer, false, argument_mode);
    }
    lexer->result_symbol = PRAGMA_OPERATOR;
    return valid_symbols[PRAGMA_OPERATOR] && empty_directives_pragma_possible(state) &&
        scan_pragma_with(lexer, &(PragmaTrivia){empty_directives_skip, state});
}

static bool scan_cpp_hash_directive(Scanner *scanner, TSLexer *lexer, const bool *valid_symbols, const TSLexerCheckpoint *header_end, bool error_recovery) {
    EmptyDirectives *state = &scanner->directives;
    bool at_start = empty_directives_at_start(state, lexer);
    if (!at_start && !error_recovery) return false;
    CppDirectiveWord directive = {0};
    if (!scan_cpp_directive_word(lexer, &directive)) return false;
    if (!at_start || (!directive.starts_with_ucn && !empty_directives_has_keyword_end(state, directive.keyword_end))) {
        if (!error_recovery) return false;
        lexer->result_symbol = GNU_RAW_STRING_BODY;
        return true;
    }
    TSLexerCheckpoint end;
    lexer->get_mark_end_checkpoint(lexer, &end);
    if (header_end && ends_conditional_arm(directive.keyword)) {
        lexer->mark_end_at(lexer, header_end);
        lexer->result_symbol = GUARDED_ARM_END;
        return true;
    }
    CppHashContext ctx = {scanner, lexer, valid_symbols, &end, error_recovery};
    return scan_cpp_active_directive(&ctx, &directive);
}

// Looks past the comments after a statement header, so that they stay outside the statement.
static bool scan_guarded_arm_end(Scanner *scanner, TSLexer *lexer, const TSLexerCheckpoint *header_end) {
    const uint8_t valid = 1 << 2;
    MacroLineMiss *miss = &scanner->macro_line_miss;
    TSLexerPosition start, end;
    lexer->get_position(lexer, &start);
    if (miss->valid == valid && miss->start <= start.bytes && start.bytes <= miss->end) return false;
    bool newline = false;
    CppDirectiveWord directive = {0};
    if (!skip_cpp_trivia(lexer, &newline, &scanner->directives, NULL)) return false;
    lexer->get_position(lexer, &end);
    if (lexer->lookahead != '#' || !empty_directives_at_start(&scanner->directives, lexer) ||
        !scan_cpp_directive_word(lexer, &directive) || !ends_conditional_arm(directive.keyword)) {
        *miss = (MacroLineMiss){.start = start.bytes, .end = end.bytes, .valid = valid};
        return false;
    }
    lexer->mark_end_at(lexer, header_end);
    lexer->result_symbol = GUARDED_ARM_END;
    return true;
}

static bool ends_conditional_arm(const char *word) {
    return strncmp(word, "el", 2) == 0 || strcmp(word, "endif") == 0;
}

static bool scan_cpp_active_directive(const CppHashContext *ctx, const CppDirectiveWord *directive) {
    const char *word = directive->keyword;
    if (strcmp(word, "ifdef") == 0 || strcmp(word, "ifndef") == 0) {
        return scan_cpp_ifdef_directive(ctx, directive, word[2] == 'd');
    }
    if (strcmp(word, "elifdef") == 0 || strcmp(word, "elifndef") == 0) {
        if (!check_cpp_ifdef_line(&ctx->scanner->directives, ctx->lexer, directive, ctx->end)) {
            return reject_cpp_directive(ctx);
        }
    } else if (strcmp(word, "else") == 0 || strcmp(word, "endif") == 0) {
        if (!check_cpp_empty_tail_line(&ctx->scanner->directives, ctx->lexer, directive, ctx->end)) {
            return reject_cpp_directive(ctx);
        }
    }
    return empty_directives_select_symbol(word, &directive_symbols, ctx->valid_symbols, &ctx->lexer->result_symbol);
}

static bool scan_cpp_ifdef_directive(const CppHashContext *ctx, const CppDirectiveWord *directive, bool ifdef) {
    if (directive->unmatched_backslash) return reject_cpp_directive(ctx);
    int peeked = peek_cpp_ifdef_header(ctx->lexer);
    if (peeked < 0) return reject_cpp_directive(ctx);
    bool at_line_end = peeked == 0;
    bool had_pragma = false;
    if (at_line_end && !scan_cpp_ifdef_header(&ctx->scanner->directives, ctx->lexer, &had_pragma)) {
        ctx->lexer->mark_end_at(ctx->lexer, ctx->end);
        return reject_cpp_directive(ctx);
    }
    if (!ctx->error_recovery && !had_pragma &&
        scan_cpp_conditional_marker(ctx, ifdef, at_line_end)) {
        return true;
    }
    if (at_line_end) ctx->lexer->mark_end_at(ctx->lexer, ctx->end);
    return empty_directives_select_symbol(directive->keyword, &directive_symbols, ctx->valid_symbols, &ctx->lexer->result_symbol);
}

static bool reject_cpp_directive(const CppHashContext *ctx) {
    if (!ctx->error_recovery) return false;
    ctx->lexer->result_symbol = GNU_RAW_STRING_BODY;
    return true;
}

static bool check_cpp_ifdef_line(EmptyDirectives *state, TSLexer *lexer, const CppDirectiveWord *directive, const TSLexerCheckpoint *end) {
    if (directive->unmatched_backslash) return false;
    int peeked = peek_cpp_ifdef_header(lexer);
    if (peeked != 0) return peeked > 0;
    bool valid = scan_cpp_ifdef_header(state, lexer, &(bool){false});
    lexer->mark_end_at(lexer, end);
    return valid;
}

static bool check_cpp_empty_tail_line(EmptyDirectives *state, TSLexer *lexer, const CppDirectiveWord *directive, const TSLexerCheckpoint *end) {
    if (directive->unmatched_backslash) return false;
    int peeked = peek_cpp_directive_line_end(lexer);
    if (peeked != 0) return peeked > 0;
    bool valid = scan_cpp_directive_line_end(state, lexer, &(bool){false});
    lexer->mark_end_at(lexer, end);
    return valid;
}

static bool scan_cpp_conditional_marker(const CppHashContext *ctx, bool ifdef, bool at_line_end) {
    const bool *valid_symbols = ctx->valid_symbols;
    if (!valid_symbols[LEADING_CONDITIONAL_MARKER_IFDEF] && !valid_symbols[LEADING_CONDITIONAL_MARKER_IFNDEF] &&
        !valid_symbols[CONDITIONAL_MARKER_IFDEF] && !valid_symbols[CONDITIONAL_MARKER_IFNDEF]) {
        return false;
    }
    const ConditionalMacroSymbols symbols = {
        .ifdef = CONDITIONAL_MARKER_IFDEF, .ifndef = CONDITIONAL_MARKER_IFNDEF,
        .leading_ifdef = LEADING_CONDITIONAL_MARKER_IFDEF, .leading_ifndef = LEADING_CONDITIONAL_MARKER_IFNDEF,
        .reserved_words = reserved_words, .reserved_word_count = RESERVED_WORD_COUNT,
        .skip_empty = empty_directives_skip, .empty_context = &ctx->scanner->directives,
    };
    bool matched = at_line_end
        ? scan_conditional_macro_at_line_end(ctx->lexer, ifdef, &symbols, valid_symbols)
        : scan_conditional_macro_after_keyword(ctx->lexer, ifdef, &symbols, valid_symbols);
    ctx->lexer->mark_end_at(ctx->lexer, ctx->end);
    return matched;
}

static bool scan_conditional_macro_at_line_end(TSLexer *lexer, bool ifdef, const ConditionalMacroSymbols *symbols, const bool *valid_symbols) {
    TSSymbol leading_symbol = ifdef ? symbols->leading_ifdef : symbols->leading_ifndef;
    TSSymbol generic_symbol = ifdef ? symbols->ifdef : symbols->ifndef;
    if (!valid_symbols[leading_symbol] && !valid_symbols[generic_symbol]) return false;
    bool escaped = false;
    bool qualifier = false;
    if (!conditional_macro_next_line(lexer, symbols, &escaped) ||
        !conditional_macro_marker_line(lexer, symbols, &escaped, &qualifier) || !conditional_macro_closing(lexer) ||
        !conditional_macro_skip_lines(lexer, symbols, &escaped) || pragma_eof(lexer) || lexer->lookahead == '#') {
        return false;
    }
    if (valid_symbols[leading_symbol] && conditional_macro_type_prefix(lexer, symbols, escaped, qualifier)) {
        lexer->result_symbol = leading_symbol;
        return true;
    }
    lexer->result_symbol = generic_symbol;
    return valid_symbols[generic_symbol];
}

static bool is_cpp_space(int32_t c) {
    return c == ' ' || (uint32_t)(c - '\t') <= '\r' - '\t';
}

static bool scan_template_close(Scanner *scanner, TSLexer *lexer, const bool *valid_symbols, bool pending_close) {
    if (lexer->lookahead != '>') return false;
    if (pending_close) {
        advance(lexer);
        lexer->mark_end(lexer);
        lexer->result_symbol = valid_symbols[TEMPLATE_CLOSE] ? TEMPLATE_CLOSE : SPLIT_TEMPLATE_CLOSE;
        return true;
    }
    if (!valid_symbols[TEMPLATE_CLOSE]) return false;
    advance(lexer);
    lexer->mark_end(lexer);
    bool splice_lookahead = skip_template_splices(lexer, false);
    // [temp.names] splits >>, but [lex.pptoken] keeps >= and >>= intact.
    // The second half of >> must survive even when the next preprocessing token is >=.
    bool split = splice_lookahead && lexer->lookahead == '>';
    if (split) {
        advance(lexer);
        splice_lookahead = skip_template_splices(lexer, false);
    }
    if (splice_lookahead && lexer->lookahead == '=') return false;
    scanner->pending_template_close = split;
    lexer->result_symbol = TEMPLATE_CLOSE;
    return true;
}

static bool skip_template_splices(TSLexer *lexer, bool skip) {
    while (lexer->lookahead == '\\') {
        lexer->advance(lexer, skip);
        if (!scan_preproc_newline(lexer, skip)) return false;
    }
    return true;
}

static bool scan_declaration_attribute(Scanner *scanner, TSLexer *lexer, const bool *valid_symbols, bool consumed_backslash) {
    if (!starts_macro_scan(lexer->lookahead, consumed_backslash)) return false;
    EmptyDirectives *state = &scanner->directives;
    static const TSSymbol attribute_tokens[] = {
        POST_TYPE_FUNCTION_ATTRIBUTE_SUFFIX, POST_TYPE_FUNCTION_ATTRIBUTE_START,
        TRAILING_MACRO_ATTRIBUTE_NAME, TRAILING_OBJECT_DECLARATION_START,
    };
    const MacroAttributeSymbols symbols = {
        .trivia = {empty_directives_skip, state},
        .pragma = PRAGMA_OPERATOR,
        .object_start = TRAILING_OBJECT_DECLARATION_START,
        .allow_pragma = valid_symbols[PRAGMA_OPERATOR],
        .allow_object_start = valid_symbols[TRAILING_OBJECT_DECLARATION_START],
    };
    if (valid_symbols[FUNCTION_ATTRIBUTE_START])
        return scan_leading_attribute_or_type(lexer, &symbols, valid_symbols[MEMBER_MACRO_TYPE_NAME], consumed_backslash);
    for (unsigned i = 0; i < sizeof(attribute_tokens) / sizeof(attribute_tokens[0]); i++) {
        TSSymbol token = attribute_tokens[i];
        if (!valid_symbols[token]) continue;
        lexer->result_symbol = token;
        return scan_function_attribute_guard_from(lexer, token == POST_TYPE_FUNCTION_ATTRIBUTE_START,
            true, token == TRAILING_MACRO_ATTRIBUTE_NAME, consumed_backslash, &symbols);
    }
    if (consumed_backslash) return false;
    lexer->result_symbol = PRAGMA_OPERATOR;
    return valid_symbols[PRAGMA_OPERATOR] && empty_directives_pragma_possible(state) &&
        scan_pragma_with(lexer, &symbols.trivia);
}

static bool scan_leading_attribute_or_type(TSLexer *lexer, const MacroAttributeSymbols *symbols, bool member, bool consumed_backslash) {
    TSLexerCheckpoint start;
    lexer->get_checkpoint(lexer, &start);
    char word[FUNCTION_MACRO_KEYWORD_MAX_LENGTH + 1] = {0};
    MacroName name = {.word = word, .capacity = sizeof(word) - 1, .ascii = true};
    if (!scan_macro_name_from(lexer, &name, consumed_backslash)) return false;
    bool handled;
    bool accepted = function_macro_first_word(lexer, &name, symbols, &handled);
    if (handled) return accepted;
    if (name.ascii && (function_macro_keyword(word) || strcmp(word, "decltype") == 0 || strcmp(word, "explicit") == 0)) return false;
    const PragmaTrivia *trivia = &symbols->trivia;
    return scan_pragma_spacing_with(lexer, trivia) && lexer->lookahead == '(' && scan_return_macro(lexer, trivia, member, &start);
}

static bool scan_return_macro(TSLexer *lexer, const PragmaTrivia *trivia, bool member, const TSLexerCheckpoint *start) {
    if (!balanced_macro_call(lexer, trivia)) return false;
    ReturnMacro role = classify_return_macro(lexer, trivia, member);
    if (role == RETURN_MACRO_NONE) return false;
    lexer->result_symbol = role == RETURN_MACRO_ATTRIBUTE ? FUNCTION_ATTRIBUTE_START : MEMBER_MACRO_TYPE_NAME;
    if (role == RETURN_MACRO_ATTRIBUTE) lexer->mark_end_at(lexer, start);
    return true;
}

static bool starts_macro_scan(int32_t c, bool consumed_backslash) {
    if (consumed_backslash) return true;
    if (c < 0) return false;
    if (c < 0x80) return c == '\\' || ((preproc_identifier_start_ascii[c / 64] >> (c % 64)) & 1);
    return preproc_identifier_character(c, false);
}

static bool scan_macro_name_rest(TSLexer *lexer, MacroName *name, bool has_name) {
    for (;;) {
        MacroNameCharacter character = scan_macro_name_character(lexer, has_name, name);
        if (character == MACRO_NAME_INVALID) return false;
        if (character == MACRO_NAME_END) return has_name;
        if (character == MACRO_NAME_SPLICE) return has_name && scan_preproc_splices(lexer);
        has_name = true;
        if (!name->lookahead_only) lexer->mark_end(lexer);
    }
}

static inline void reset(Scanner *scanner) {
    scanner->pending_template_close = false;
    scanner->pending_macro_identifiers = 0;
    scanner->null_directive_end = 0;
    scanner->delimiter_length = 0;
}

static inline void advance(TSLexer *lexer) {
    lexer->advance(lexer, false);
}
