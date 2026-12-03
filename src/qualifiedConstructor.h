#ifndef TREE_SITTER_CPP_QUALIFIED_CONSTRUCTOR_H_
#define TREE_SITTER_CPP_QUALIFIED_CONSTRUCTOR_H_

#include "tree_sitter/parser.h"
#include "pragma.h"
#include "cppTrivia.h"

#include <stdbool.h>
#include <stdint.h>
#include <string.h>

typedef struct {
    char word[255];
    uint8_t length;
} ConstructorNameComponent;

static bool qualified_constructor_name_follows(TSLexer *lexer, const MacroName *first);
static bool scan_constructor_name_step(TSLexer *lexer, ConstructorNameComponent *previous, bool *done);
static bool scan_constructor_name_component(TSLexer *lexer, ConstructorNameComponent *component);
static bool skip_constructor_template_arguments(TSLexer *lexer);
static void skip_constructor_spaces(TSLexer *lexer);

/**
 * Reads the rest of a qualified name and accepts it when it ends in `X::X` or `X::~X` before `(`, the names that make a
 * type-less definition a constructor or destructor. `first` holds the component already read, or is NULL when the name
 * starts with `::`.
 */
static bool qualified_constructor_name_follows(TSLexer *lexer, const MacroName *first) {
    ConstructorNameComponent previous = {0};
    if (first) {
        if (!first->ascii || first->length > sizeof previous.word) return false;
        memcpy(previous.word, first->word, first->length);
        previous.length = (uint8_t)first->length;
    }
    bool done = false;
    while (!done) {
        if (!scan_constructor_name_step(lexer, &previous, &done)) return false;
    }
    return true;
}

// Reads `::name` (with template arguments) or `::~name`; sets `*done` and returns whether the name before `(` repeats
// the previous component.
static bool scan_constructor_name_step(TSLexer *lexer, ConstructorNameComponent *previous, bool *done) {
    skip_constructor_spaces(lexer);
    if (lexer->lookahead != ':') return false;
    lexer->advance(lexer, false);
    if (lexer->lookahead != ':') return false;
    lexer->advance(lexer, false);
    skip_constructor_spaces(lexer);
    bool destructor = lexer->lookahead == '~';
    if (destructor) {
        lexer->advance(lexer, false);
        skip_constructor_spaces(lexer);
    }
    ConstructorNameComponent current = {0};
    if (!scan_constructor_name_component(lexer, &current)) return false;
    skip_constructor_spaces(lexer);
    if (!destructor && lexer->lookahead == '<' && !skip_constructor_template_arguments(lexer)) return false;
    skip_constructor_spaces(lexer);
    *done = destructor || lexer->lookahead == '(';
    if (!*done) {
        *previous = current;
        return true;
    }
    return lexer->lookahead == '(' && previous->length && current.length == previous->length &&
        memcmp(current.word, previous->word, current.length) == 0;
}

static bool scan_constructor_name_component(TSLexer *lexer, ConstructorNameComponent *component) {
    if (!ascii_identifier_unit((uint32_t)lexer->lookahead, false)) return false;
    while (ascii_identifier_unit((uint32_t)lexer->lookahead, true)) {
        if (component->length == sizeof component->word) return false;
        component->word[component->length++] = (char)lexer->lookahead;
        lexer->advance(lexer, false);
    }
    return true;
}

static bool skip_constructor_template_arguments(TSLexer *lexer) {
    unsigned depth = 0;
    do {
        int32_t c = lexer->lookahead;
        if (c == ';' || c == '{' || c == '}' || at_eof(lexer)) return false;
        if (c == '<' || c == '(') depth++;
        if (c == '>' || c == ')') depth--;
        lexer->advance(lexer, false);
    } while (depth);
    return true;
}

static void skip_constructor_spaces(TSLexer *lexer) {
    while (lexer->lookahead == ' ' || (uint32_t)(lexer->lookahead - '\t') < 5) lexer->advance(lexer, false);
}

#endif // TREE_SITTER_CPP_QUALIFIED_CONSTRUCTOR_H_
