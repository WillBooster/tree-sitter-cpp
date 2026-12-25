#ifndef TREE_SITTER_CPP_ASCII_WORD_H_
#define TREE_SITTER_CPP_ASCII_WORD_H_

#include "functionMacro.h"
#include "tree_sitter/parser.h"

#include <string.h>

/// The first characters of a scanned word, enough to compare it with the longest word it is compared with, its full
/// length, whether it holds upper-case and lower-case letters, and what its components between underscores say.
typedef struct {
    char start[FUNCTION_MACRO_KEYWORD_MAX_LENGTH + 1];
    size_t length;
    bool upper, lower, ends_in_declaration_marker, has_specifier;
} AsciiWord;

static bool ascii_word_is(const AsciiWord *word, const char *text);
static bool signature_suffix_word(const AsciiWord *word);
static bool annotation_follower_rejected(const char *word);
static bool component_is_declaration_marker(const char *component, size_t length);
static bool component_is_specifier(const char *component, size_t length);
static bool component_in(const char *component, size_t length, const char *const *names, size_t count);

static bool signature_suffix_word(const AsciiWord *word) {
    return ascii_word_is(word, "const") || ascii_word_is(word, "final") ||
        ascii_word_is(word, "noexcept") || ascii_word_is(word, "override") ||
        ascii_word_is(word, "requires") || ascii_word_is(word, "throw") ||
        ascii_word_is(word, "try") || ascii_word_is(word, "volatile");
}

static bool continues_macro_call(const AsciiWord *word) {
    static const char *const words[] = {"and", "and_eq", "bitand", "bitor", "final", "noexcept", "not_eq", "or", "or_eq", "override", "requires", "xor", "xor_eq"};
    return word->length < sizeof(word->start) && function_macro_word_in(word->start, words, sizeof(words) / sizeof(*words));
}

static bool ascii_word_is(const AsciiWord *word, const char *text) {
    return word->length == strlen(text) && strcmp(word->start, text) == 0;
}

static bool component_is_declaration_marker(const char *component, size_t length) {
    static const char *const names[] = {"API", "ABI", "CALLBACK", "WINAPI", "STDMETHODCALLTYPE", "EXPORT", "EXPORTS", "IMPORT", "NTAPI", "PUBLIC", "INVOKABLE", "FORCEINLINE"};
    return component_in(component, length, names, sizeof(names) / sizeof(*names));
}

static bool component_is_specifier(const char *component, size_t length) {
    static const char *const names[] = {"CONSTEXPR", "CONSTINIT", "INLINE", "NOINLINE", "STATIC", "UNUSED"};
    return component_in(component, length, names, sizeof(names) / sizeof(*names));
}

static bool component_in(const char *component, size_t length, const char *const *names, size_t count) {
    for (size_t i = 0; i < count; ++i)
        if (strlen(names[i]) == length && !memcmp(component, names[i], length)) return true;
    return false;
}

// A Unicode identifier continuation makes the ASCII prefix ineligible as a standalone marker.
static bool scan_ascii_word(TSLexer *lexer, AsciiWord *word) {
    char component[sizeof("STDMETHODCALLTYPE")] = {0};
    size_t component_length = 0;
    for (;;) {
        int32_t c = lexer->lookahead;
        bool upper = c >= 'A' && c <= 'Z';
        bool lower = c >= 'a' && c <= 'z';
        bool word_end = !upper && !lower && c != '_' && !(c >= '0' && c <= '9');
        if (word_end || c == '_') {
            if (component_length) word->ends_in_declaration_marker = component_is_declaration_marker(component, component_length);
            word->has_specifier |= component_is_specifier(component, component_length);
            if (word_end) return !preproc_identifier_character(c, true);
            component_length = 0;
        }
        else if (component_length < sizeof(component)) component[component_length++] = (char)c;
        if (word->length < sizeof(word->start) - 1) word->start[word->length] = (char)c;
        word->length++;
        word->upper |= upper;
        word->lower |= lower;
        lexer->advance(lexer, false);
    }
}

static bool can_name_annotation_call(const AsciiWord *word) {
    if (!word->lower || (word->start[0] >= 'A' && word->start[0] <= 'Z')) return false;
    if (word->length >= sizeof(word->start)) return true;
    return !signature_suffix_word(word) && !function_macro_keyword(word->start) &&
        !annotation_follower_rejected(word->start) && !ascii_word_is(word, "decltype") && !ascii_word_is(word, "explicit");
}

static bool annotation_follower_rejected(const char *word) {
    static const char *const keywords[] = {
        "_Alignof", "_Pragma", "_Static_assert", "__alignof", "__alignof__", "__asm", "__asm__", "__pragma",
        "_alignof", "alignof", "and", "and_eq", "asm", "bitand", "bitor", "break", "case", "catch",
        "co_await", "co_return", "co_yield", "compl", "concept", "const_cast", "continue", "default",
        "delete", "do", "dynamic_cast", "else", "export", "false", "for", "goto", "if", "namespace", "new",
        "noexcept", "not", "not_eq", "nullptr", "operator", "or", "or_eq", "private", "protected", "public",
        "reinterpret_cast", "requires", "return", "sizeof", "static_assert", "static_cast", "switch",
        "template", "this", "throw", "true", "try", "typedef", "typeid", "using", "while", "xor", "xor_eq",
    };
    return function_macro_word_in(word, keywords, sizeof(keywords) / sizeof(*keywords));
}

#endif
