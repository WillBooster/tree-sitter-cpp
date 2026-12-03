#ifndef TREE_SITTER_CPP_QUALIFIED_CONSTRUCTOR_H_
#define TREE_SITTER_CPP_QUALIFIED_CONSTRUCTOR_H_

#include "tree_sitter/parser.h"
#include "pragma.h"
#include "cppTrivia.h"
#include "functionMacro.h"

#include <stdbool.h>
#include <stdint.h>
#include <string.h>

/// One component of a qualified name, with each universal character name decoded to UTF-8 so spellings compare.
typedef struct {
    char word[255];
    uint8_t length;
    bool ascii;
} ConstructorNameComponent;

static bool scan_constructor_name_component(TSLexer *lexer, ConstructorNameComponent *component, bool consumed_backslash);
static bool qualified_constructor_name_follows(TSLexer *lexer, const ConstructorNameComponent *first);
static bool scan_constructor_name_step(TSLexer *lexer, ConstructorNameComponent *previous, bool *done);
static bool append_constructor_name_character(TSLexer *lexer, ConstructorNameComponent *component, bool escaped);
static bool append_constructor_name_utf8(ConstructorNameComponent *component, uint32_t c);
static int32_t skip_constructor_trivia(TSLexer *lexer);
static bool skip_template_arguments(TSLexer *lexer);
/// A word after constructor parameters: one that can precede the body, one that only a definition has, or neither.
typedef enum { CONSTRUCTOR_TAIL_OTHER, CONSTRUCTOR_TAIL_SPECIFIER, CONSTRUCTOR_TAIL_DEFINITION } ConstructorTailWord;
static bool constructor_definition_follows(TSLexer *lexer);
static ConstructorTailWord constructor_tail_word(TSLexer *lexer);

/// Reads one identifier, splices and universal character names included. `consumed_backslash` says that the `\` of a
/// universal character name that starts it was consumed already.
static bool scan_constructor_name_component(TSLexer *lexer, ConstructorNameComponent *component, bool consumed_backslash) {
    *component = (ConstructorNameComponent){.ascii = true};
    bool escaped = consumed_backslash;
    for (;;) {
        int32_t c = lexer->lookahead;
        if (!escaped && c == '\\') {
            lexer->advance(lexer, false);
            if (scan_preproc_newline(lexer, false)) continue;
            escaped = true;
            continue;
        }
        if (!escaped && !preproc_identifier_character(c, component->length > 0)) return component->length > 0;
        if (!append_constructor_name_character(lexer, component, escaped)) return false;
        escaped = false;
    }
}

/**
 * Reads the rest of a qualified name after its first component and accepts it when it ends in `X::X` or `X::~X`
 * before `(`, the names that make a type-less definition a constructor or destructor, and a definition follows the
 * parameters. `first` is NULL when the name starts with `::`.
 */
static bool qualified_constructor_name_follows(TSLexer *lexer, const ConstructorNameComponent *first) {
    ConstructorNameComponent previous = {0};
    if (first) {
        previous = *first;
        if (skip_constructor_trivia(lexer)) return false;
        if (lexer->lookahead == '<' && !skip_template_arguments(lexer)) return false;
    }
    bool done = false;
    while (!done) {
        if (!scan_constructor_name_step(lexer, &previous, &done)) return false;
    }
    return constructor_definition_follows(lexer);
}

// Accepts the parameters at the lookahead `(` when a body, a member initializer list, a function try block, a requires
// clause, or `= default` or `= delete` follows them, possibly after exception specifications and attributes; a call
// such as `X::X(1);` or `X::X(1).f();` is no definition.
// code-gauge-allow functionCognitiveComplexity -- One flat check per token that can follow constructor parameters.
static bool constructor_definition_follows(TSLexer *lexer) {
    lexer->advance(lexer, false);
    if (function_macro_group_contents(lexer, '(', ')', NULL, NULL, false, true, NULL) != MACRO_GROUP_BALANCED) return false;
    for (;;) {
        if (skip_constructor_trivia(lexer)) return false;
        int32_t c = lexer->lookahead;
        if (c == '{') return true;
        if (ascii_identifier_unit((uint32_t)c, false)) {
            ConstructorTailWord word = constructor_tail_word(lexer);
            if (word != CONSTRUCTOR_TAIL_SPECIFIER) return word == CONSTRUCTOR_TAIL_DEFINITION;
            continue;
        }
        lexer->advance(lexer, false);
        if (c == ':') return lexer->lookahead != ':';
        if (c == '=') return !skip_constructor_trivia(lexer) && constructor_tail_word(lexer) == CONSTRUCTOR_TAIL_DEFINITION;
        if (c != '(' && c != '[') return false;
        if (function_macro_group_contents(lexer, c, c == '(' ? ')' : ']', NULL, NULL, false, true, NULL) != MACRO_GROUP_BALANCED) return false;
    }
}

static ConstructorTailWord constructor_tail_word(TSLexer *lexer) {
    static const char *const specifiers[] = {"__attribute", "__attribute__", "__declspec", "noexcept", "throw"};
    static const char *const definitions[] = {"default", "delete", "requires", "try"};
    char word[16] = {0};
    for (unsigned length = 0; ascii_identifier_unit((uint32_t)lexer->lookahead, true); length++) {
        if (length < sizeof word - 1) word[length] = (char)lexer->lookahead;
        lexer->advance(lexer, false);
    }
    if (function_macro_word_in(word, specifiers, sizeof specifiers / sizeof *specifiers)) return CONSTRUCTOR_TAIL_SPECIFIER;
    return function_macro_word_in(word, definitions, sizeof definitions / sizeof *definitions) ? CONSTRUCTOR_TAIL_DEFINITION : CONSTRUCTOR_TAIL_OTHER;
}

// Reads `::name` (with template arguments) or `::~name`; sets `*done` and returns whether the name before `(` repeats
// the previous component.
static bool scan_constructor_name_step(TSLexer *lexer, ConstructorNameComponent *previous, bool *done) {
    if (skip_constructor_trivia(lexer) || lexer->lookahead != ':') return false;
    lexer->advance(lexer, false);
    if (lexer->lookahead != ':') return false;
    lexer->advance(lexer, false);
    int32_t stopped = skip_constructor_trivia(lexer);
    bool destructor = !stopped && lexer->lookahead == '~';
    if (destructor) {
        lexer->advance(lexer, false);
        stopped = skip_constructor_trivia(lexer);
    }
    if (stopped && stopped != '\\') return false;
    ConstructorNameComponent current;
    if (!scan_constructor_name_component(lexer, &current, stopped == '\\') || skip_constructor_trivia(lexer)) return false;
    if (!destructor && lexer->lookahead == '<' && (!skip_template_arguments(lexer) || skip_constructor_trivia(lexer))) return false;
    *done = destructor || lexer->lookahead == '(';
    if (!*done) {
        *previous = current;
        return true;
    }
    return lexer->lookahead == '(' && previous->length && current.length == previous->length &&
        memcmp(current.word, previous->word, current.length) == 0;
}

// Appends the character at the lookahead, or after `\` the universal character name it starts.
static bool append_constructor_name_character(TSLexer *lexer, ConstructorNameComponent *component, bool escaped) {
    if (!escaped) {
        uint32_t c = (uint32_t)lexer->lookahead;
        component->ascii &= c < 0x80;
        lexer->advance(lexer, false);
        return append_constructor_name_utf8(component, c);
    }
    unsigned digits = lexer->lookahead == 'u' ? 4 : lexer->lookahead == 'U' ? 8 : 0;
    if (!digits) return false;
    lexer->advance(lexer, false);
    uint32_t value = 0;
    for (unsigned i = 0; i < digits; i++) {
        int32_t c = lexer->lookahead;
        int digit = c >= '0' && c <= '9' ? c - '0' : (c | 0x20) >= 'a' && (c | 0x20) <= 'f' ? (c | 0x20) - 'a' + 10 : -1;
        if (digit < 0) return false;
        value = value * 16 + (uint32_t)digit;
        lexer->advance(lexer, false);
    }
    component->ascii &= value < 0x80;
    return append_constructor_name_utf8(component, value);
}

static bool append_constructor_name_utf8(ConstructorNameComponent *component, uint32_t c) {
    uint8_t bytes[4];
    unsigned count = c < 0x80 ? 1 : c < 0x800 ? 2 : c < 0x10000 ? 3 : 4;
    static const uint8_t lead[] = {0, 0, 0xc0, 0xe0, 0xf0};
    for (unsigned i = count; i-- > 1;) {
        bytes[i] = (uint8_t)(0x80 | (c & 0x3f));
        c >>= 6;
    }
    bytes[0] = (uint8_t)(lead[count] | c);
    if (component->length + count > sizeof component->word) return false;
    memcpy(component->word + component->length, bytes, count);
    component->length += count;
    return true;
}

// Skips spaces, comments, and line splices; returns a consumed `\` that starts a universal character name, any other
// stopping character, or zero.
static int32_t skip_constructor_trivia(TSLexer *lexer) {
    bool newline = false;
    return skip_cpp_space(lexer, &newline, NULL, NULL);
}

// Skips the template argument list at the lookahead `<`; a `>` inside parentheses, brackets, braces, literals, or
// comments, or of `->`, does not close it.
// code-gauge-allow functionCognitiveComplexity -- One pass keeps the angle count beside the group count and the token kind.
static bool skip_template_arguments(TSLexer *lexer) {
    int angles = 0, groups = 0;
    MacroArgumentWord word = {0};
    do {
        int32_t c = lexer->lookahead;
        if (((c == ';' || c == '}') && !groups) || at_eof(lexer)) return false;
        MacroArgumentToken token = function_macro_argument_token(lexer, &word, NULL);
        if (token == MACRO_ARGUMENT_INVALID) return false;
        if (token == MACRO_ARGUMENT_CONSUMED) continue;
        function_macro_argument_word(&word, c);
        groups += (c == '(' || c == '[' || c == '{') - (groups > 0 && (c == ')' || c == ']' || c == '}'));
        if (!groups) angles += (c == '<') - (c == '>');
        lexer->advance(lexer, false);
        if (c == '-' && lexer->lookahead == '>') lexer->advance(lexer, false);
    } while (angles > 0);
    return true;
}

#endif // TREE_SITTER_CPP_QUALIFIED_CONSTRUCTOR_H_
