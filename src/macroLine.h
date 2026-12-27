#ifndef TREE_SITTER_CPP_MACRO_LINE_H_
#define TREE_SITTER_CPP_MACRO_LINE_H_

#include "asciiWord.h"
#include "cppTrivia.h"
#include "functionMacro.h"

typedef struct {
    AsciiWord word;
    int32_t first;
    bool attributed;
    bool name;
} MacroLineFollower;

typedef enum { RETURN_MACRO_NONE, RETURN_MACRO_ATTRIBUTE, RETURN_MACRO_TYPE } ReturnMacro;

static bool might_start_declarator_macro(TSLexer *lexer) {
    if ((uint32_t)(lexer->lookahead - 'a') >= 26) return true;
    uint32_t count, size;
    const unsigned char *units = lexer->peek_units(lexer, &count, &size);
    if (size != 1) return true;
    uint32_t i = 0;
    while (i < count && ascii_identifier_unit(units[i], true)) i++;
    while (i < count && peek_ascii_space(units[i])) i++;
    if (i == count) return true;
    unsigned char next = units[i];
    return next >= 0x80 || next == '(' || next == '/' || next == '\\' || next == '#';
}

static bool scan_return_word(TSLexer *lexer, EmptyDirectives *directives, AsciiWord *word, bool *newline);
static bool return_specifier(const AsciiWord *word);
static bool follows_return_type(TSLexer *lexer, const PragmaTrivia *trivia);
static bool declarator_punctuation(int32_t c);
static bool balanced_macro_call(TSLexer *lexer, const PragmaTrivia *trivia);

static bool scan_past_macro_arguments(TSLexer *lexer, EmptyDirectives *directives, bool *line_end) {
    *line_end = false;
    return lexer->lookahead == '(' && balanced_macro_call(lexer, &(PragmaTrivia){empty_directives_skip, directives}) &&
        skip_cpp_trivia(lexer, line_end, directives, NULL);
}

static ReturnMacro classify_return_macro(TSLexer *lexer, const PragmaTrivia *trivia, bool member) {
    bool newline = false;
    AsciiWord word = {0};
    ReturnMacro fallback = RETURN_MACRO_NONE;
    while (scan_return_word(lexer, trivia->empty_context, &word, &newline)) {
        if (ascii_word_is(&word, "operator")) break;
        if (return_specifier(&word)) return RETURN_MACRO_ATTRIBUTE;
        if (lexer->lookahead != '(') {
            if (follows_return_type(lexer, trivia)) return RETURN_MACRO_ATTRIBUTE;
            break;
        }
        if (member && !newline) fallback = RETURN_MACRO_TYPE;
        if (!balanced_macro_call(lexer, trivia)) break;
    }
    return fallback;
}

static bool scan_return_word(TSLexer *lexer, EmptyDirectives *directives, AsciiWord *word, bool *newline) {
    if (!skip_cpp_trivia(lexer, newline, directives, NULL)) return false;
    do {
        if (lexer->lookahead == ':') {
            lexer->advance(lexer, false);
            if (lexer->lookahead != ':') return false;
            lexer->advance(lexer, false);
            if (!skip_cpp_trivia(lexer, newline, directives, NULL)) return false;
        }
        *word = (AsciiWord){0};
        if (!scan_ascii_word(lexer, word) || !word->length || !skip_cpp_trivia(lexer, newline, directives, NULL)) return false;
    } while (lexer->lookahead == ':' || ascii_word_is(word, "const") || ascii_word_is(word, "volatile"));
    return !signature_suffix_word(word);
}

static bool return_specifier(const AsciiWord *word) {
    return ascii_word_is(word, "decltype") || (ASCII_WORD_IN(word, function_macro_keywords) && !macro_follower_word(word));
}

// A further annotation can start on the next line. Only split at a declaration
// specifier, possibly preceded by macro names on the same line.
static bool starts_prefixed_declaration(TSLexer *lexer, EmptyDirectives *directives) {
    for (;;) {
        AsciiWord word = {0};
        if (!scan_ascii_word(lexer, &word) || !word.length || macro_follower_word(&word)) return false;
        if (return_specifier(&word)) return true;
        bool newline = false;
        if (!skip_cpp_trivia(lexer, &newline, directives, NULL) || newline) return false;
    }
}

static bool follows_return_type(TSLexer *lexer, const PragmaTrivia *trivia) {
    int32_t c = lexer->lookahead;
    if (!preproc_identifier_character(c, false)) return declarator_punctuation(c);
    AsciiWord name = {0};
    bool newline = false;
    if (!scan_return_word(lexer, trivia->empty_context, &name, &newline)) return false;
    if (ascii_word_is(&name, "operator")) return true;
    c = lexer->lookahead;
    if (c != '(') return preproc_identifier_character(c, false) || declarator_punctuation(c);
    if (!name.lower || !balanced_macro_call(lexer, trivia)) return false;
    newline = false;
    if (!skip_cpp_trivia(lexer, &newline, trivia->empty_context, NULL)) return false;
    if (!newline || !preproc_identifier_character(lexer->lookahead, false)) return true;
    AsciiWord suffix = {0};
    return scan_ascii_word(lexer, &suffix) && skip_cpp_trivia(lexer, &newline, trivia->empty_context, NULL) &&
        (signature_suffix_word(&suffix) || !preproc_identifier_character(lexer->lookahead, false));
}

static bool declarator_punctuation(int32_t c) {
    return c == '*' || c == '&' || c == '[';
}

static bool read_macro_line_follower(EmptyDirectives *directives, TSLexer *lexer, MacroLineFollower *follower);
static bool skip_macro_directive(EmptyDirectives *directives, TSLexer *lexer);
static bool skip_follower_attribute(EmptyDirectives *directives, TSLexer *lexer, int32_t delimiter);
static bool follower_begins_macro_line_item(EmptyDirectives *directives, TSLexer *lexer, const MacroLineFollower *follower, bool in_block);
static bool punctuation_begins_statement(TSLexer *lexer);
static bool statement_follows_macro_name(EmptyDirectives *directives, TSLexer *lexer);
static bool operand_begins_expression(EmptyDirectives *directives, TSLexer *lexer);
static bool initializes_declarator(EmptyDirectives *directives, TSLexer *lexer);
static bool word_begins_macro_line_item(EmptyDirectives *directives, TSLexer *lexer, const AsciiWord *word, int32_t first);

static bool read_macro_line_follower(EmptyDirectives *directives, TSLexer *lexer, MacroLineFollower *follower) {
    for (;;) {
        while (lexer->lookahead == '#')
            if (!skip_macro_directive(directives, lexer)) return false;
        follower->first = lexer->lookahead;
        follower->word = (AsciiWord){0};
        follower->name = preproc_word(follower->first, false) && scan_ascii_word(lexer, &follower->word);
        bool bracket = follower->first == '[';
        if (!bracket && !ascii_word_is(&follower->word, "__attribute__") && !ascii_word_is(&follower->word, "__declspec")) return true;
        if (!skip_follower_attribute(directives, lexer, bracket ? '[' : '(')) return false;
        follower->attributed = true;
    }
}

static bool skip_macro_directive(EmptyDirectives *directives, TSLexer *lexer) {
    TSLexerCheckpoint name_end;
    lexer->get_mark_end_checkpoint(lexer, &name_end);
    bool consumed = scan_preproc_arg(lexer, false, PREPROC_ARGUMENT_PRAGMA);
    lexer->mark_end_at(lexer, &name_end);
    bool newline = false;
    return consumed && skip_cpp_trivia(lexer, &newline, directives, NULL);
}

static bool skip_follower_attribute(EmptyDirectives *directives, TSLexer *lexer, int32_t delimiter) {
    const PragmaTrivia trivia = {empty_directives_skip, directives};
    bool newline = false;
    return skip_cpp_trivia(lexer, &newline, directives, NULL) && lexer->lookahead == delimiter &&
        function_macro_modifier_balanced(lexer, delimiter, delimiter == '[' ? ']' : ')', &trivia) &&
        skip_cpp_trivia(lexer, &newline, directives, NULL);
}

static bool follower_begins_macro_line_item(EmptyDirectives *directives, TSLexer *lexer, const MacroLineFollower *follower, bool in_block) {
    if (follower->first == '}' || (!follower->name && at_eof(lexer))) return true;
    if (!follower->name) return in_block && punctuation_begins_statement(lexer);
    return in_block ? !continues_macro_call(&follower->word)
                    : word_begins_macro_line_item(directives, lexer, &follower->word, follower->first);
}

// Leaves out `(`, `&` and `-`, which continue a call split over lines, but takes `*`: the product of a macro call is
// never a statement of its own.
static bool punctuation_begins_statement(TSLexer *lexer) {
    int32_t c = lexer->lookahead;
    if (c == '*') return true;
    if (c != '+' && c != '-' && c != ':' && c != '(') return false;
    lexer->advance(lexer, false);
    // `CHECK(p)` / `(*p).run();`, unlike a call split before its arguments.
    if (c == '(') return lexer->lookahead == '*';
    return lexer->lookahead == c;
}

static bool word_begins_macro_line_item(EmptyDirectives *directives, TSLexer *lexer, const AsciiWord *word, int32_t first) {
    if (word->lower) return first != '_' && !signature_suffix_word(word);
    bool newline = false;
    if (!skip_cpp_trivia(lexer, &newline, directives, NULL)) return false;
    if (lexer->lookahead == '(') return true;
    AsciiWord declarator = {0};
    return !newline && scan_ascii_word(lexer, &declarator) && declarator.lower && !signature_suffix_word(&declarator);
}

/// Whether what follows a macro name alone on its line is no declaration, whose type or specifier the macro could be, as in
/// `LOCAL_CONSTEXPR` before `bool found = true;`.
static bool statement_follows_macro_name(EmptyDirectives *directives, TSLexer *lexer) {
    static const char *const statement_words[] = {"break", "case", "co_await", "co_return", "co_yield",
        "const_cast", "continue", "default", "delete", "do", "dynamic_cast", "for", "goto", "if", "reinterpret_cast", "return",
        "static_cast", "switch", "throw", "try", "using", "while"};
    static const char *const type_words[] = {"__typeof__", "alignas", "decltype", "typeof"};
    // A specifier cannot reach into a conditional group.
    if (lexer->lookahead == '#') return true;
    MacroLineFollower follower = {0};
    if (!read_macro_line_follower(directives, lexer, &follower) || follower.attributed) return false;
    if (!follower.name) return follower.first == '}' || at_eof(lexer) || (follower.first != '*' && punctuation_begins_statement(lexer));
    if (ASCII_WORD_IN(&follower.word, statement_words)) return true;
    if (ASCII_WORD_IN(&follower.word, type_words)) return false;
    if (follower.word.lower || !follower.word.upper) return operand_begins_expression(directives, lexer);
    bool newline = false;
    return skip_cpp_trivia(lexer, &newline, directives, NULL) && (newline || operand_begins_expression(directives, lexer));
}

/// Looks past the rest of a qualified name for an operator that no declaration has after its type.
static bool operand_begins_expression(EmptyDirectives *directives, TSLexer *lexer) {
    bool qualified = false;
    for (;;) {
        bool newline = false;
        AsciiWord word = {0};
        if (!skip_cpp_trivia(lexer, &newline, directives, NULL)) return false;
        if (lexer->lookahead != ':') break;
        lexer->advance(lexer, false);
        if (lexer->lookahead != ':') return false;
        lexer->advance(lexer, false);
        if (!skip_cpp_trivia(lexer, &newline, directives, NULL) || !scan_ascii_word(lexer, &word)) return false;
        qualified = true;
    }
    int32_t c = lexer->lookahead;
    if (!qualified && (c == '=' || c == '[')) return !initializes_declarator(directives, lexer);
    if (c == '<' || c == '&' || c == '*') {
        lexer->advance(lexer, false);
        return lexer->lookahead == '=' || (c == '<' && lexer->lookahead == '<');
    }
    switch (c) {
        case '(': case '[': case '=': case '.': case '-': case '+': case '%': case '|': case '^': return true;
        default: return false;
    }
}

/// Whether the rest of `limits[2] = {};` or `limits = {};` shows that a type stands on the line above, as clang-format breaks
/// a long one. Reads subscripts only to the end of the line, so that repeated unclosed ones take linear time.
static bool initializes_declarator(EmptyDirectives *directives, TSLexer *lexer) {
    bool newline = false;
    bool array = lexer->lookahead == '[';
    while (lexer->lookahead == '[') {
        unsigned depth = 0;
        do {
            if (at_eof(lexer) || lexer->lookahead == '\n' || lexer->lookahead == '\r') return false;
            if (lexer->lookahead == '[') depth++;
            if (lexer->lookahead == ']') depth--;
            lexer->advance(lexer, false);
        } while (depth);
        if (!skip_cpp_trivia(lexer, &newline, directives, NULL)) return false;
    }
    if (array && lexer->lookahead == ';') return true;
    if (lexer->lookahead != '=') return false;
    lexer->advance(lexer, false);
    return skip_cpp_trivia(lexer, &newline, directives, NULL) && lexer->lookahead == '{';
}

#endif
