#ifndef TREE_SITTER_CPP_QUALIFIED_CONSTRUCTOR_H_
#define TREE_SITTER_CPP_QUALIFIED_CONSTRUCTOR_H_

#include "tree_sitter/parser.h"
#include "pragma.h"
#include "cppTrivia.h"
#include "functionMacro.h"
#include "unbalancedGroups.h"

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
static bool qualified_constructor_name_follows(TSLexer *lexer, const ConstructorNameComponent *first, UnbalancedGroups *groups);
static bool scan_constructor_name_step(TSLexer *lexer, ConstructorNameComponent *previous, bool *done, UnbalancedGroups *groups);
static bool append_constructor_name_character(TSLexer *lexer, ConstructorNameComponent *component, bool escaped);
static bool append_constructor_name_utf8(ConstructorNameComponent *component, uint32_t c);
static int32_t skip_constructor_trivia(TSLexer *lexer, const UnbalancedGroups *groups);
static bool skip_template_arguments(TSLexer *lexer, UnbalancedGroups *groups);
static bool skip_template_argument_tokens(TSLexer *lexer, UnbalancedGroups *groups);
static int skip_template_token(TSLexer *lexer, UnbalancedGroups *groups, int32_t c, int *nested, bool relational);
static bool skip_less_operator_tail(TSLexer *lexer);
static void track_template_angle(UnbalancedGroups *groups, uint32_t byte, int32_t c, int nested);
/// A word after constructor parameters: one that can precede the body, one that only a definition has, or neither.
typedef enum { CONSTRUCTOR_TAIL_OTHER, CONSTRUCTOR_TAIL_SPECIFIER, CONSTRUCTOR_TAIL_DEFINITION } ConstructorTailWord;
static bool constructor_definition_follows(TSLexer *lexer, UnbalancedGroups *groups);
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
static bool qualified_constructor_name_follows(TSLexer *lexer, const ConstructorNameComponent *first, UnbalancedGroups *groups) {
    ConstructorNameComponent previous = {0};
    if (first) {
        previous = *first;
        if (skip_constructor_trivia(lexer, groups)) return false;
        if (lexer->lookahead == '<' && !skip_template_arguments(lexer, groups)) return false;
    }
    bool done = false;
    while (!done) {
        if (!scan_constructor_name_step(lexer, &previous, &done, groups)) return false;
    }
    return constructor_definition_follows(lexer, groups);
}

// Accepts the parameters at the lookahead `(` when a body, a member initializer list, a function try block, a requires
// clause, or `= default` or `= delete` follows them, possibly after exception specifications and attributes; a call
// such as `X::X(1);` or `X::X(1).f();` is no definition.
// code-gauge-allow functionCognitiveComplexity -- One flat check per token that can follow constructor parameters.
static bool constructor_definition_follows(TSLexer *lexer, UnbalancedGroups *groups) {
    const PragmaTrivia trivia = {observe_unbalanced_group, groups};
    const PragmaTrivia *observed = groups ? &trivia : NULL;
    uint32_t start = lexer_byte(lexer);
    lexer->advance(lexer, false);
    if (!unbalanced_group_contents(lexer, observed, '(', ')', start)) return false;
    for (;;) {
        if (skip_constructor_trivia(lexer, groups)) return false;
        int32_t c = lexer->lookahead;
        if (c == '{') return true;
        if (ascii_identifier_unit((uint32_t)c, false)) {
            ConstructorTailWord word = constructor_tail_word(lexer);
            if (word != CONSTRUCTOR_TAIL_SPECIFIER) return word == CONSTRUCTOR_TAIL_DEFINITION;
            continue;
        }
        start = lexer_byte(lexer);
        lexer->advance(lexer, false);
        if (c == ':') return lexer->lookahead != ':';
        if (c == '=') return !skip_constructor_trivia(lexer, groups) && constructor_tail_word(lexer) == CONSTRUCTOR_TAIL_DEFINITION;
        if (c != '(' && c != '[') return false;
        if (!unbalanced_group_contents(lexer, observed, c, c == '(' ? ')' : ']', start)) return false;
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
static bool scan_constructor_name_step(TSLexer *lexer, ConstructorNameComponent *previous, bool *done, UnbalancedGroups *groups) {
    if (skip_constructor_trivia(lexer, groups) || lexer->lookahead != ':') return false;
    lexer->advance(lexer, false);
    if (lexer->lookahead != ':') return false;
    lexer->advance(lexer, false);
    int32_t stopped = skip_constructor_trivia(lexer, groups);
    bool destructor = !stopped && lexer->lookahead == '~';
    if (destructor) {
        lexer->advance(lexer, false);
        stopped = skip_constructor_trivia(lexer, groups);
    }
    if (stopped && stopped != '\\') return false;
    ConstructorNameComponent current;
    if (!scan_constructor_name_component(lexer, &current, stopped == '\\') || skip_constructor_trivia(lexer, groups)) return false;
    if (!destructor && lexer->lookahead == '<' && (!skip_template_arguments(lexer, groups) || skip_constructor_trivia(lexer, groups))) return false;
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
static int32_t skip_constructor_trivia(TSLexer *lexer, const UnbalancedGroups *groups) {
    bool newline = false;
    return cpp_trivia_stop(lexer, &newline, groups ? groups->directives : NULL, NULL, NULL);
}

// Skips the template argument list at the lookahead `<`; a `>` inside parentheses, brackets, braces, literals, or
// comments, or of `->`, does not close it.
static bool skip_template_arguments(TSLexer *lexer, UnbalancedGroups *groups) {
    if (!groups) return skip_template_argument_tokens(lexer, NULL);
    uint32_t start = lexer_byte(lexer);
    if (unbalanced_group_known(groups, start) || !unbalanced_read_allowed(groups, start)) return false;
    groups->lost = false;
    bool closed = skip_template_argument_tokens(lexer, groups);
    unbalanced_read_spend(groups, start, lexer);
    unbalanced_angles_finish(groups, !closed);
    return closed;
}

// code-gauge-allow functionCognitiveComplexity -- Each token kind ends, skips, or counts toward the scan in one loop.
static bool skip_template_argument_tokens(TSLexer *lexer, UnbalancedGroups *groups) {
    int angles = 0, nested = 0;
    bool after_operand = false;
    MacroArgumentWord word = {0};
    do {
        if (groups && groups->directives && empty_directives_skip(lexer, groups->directives)) continue;
        int32_t c = lexer->lookahead;
        if (((c == ';' || c == '}') && !nested) || at_eof(lexer)) return false;
        MacroArgumentToken token = function_macro_argument_token(lexer, &word, NULL);
        if (token == MACRO_ARGUMENT_INVALID) return false;
        // A literal is an operand, which an angle after it compares; a name with a universal character name is not.
        if (token == MACRO_ARGUMENT_CONSUMED && (c == '"' || c == '\'')) after_operand = true;
        if (token == MACRO_ARGUMENT_CONSUMED && c == '\\' && word.identifier) after_operand = false;
        if (token == MACRO_ARGUMENT_CONSUMED) continue;
        function_macro_argument_word(&word, c);
        bool relational = c == '<' && after_operand;
        if (!is_unicode_whitespace(c)) after_operand = word.number || c == ')' || c == ']' || c == '}';
        angles += skip_template_token(lexer, groups, c, &nested, relational);
    } while (angles > 0);
    return true;
}

// Advances over the token starting with `c` and returns how it changes the count of angles open outside groups.
static int skip_template_token(TSLexer *lexer, UnbalancedGroups *groups, int32_t c, int *nested, bool relational) {
    *nested += (c == '(' || c == '[' || c == '{') - (*nested > 0 && (c == ')' || c == ']' || c == '}'));
    uint32_t byte = groups && c == '<' ? lexer_byte(lexer) : 0;
    lexer->advance(lexer, false);
    if (c == '-' && lexer->lookahead == '>') lexer->advance(lexer, false);
    if (c == '<' && (skip_less_operator_tail(lexer) || relational)) return 0;
    if (groups) track_template_angle(groups, byte, c, *nested);
    return *nested ? 0 : (c == '<') - (c == '>');
}

// Consumes the rest of `<<`, `<=`, `<<=`, or `<=>`, which open no template argument list.
static bool skip_less_operator_tail(TSLexer *lexer) {
    if (lexer->lookahead == '<') lexer->advance(lexer, false);
    else if (lexer->lookahead != '=') return false;
    if (lexer->lookahead == '=') lexer->advance(lexer, false);
    if (lexer->lookahead == '>') lexer->advance(lexer, false);
    return true;
}

// Keeps each `<` still open, at the group depth where a scan starting at it counts angles, so that a failed scan marks
// only those whose own scans fail too: a `>` at that depth closes the latest, and a group closing below that depth
// moves the depth down to where the scan from it, which ignores that close, now counts.
static void track_template_angle(UnbalancedGroups *groups, uint32_t byte, int32_t c, int nested) {
    uint32_t depth = (uint32_t)nested;
    if (c == '<') unbalanced_angle_open(groups, byte, depth);
    if (c == '>') unbalanced_angle_close(groups, depth);
    unbalanced_angles_lower(groups, depth);
}

#endif // TREE_SITTER_CPP_QUALIFIED_CONSTRUCTOR_H_
