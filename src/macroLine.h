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

static bool read_macro_line_follower(EmptyDirectives *directives, TSLexer *lexer, MacroLineFollower *follower);
static bool skip_macro_directive(EmptyDirectives *directives, TSLexer *lexer);
static bool skip_follower_attribute(EmptyDirectives *directives, TSLexer *lexer, int32_t delimiter);
static bool follower_begins_macro_line_item(EmptyDirectives *directives, TSLexer *lexer, const MacroLineFollower *follower, bool in_block);
static bool punctuation_begins_statement(TSLexer *lexer);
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

#endif
