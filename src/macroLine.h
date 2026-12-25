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

static bool scan_bare_macro_line_follower(EmptyDirectives *directives, TSLexer *lexer, const TSLexerPosition *name);
static bool read_macro_line_follower(EmptyDirectives *directives, TSLexer *lexer, MacroLineFollower *follower);
static bool skip_macro_directive(EmptyDirectives *directives, TSLexer *lexer);
static bool skip_follower_attribute(EmptyDirectives *directives, TSLexer *lexer, int32_t delimiter);
static bool follower_begins_macro_line_item(EmptyDirectives *directives, TSLexer *lexer, const MacroLineFollower *follower, bool in_block);
static bool punctuation_begins_statement(TSLexer *lexer);
static bool word_begins_macro_line_item(EmptyDirectives *directives, TSLexer *lexer, const AsciiWord *word, int32_t first);
static bool can_begin_declaration(const MacroLineFollower *follower);
static bool declaration_follows(EmptyDirectives *directives, TSLexer *lexer, const AsciiWord *name, bool indented);
static bool begins_with_parameter(EmptyDirectives *directives, TSLexer *lexer);
static bool another_declarator_follows(EmptyDirectives *directives, TSLexer *lexer, bool in_arguments);

static bool scan_bare_macro_line_follower(EmptyDirectives *directives, TSLexer *lexer, const TSLexerPosition *name) {
    TSLexerPosition position;
    lexer->get_position(lexer, &position);
    // No declaration is split over more than a line break, while a statement often follows a macro after an empty line.
    bool next_line = position.row == name->row + 1;
    bool indented = position.column > name->column;
    if (next_line && indented && lexer->lookahead == '*') return false;
    MacroLineFollower follower = {0};
    return read_macro_line_follower(directives, lexer, &follower) && follower_begins_macro_line_item(directives, lexer, &follower, true) &&
        !(next_line && can_begin_declaration(&follower) &&
          (follower.word.ends_in_declaration_marker || declaration_follows(directives, lexer, &follower.word, indented)));
}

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

static bool can_begin_declaration(const MacroLineFollower *follower) {
    return follower->name && !annotation_follower_rejected(follower->word.start);
}

// After the first word on the line below a bare macro-like name: whether they are a declaration split after its type, as
// in `D3D12_RESOURCE_REQUIREMENTS` / `requirements = {};`, or a prototype split after a specifier, rather than a macro
// and a statement. Only the indentation tells `DWORD` / `  style = value;` from `LOCK` / `style = value;`.
static bool declaration_follows(EmptyDirectives *directives, TSLexer *lexer, const AsciiWord *name, bool indented) {
    const PragmaTrivia trivia = {empty_directives_skip, directives};
    bool newline = false;
    if (!skip_cpp_trivia(lexer, &newline, directives, NULL)) return false;
    if (preproc_word(lexer->lookahead, false)) {
        // The limit keeps a file of nothing but names linear.
        for (unsigned words = 0; words < 3 && preproc_word(lexer->lookahead, false); words++) {
            AsciiWord word = {0};
            if (!scan_ascii_word(lexer, &word) || !skip_cpp_trivia(lexer, &newline, directives, NULL)) return false;
        }
        return lexer->lookahead == '(' && begins_with_parameter(directives, lexer);
    }
    if (function_macro_keyword(name->start)) return false;
    while (lexer->lookahead == '[') {
        if (!function_macro_modifier_balanced(lexer, '[', ']', &trivia) ||
            !skip_cpp_trivia(lexer, &newline, directives, NULL)) return false;
    }
    if (lexer->lookahead == '(') return name->lower &&
        (begins_with_parameter(directives, lexer) || another_declarator_follows(directives, lexer, true));
    if (lexer->lookahead == ';' || lexer->lookahead == '{') return true;
    if (indented && lexer->lookahead == ',') return true;
    if (lexer->lookahead != '=') return false;
    lexer->advance(lexer, false);
    if (indented) return lexer->lookahead != '=';
    return skip_cpp_trivia(lexer, &newline, directives, NULL) &&
        (lexer->lookahead == '{' || another_declarator_follows(directives, lexer, false));
}

// Whether a parenthesis opens a parameter list, as in `(HWND window)` or `(void)`. `(a * b)` counts as an argument.
static bool begins_with_parameter(EmptyDirectives *directives, TSLexer *lexer) {
    AsciiWord word = {0};
    bool newline = false;
    lexer->advance(lexer, false);
    if (!skip_cpp_trivia(lexer, &newline, directives, NULL) || !preproc_word(lexer->lookahead, false) ||
        !scan_ascii_word(lexer, &word) || annotation_follower_rejected(word.start)) return false;
    if (!skip_cpp_trivia(lexer, &newline, directives, NULL)) return false;
    if (lexer->lookahead == '(' || lexer->lookahead == '{') return false;
    if (function_macro_keyword(word.start)) return true;
    AsciiWord next = {0};
    return preproc_word(lexer->lookahead, false) && scan_ascii_word(lexer, &next) && !annotation_follower_rejected(next.start);
}

// From within an initializer or its parentheses: whether it ends before a further declarator, as in `= f(a), other = 2;`.
// Stops at `<`, because a comma may then separate template arguments, and at braces, because the macro lines in nested
// blocks would each scan the rest again.
static bool another_declarator_follows(EmptyDirectives *directives, TSLexer *lexer, bool in_arguments) {
    bool newline = false;
    unsigned depth = in_arguments;
    while (skip_cpp_trivia(lexer, &newline, directives, NULL) && !at_eof(lexer)) {
        int32_t c = lexer->lookahead;
        if (c == ';' || c == '{' || c == '}' || c == '<' || c == '"' || c == '\'' || c == '#' || (c == ')' && !depth)) return false;
        lexer->advance(lexer, false);
        if (c == '(') depth++;
        if (c == ')') depth--;
        if (c != ',' || depth) continue;
        AsciiWord name = {0};
        if (!skip_cpp_trivia(lexer, &newline, directives, NULL) || !preproc_word(lexer->lookahead, false) ||
            !scan_ascii_word(lexer, &name) || !skip_cpp_trivia(lexer, &newline, directives, NULL)) return false;
        c = lexer->lookahead;
        return c == '=' || c == '(' || c == '[' || c == ',' || c == ';';
    }
    return false;
}

#endif
