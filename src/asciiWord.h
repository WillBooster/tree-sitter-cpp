#ifndef TREE_SITTER_CPP_ASCII_WORD_H_
#define TREE_SITTER_CPP_ASCII_WORD_H_

#include "functionMacro.h"
#include "tree_sitter/parser.h"

#include <string.h>

/// The first characters of a scanned word, enough to compare it with the longest word it is compared with, its full
/// length, and whether it holds upper-case and lower-case letters.
typedef struct {
    char start[FUNCTION_MACRO_KEYWORD_MAX_LENGTH + 1];
    size_t length;
    bool upper, lower, ends_in_declaration_marker;
} AsciiWord;

static bool ascii_word_is(const AsciiWord *word, const char *text);
static bool signature_suffix_word(const AsciiWord *word);
static bool last_component_is_declaration_marker(const char *component, size_t length, bool previous);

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

static bool last_component_is_declaration_marker(const char *component, size_t length, bool previous) {
    if (!length) return previous;
    static const char *const names[] = {"API", "ABI", "CALLBACK", "WINAPI", "STDMETHODCALLTYPE", "EXPORT", "EXPORTS", "IMPORT", "PUBLIC", "INVOKABLE", "FORCEINLINE"};
    for (size_t i = 0; i < sizeof(names) / sizeof(*names); ++i)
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
            word->ends_in_declaration_marker = last_component_is_declaration_marker(component, component_length, word->ends_in_declaration_marker);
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

#endif
