#ifndef TREE_SITTER_CPP_ANNOTATION_WORD_H_
#define TREE_SITTER_CPP_ANNOTATION_WORD_H_

#include "tree_sitter/parser.h"
#include "pragma.h"
#include "functionMacro.h"
#include "emptyDirectives.h"
#include "cppTrivia.h"
#include "qualifiedConstructor.h"
#include "unbalancedGroups.h"

#include <stdbool.h>
#include <stdint.h>
#include <string.h>

typedef enum { ANNOTATION_REJECT, ANNOTATION_TYPE, ANNOTATION_MODIFIER, ANNOTATION_POSSIBLE_TYPE, ANNOTATION_QUALIFIER, ANNOTATION_ATTRIBUTE } AnnotationWord;
/// How a name after an annotation shows that a declaration follows: any name may be the declarator itself
/// (`FOLLOWER_FINAL_NAME`); or, for the words on one line after a comment, only a name followed by another declaration
/// word is (`FOLLOWER_LINE_TYPE`).
typedef enum { FOLLOWER_FINAL_NAME, FOLLOWER_LINE_TYPE } AnnotationFollowerRule;
static int32_t skip_annotation_space(TSLexer *lexer, EmptyDirectives *directives, bool multiline);
static AnnotationWord classify_annotation_follower(TSLexer *lexer, const PragmaTrivia *trivia, bool attribute, bool conventional, AnnotationFollowerRule rule);
static AnnotationWord classify_annotation_bare(TSLexer *lexer, const PragmaTrivia *trivia, bool attribute, bool conventional, AnnotationFollowerRule rule);
static AnnotationWord classify_line_name_follower(TSLexer *lexer, const PragmaTrivia *trivia, bool conventional);
static AnnotationWord scan_line_scope(TSLexer *lexer);
static bool scan_annotation_name(TSLexer *lexer, MacroName *name, bool *conventional);
static AnnotationWord scan_annotation_follower(TSLexer *lexer, const PragmaTrivia *trivia, AnnotationFollowerRule rule, bool preceding_name);
static AnnotationWord scan_annotation_word(TSLexer *lexer, const PragmaTrivia *trivia, AnnotationFollowerRule rule);
static bool cpp_annotation_operator(const char *word);
static bool cpp_annotation_non_type_word(const char *word);
static AnnotationWord scan_conversion_operator_type(TSLexer *lexer, const PragmaTrivia *trivia);
static bool scan_operator_keyword(TSLexer *lexer);
static bool cpp_annotation_tag_word(const char *word);
static AnnotationWord scan_tag_declarator(TSLexer *lexer, const PragmaTrivia *trivia);
static bool skip_tag_head_part(TSLexer *lexer, const PragmaTrivia *trivia, unsigned *names);
static bool skip_tag_base_clause(TSLexer *lexer, unsigned *names, UnbalancedGroups *groups);
static bool skip_tag_name(TSLexer *lexer, bool consumed_backslash, unsigned *names);
static AnnotationWord scan_tag_body_end(TSLexer *lexer, const PragmaTrivia *trivia);
static bool skip_tag_group(TSLexer *lexer, const PragmaTrivia *trivia, int32_t open, int32_t close);
static bool skip_gnu_attribute(TSLexer *lexer, const PragmaTrivia *trivia);
static bool skip_bracket_attribute(TSLexer *lexer, const PragmaTrivia *trivia);
static bool macro_call_ends_declarator(TSLexer *lexer, const PragmaTrivia *trivia, const MacroName *name, bool conventional);
typedef enum { DECLARATOR_TAIL_OTHER, DECLARATOR_TAIL_CONTINUES, DECLARATOR_TAIL_ENDS } DeclaratorTailWord;
static bool declarator_tail_follows(TSLexer *lexer, const PragmaTrivia *trivia);
static DeclaratorTailWord declarator_tail_word(TSLexer *lexer);
static AnnotationWord scan_qualifier_argument(TSLexer *lexer, const PragmaTrivia *trivia, const char *word);

// code-gauge-allow functionCognitiveComplexity -- One flat check per character that can follow an annotation.
static AnnotationWord scan_annotation_follower(TSLexer *lexer, const PragmaTrivia *trivia, AnnotationFollowerRule rule, bool preceding_name) {
    if (lexer->lookahead == ':' && rule == FOLLOWER_LINE_TYPE) return scan_line_scope(lexer);
    if (lexer->lookahead == ':') {
        lexer->advance(lexer, false);
        return lexer->lookahead == ':' ? ANNOTATION_TYPE : ANNOTATION_REJECT;
    }
    int32_t c = lexer->lookahead;
    if (c == '~' && rule == FOLLOWER_FINAL_NAME) return ANNOTATION_TYPE;
    if (c == '[') {
        if (skip_bracket_attribute(lexer, trivia)) return ANNOTATION_ATTRIBUTE;
        return preceding_name ? ANNOTATION_TYPE : ANNOTATION_REJECT;
    }
    if (preceding_name && c == '.') {
        for (unsigned i = 0; i < 3; i++) {
            if (lexer->lookahead != '.') return ANNOTATION_REJECT;
            lexer->advance(lexer, false);
        }
        if (!scan_pragma_spacing_with(lexer, trivia)) return scan_macro_name_ucn(lexer) ? ANNOTATION_TYPE : ANNOTATION_REJECT;
        int32_t next = lexer->lookahead;
        return next == ')' || next == ',' || next == '\\' || preproc_word(next, false) ? ANNOTATION_TYPE : ANNOTATION_REJECT;
    }
    if (preceding_name && (c == '(' || c == '*' || c == '&')) return ANNOTATION_TYPE;
    return scan_annotation_word(lexer, trivia, rule);
}

static int32_t skip_annotation_space(TSLexer *lexer, EmptyDirectives *directives, bool multiline) {
    do {
        bool line_break = false;
        bool comment_line_break = false;
        int32_t stopped_at = skip_cpp_space(lexer, &line_break, NULL, &comment_line_break);
        if (!multiline && line_break) return -1;
        if (stopped_at) return stopped_at;
    } while (multiline && empty_directives_consume(lexer, directives, false));
    return 0;
}

static bool scan_annotation_name(TSLexer *lexer, MacroName *name, bool *conventional) {
    *conventional = false;
    if (!ascii_identifier_unit((uint32_t)lexer->lookahead, false)) return scan_macro_name_from(lexer, name, false);
    scan_macro_name_start(lexer, name);
    bool upper = false, lower = false;
    do {
        int32_t c = lexer->lookahead;
        upper |= c >= 'A' && c <= 'Z';
        lower |= c >= 'a' && c <= 'z';
        if (name->length < name->capacity) name->word[name->length++] = (char)c;
        else name->ascii = false;
        lexer->advance(lexer, false);
    } while (ascii_identifier_unit((uint32_t)lexer->lookahead, true));
    if (lexer->lookahead == '\\' || (uint32_t)lexer->lookahead >= 128) return scan_macro_name_tail(lexer, name, true);
    *conventional = (upper && !lower) || (name->word[0] == '_' && name->word[1] == '_');
    return true;
}

static bool cpp_annotation_type_word(const char *word) {
    static const char *const words[] = {"__builtin_va_list", "bool", "char16_t", "char32_t", "char8_t", "class", "decltype", "enum", "struct", "typename", "union", "wchar_t"};
    return function_macro_word_in(word, words, sizeof words / sizeof *words);
}

// code-gauge-allow functionCognitiveComplexity -- One ordered check per kind of word, whose order decides the verdict.
static AnnotationWord scan_annotation_word(TSLexer *lexer, const PragmaTrivia *trivia, AnnotationFollowerRule rule) {
    static const char *const qualifiers[] = {"_Atomic", "_Nonnull", "_Noreturn", "__extension__", "__restrict__", "const", "consteval", "constexpr", "constinit", "explicit", "extern", "inline", "mutable", "noreturn", "register", "restrict", "static", "thread_local", "virtual", "volatile"};
    if (!preproc_word(lexer->lookahead, false)) return ANNOTATION_REJECT;
    char word[FUNCTION_MACRO_KEYWORD_MAX_LENGTH + 1] = {0};
    MacroName name = {.word = word, .capacity = sizeof(word) - 1, .ascii = true, .lookahead_only = true, .preserve_end = true};
    bool conventional;
    if (!scan_annotation_name(lexer, &name, &conventional)) return ANNOTATION_REJECT;
    if (!name.ascii && !conventional) return rule == FOLLOWER_FINAL_NAME ? ANNOTATION_TYPE : classify_annotation_follower(lexer, trivia, false, false, rule);
    if (cpp_annotation_operator(word) || cpp_annotation_non_type_word(word)) return ANNOTATION_REJECT;
    if (strcmp(word, "operator") == 0) return scan_conversion_operator_type(lexer, trivia);
    if (function_macro_word_in(word, qualifiers, sizeof qualifiers / sizeof *qualifiers)) return scan_qualifier_argument(lexer, trivia, word);
    if (cpp_annotation_tag_word(word)) return scan_tag_declarator(lexer, trivia);
    bool attribute = strcmp(word, "__attribute__") == 0 || strcmp(word, "__attribute") == 0 ||
        strcmp(word, "alignas") == 0 || strcmp(word, "__declspec") == 0;
    if (attribute) return classify_annotation_follower(lexer, trivia, true, conventional, rule);
    if (function_macro_keyword(word) || cpp_annotation_type_word(word)) return ANNOTATION_TYPE;
    if (rule == FOLLOWER_FINAL_NAME) return macro_call_ends_declarator(lexer, trivia, &name, conventional) ? ANNOTATION_REJECT : ANNOTATION_TYPE;
    return classify_annotation_follower(lexer, trivia, false, conventional, rule);
}

// Keywords that start a statement, an expression or a declaration that takes no leading annotation, so a call before
// them on the same line stays a standalone macro call.
static bool cpp_annotation_non_type_word(const char *word) {
    static const char *const words[] = {"NULL", "_Alignof", "_Countof", "_Defer", "_Generic", "_Static_assert", "__alignof", "__alignof__", "__asm", "__asm__", "__builtin_available", "__builtin_va_arg", "__except", "__finally", "__leave", "__try", "_alignof", "alignof", "asm", "break", "case", "catch", "co_await", "co_return", "co_yield", "concept", "const_cast", "continue", "default", "defined", "delete", "do", "dynamic_cast", "else", "export", "false", "for", "friend", "goto", "if", "import", "module", "namespace", "new", "nullptr", "offsetof", "private", "protected", "public", "reinterpret_cast", "return", "sizeof", "static_assert", "static_cast", "switch", "template", "this", "throw", "true", "try", "typedef", "typeid", "using", "va_arg", "while"};
    return function_macro_word_in(word, words, sizeof words / sizeof *words);
}

// `operator` starts a conversion operator, which takes a leading annotation, only when a type name follows it.
static AnnotationWord scan_conversion_operator_type(TSLexer *lexer, const PragmaTrivia *trivia) {
    while (pragma_space(lexer->lookahead)) lexer->advance(lexer, false);
    if (lexer->lookahead == '/' && !scan_pragma_spacing_with(lexer, trivia)) return ANNOTATION_REJECT;
    int32_t c = lexer->lookahead;
    if (c == ':') {
        lexer->advance(lexer, false);
        return lexer->lookahead == ':' ? ANNOTATION_TYPE : ANNOTATION_REJECT;
    }
    if (c == '\\' || (uint32_t)c >= 0x80) return preproc_word(c, false) || c == '\\' ? ANNOTATION_TYPE : ANNOTATION_REJECT;
    return ascii_identifier_unit((uint32_t)c, false) && !scan_operator_keyword(lexer) ? ANNOTATION_TYPE : ANNOTATION_REJECT;
}

// Reads the identifier at the lookahead and returns whether it names an operator, as in `operator new`.
static bool scan_operator_keyword(TSLexer *lexer) {
    static const char *const operator_words[] = {"co_await", "delete", "new"};
    char word[FUNCTION_MACRO_KEYWORD_MAX_LENGTH + 1] = {0};
    unsigned length = 0;
    while (ascii_identifier_unit((uint32_t)lexer->lookahead, true)) {
        if (length < sizeof word - 1) word[length] = (char)lexer->lookahead;
        length++;
        lexer->advance(lexer, false);
    }
    return length < sizeof word && function_macro_word_in(word, operator_words, sizeof operator_words / sizeof *operator_words);
}

// C++20 `explicit(true)` takes a parenthesized condition before the declaration it modifies.
static AnnotationWord scan_qualifier_argument(TSLexer *lexer, const PragmaTrivia *trivia, const char *word) {
    if (strcmp(word, "explicit") != 0 || !scan_pragma_spacing_with(lexer, trivia) || lexer->lookahead != '(') return ANNOTATION_QUALIFIER;
    return skip_tag_group(lexer, trivia, '(', ')') ? ANNOTATION_QUALIFIER : ANNOTATION_REJECT;
}

static bool cpp_annotation_tag_word(const char *word) {
    return strcmp(word, "class") == 0 || strcmp(word, "struct") == 0 || strcmp(word, "union") == 0 || strcmp(word, "enum") == 0;
}

// A class, union, or enum specifier takes a leading annotation only in a declaration with a declarator: `struct S;` and
// `struct S { int x; };` declare no object, so a call before them is a standalone macro call.
static AnnotationWord scan_tag_declarator(TSLexer *lexer, const PragmaTrivia *trivia) {
    unsigned names = 0;
    for (;;) {
        if (!scan_pragma_spacing_with(lexer, trivia)) {
            if (!skip_tag_name(lexer, true, &names)) return ANNOTATION_TYPE;
            continue;
        }
        int32_t c = lexer->lookahead;
        if (c == ';') return names > 1 ? ANNOTATION_TYPE : ANNOTATION_REJECT;
        if (c == '{') return scan_tag_body_end(lexer, trivia);
        if (!skip_tag_head_part(lexer, trivia, &names)) return ANNOTATION_TYPE;
    }
}

// Skips a name, a template argument list, an attribute group, or a base clause before the body of a tag specifier.
static bool skip_tag_head_part(TSLexer *lexer, const PragmaTrivia *trivia, unsigned *names) {
    int32_t c = lexer->lookahead;
    if (c == ':') return skip_tag_base_clause(lexer, names, unbalanced_groups_of(trivia));
    if (c == '<') return skip_template_arguments(lexer, unbalanced_groups_of(trivia));
    if (c == '(') return skip_tag_group(lexer, trivia, '(', ')');
    if (c == '[') return skip_tag_group(lexer, trivia, '[', ']');
    return preproc_word(c, false) && skip_tag_name(lexer, false, names);
}

// Counts a name that can name the tag or a declarator; attribute and class-key words name neither.
static bool skip_tag_name(TSLexer *lexer, bool consumed_backslash, unsigned *names) {
    static const char *const unnamed[] = {"__attribute", "__attribute__", "__declspec", "alignas", "class", "final", "struct"};
    char word[FUNCTION_MACRO_KEYWORD_MAX_LENGTH + 1] = {0};
    MacroName name = {.word = word, .capacity = sizeof(word) - 1, .ascii = true, .lookahead_only = true, .preserve_end = true};
    if (!scan_macro_name_from(lexer, &name, consumed_backslash)) return false;
    *names += !name.ascii || !function_macro_word_in(word, unnamed, sizeof unnamed / sizeof *unnamed);
    return true;
}

// Skips `::` in a qualified name, whose last component alone names the tag, or a base clause up to the body; fails
// for a base clause that runs to the end of the input.
static bool skip_tag_base_clause(TSLexer *lexer, unsigned *names, UnbalancedGroups *groups) {
    uint32_t start = lexer_byte(lexer);
    lexer->advance(lexer, false);
    if (lexer->lookahead == ':') {
        lexer->advance(lexer, false);
        *names -= *names > 0;
        return true;
    }
    if (groups && ((groups->open_base_clause && start + 1 >= groups->open_base_clause) || !unbalanced_read_allowed(groups, start))) return false;
    while (!at_eof(lexer) && lexer->lookahead != '{' && lexer->lookahead != ';') lexer->advance(lexer, false);
    if (groups) unbalanced_read_spend(groups, start, lexer);
    if (groups && at_eof(lexer)) groups->open_base_clause = start + 1;
    return !at_eof(lexer);
}

// After the body, `;` ends a definition without a declarator, also after GNU attributes.
static AnnotationWord scan_tag_body_end(TSLexer *lexer, const PragmaTrivia *trivia) {
    if (!skip_tag_group(lexer, trivia, '{', '}') || !scan_pragma_spacing_with(lexer, trivia)) return ANNOTATION_TYPE;
    for (;;) {
        if (lexer->lookahead != '_') return lexer->lookahead == ';' ? ANNOTATION_REJECT : ANNOTATION_TYPE;
        if (!skip_gnu_attribute(lexer, trivia)) return ANNOTATION_TYPE;
    }
}

static bool skip_gnu_attribute(TSLexer *lexer, const PragmaTrivia *trivia) {
    char word[FUNCTION_MACRO_KEYWORD_MAX_LENGTH + 1] = {0};
    MacroName name = {.word = word, .capacity = sizeof(word) - 1, .ascii = true, .lookahead_only = true, .preserve_end = true};
    if (!scan_macro_name_from(lexer, &name, false) || !name.ascii) return false;
    if (strcmp(word, "__attribute__") != 0 && strcmp(word, "__attribute") != 0) return false;
    return scan_pragma_spacing_with(lexer, trivia) && lexer->lookahead == '(' && skip_tag_group(lexer, trivia, '(', ')') &&
        scan_pragma_spacing_with(lexer, trivia);
}

/// Whether a macro call that ends the declarator follows, as the trailing annotation in
/// `Status f(Edit* e) LOCKS_EXCLUDED(mu);` does, so that the call before it is a declarator, not a leading annotation.
/// A one-letter name may be a class whose constructor the declaration declares, as `S` in `FOO(1) S(int);`.
static bool trailing_macro_call_follows(TSLexer *lexer, const PragmaTrivia *trivia) {
    char word[3] = {0};
    MacroName name = {.word = word, .capacity = sizeof(word) - 1, .ascii = true, .lookahead_only = true, .preserve_end = true};
    bool conventional;
    if (!preproc_word(lexer->lookahead, false) || !scan_annotation_name(lexer, &name, &conventional)) return false;
    return macro_call_ends_declarator(lexer, trivia, &name, conventional);
}

static bool macro_call_ends_declarator(TSLexer *lexer, const PragmaTrivia *trivia, const MacroName *name, bool conventional) {
    if (!conventional || name->length < 2 || !scan_pragma_spacing_with(lexer, trivia) || lexer->lookahead != '(') return false;
    return skip_tag_group(lexer, trivia, '(', ')') && scan_pragma_spacing_with(lexer, trivia) && declarator_tail_follows(lexer, trivia);
}

// Whether only a function declarator's tail can follow: `;`, `{`, `=`, `:`, or a word only such a tail has, after
// any `const`, `volatile`, and further macro-style names or calls, which also start the declarations that stacked
// leading annotations precede (`A(1) B(2) const T x;`).
static bool declarator_tail_follows(TSLexer *lexer, const PragmaTrivia *trivia) {
    for (unsigned words = 0; words < 8; words++) {
        int32_t c = lexer->lookahead;
        if (c == ';' || c == '{' || c == '=' || c == ':') return true;
        if (!preproc_word(c, false)) return false;
        DeclaratorTailWord word = declarator_tail_word(lexer);
        if (word != DECLARATOR_TAIL_CONTINUES) return word == DECLARATOR_TAIL_ENDS;
        if (!scan_pragma_spacing_with(lexer, trivia)) return false;
        if (lexer->lookahead == '(' && (!skip_tag_group(lexer, trivia, '(', ')') || !scan_pragma_spacing_with(lexer, trivia))) return false;
    }
    return false;
}

static DeclaratorTailWord declarator_tail_word(TSLexer *lexer) {
    static const char *const ends[] = {"__attribute", "__attribute__", "final", "noexcept", "override", "requires", "throw", "try"};
    char word[FUNCTION_MACRO_KEYWORD_MAX_LENGTH + 1] = {0};
    MacroName name = {.word = word, .capacity = sizeof(word) - 1, .ascii = true, .lookahead_only = true, .preserve_end = true};
    bool conventional;
    if (!scan_annotation_name(lexer, &name, &conventional)) return DECLARATOR_TAIL_OTHER;
    if (name.ascii && function_macro_word_in(word, ends, sizeof ends / sizeof *ends)) return DECLARATOR_TAIL_ENDS;
    bool qualifier = name.ascii && (strcmp(word, "const") == 0 || strcmp(word, "volatile") == 0);
    return qualifier || (conventional && name.length >= 2) ? DECLARATOR_TAIL_CONTINUES : DECLARATOR_TAIL_OTHER;
}

// Reads `[[...]]` through the unbalanced-group memo and budget, so an unclosed `[[` is read to its end only once.
static bool skip_bracket_attribute(TSLexer *lexer, const PragmaTrivia *trivia) {
    lexer->advance(lexer, false);
    if (!scan_pragma_spacing_with(lexer, trivia) || lexer->lookahead != '[') return false;
    if (!skip_tag_group(lexer, trivia, '[', ']') || !scan_pragma_spacing_with(lexer, trivia) || lexer->lookahead != ']') return false;
    lexer->advance(lexer, false);
    return scan_pragma_spacing_with(lexer, trivia);
}

static bool skip_tag_group(TSLexer *lexer, const PragmaTrivia *trivia, int32_t open, int32_t close) {
    uint32_t start = lexer_byte(lexer);
    lexer->advance(lexer, false);
    return unbalanced_group_contents(lexer, trivia, open, close, start);
}

static bool cpp_annotation_operator(const char *word) {
    static const char *const operators[] = {"and", "and_eq", "bitand", "bitor", "compl", "noexcept", "not", "not_eq", "or", "or_eq", "requires", "throw", "xor", "xor_eq"};
    return function_macro_word_in(word, operators, sizeof operators / sizeof *operators);
}

static AnnotationWord classify_annotation_follower(TSLexer *lexer, const PragmaTrivia *trivia, bool attribute, bool conventional, AnnotationFollowerRule rule) {
    if (!scan_pragma_spacing_with(lexer, trivia)) return ANNOTATION_REJECT;
    if (lexer->lookahead != '(') return classify_annotation_bare(lexer, trivia, attribute, conventional, rule);
    uint32_t start = lexer_byte(lexer);
    lexer->advance(lexer, false);
    if (!scan_pragma_spacing_with(lexer, trivia)) return ANNOTATION_REJECT;
    bool line = rule == FOLLOWER_LINE_TYPE;
    bool declarator = !line && !attribute && !conventional && (preproc_word(lexer->lookahead, false) || lexer->lookahead == '*' || lexer->lookahead == '&' || lexer->lookahead == '(');
    if (!unbalanced_group_contents(lexer, trivia, '(', ')', start)) return ANNOTATION_REJECT;
    if (declarator) return ANNOTATION_TYPE;
    if (!scan_pragma_spacing_with(lexer, trivia)) return ANNOTATION_REJECT;
    if (attribute) return ANNOTATION_ATTRIBUTE;
    return lexer->lookahead == '(' && !line ? ANNOTATION_TYPE : ANNOTATION_MODIFIER;
}

static AnnotationWord classify_annotation_bare(TSLexer *lexer, const PragmaTrivia *trivia, bool attribute, bool conventional, AnnotationFollowerRule rule) {
    if (attribute) return ANNOTATION_REJECT;
    int32_t next = lexer->lookahead;
    if (rule == FOLLOWER_LINE_TYPE) return classify_line_name_follower(lexer, trivia, conventional);
    if (next == '*' || next == '&' || next == '.' || next == '<') return ANNOTATION_TYPE;
    if (next == '[') return skip_bracket_attribute(lexer, trivia) && conventional ? ANNOTATION_POSSIBLE_TYPE : ANNOTATION_TYPE;
    if (!conventional) return ANNOTATION_TYPE;
    return preproc_word(next, false) ? ANNOTATION_POSSIBLE_TYPE : ANNOTATION_MODIFIER;
}

// On the line after a comment, a name, qualified or with template arguments, is a type only when a declarator follows
// it; a call such as `ns::f();` or `f<int>();` is not.
static AnnotationWord classify_line_name_follower(TSLexer *lexer, const PragmaTrivia *trivia, bool conventional) {
    if (lexer->lookahead == '<' && (!skip_template_arguments(lexer, unbalanced_groups_of(trivia)) || !scan_pragma_spacing_with(lexer, trivia))) return ANNOTATION_REJECT;
    int32_t next = lexer->lookahead;
    if (next == ':') return scan_line_scope(lexer);
    if (next == '*' || next == '&') return ANNOTATION_TYPE;
    if (!preproc_word(next, false)) return ANNOTATION_REJECT;
    return conventional ? ANNOTATION_POSSIBLE_TYPE : ANNOTATION_TYPE;
}

// Consumes `::`, after which the next name decides as the first one would.
static AnnotationWord scan_line_scope(TSLexer *lexer) {
    lexer->advance(lexer, false);
    if (lexer->lookahead != ':') return ANNOTATION_REJECT;
    lexer->advance(lexer, false);
    return ANNOTATION_MODIFIER;
}

#endif // TREE_SITTER_CPP_ANNOTATION_WORD_H_
