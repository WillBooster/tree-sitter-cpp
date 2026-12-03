#ifndef TREE_SITTER_C_CONDITIONAL_MACRO_H_
#define TREE_SITTER_C_CONDITIONAL_MACRO_H_

#include "functionMacro.h"

typedef struct {
    TSSymbol ifdef, ifndef, leading_ifdef, leading_ifndef;
    // Optional, unordered ASCII words of at most FUNCTION_MACRO_KEYWORD_MAX_LENGTH bytes.
    // Excludes unknown type aliases and marker names; recognized C type/modifier prefixes are unchanged.
    const char *const *reserved_words;
    unsigned reserved_word_count;
    bool (*skip_empty)(TSLexer *, void *);
    void *empty_context;
} ConditionalMacroSymbols;

static bool scan_conditional_macro_after_keyword(TSLexer *lexer, bool ifdef, const ConditionalMacroSymbols *symbols, const bool *valid_symbols);
static bool conditional_macro_body(TSLexer *lexer, const ConditionalMacroSymbols *symbols, bool *escaped, bool *qualifier);
static bool conditional_macro_word(TSLexer *lexer, MacroName *name, bool escaped);
static bool conditional_macro_spacing(TSLexer *lexer, bool *separated, bool *escaped, bool directive);
static bool conditional_macro_space(int32_t c, bool directive);
static bool conditional_macro_next_line(TSLexer *lexer, const ConditionalMacroSymbols *symbols, bool *escaped);
static bool conditional_macro_directive(TSLexer *lexer, MacroName *name);
static bool conditional_macro_marker_line(TSLexer *lexer, const ConditionalMacroSymbols *symbols, bool *escaped, bool *qualifier);
static bool conditional_macro_closing(TSLexer *lexer);
static bool conditional_macro_qualifier_declarator(TSLexer *lexer, const ConditionalMacroSymbols *symbols, bool escaped);
static bool conditional_macro_type_prefix(TSLexer *lexer, const ConditionalMacroSymbols *symbols, bool escaped, bool qualifier);
static bool conditional_macro_skip_lines(TSLexer *lexer, const ConditionalMacroSymbols *symbols, bool *escaped);
static bool conditional_macro_reserved_word(const ConditionalMacroSymbols *symbols, const char *word);
static bool conditional_macro_modifier_group(TSLexer *lexer, const ConditionalMacroSymbols *symbols, const char *word, bool *escaped);
static bool conditional_macro_attribute_declaration(TSLexer *lexer, const ConditionalMacroSymbols *symbols, bool *escaped);

static bool scan_conditional_macro_after_keyword(TSLexer *lexer, bool ifdef, const ConditionalMacroSymbols *symbols, const bool *valid_symbols) {
    TSSymbol leading_symbol = ifdef ? symbols->leading_ifdef : symbols->leading_ifndef;
    TSSymbol generic_symbol = ifdef ? symbols->ifdef : symbols->ifndef;
    bool leading = valid_symbols[leading_symbol];
    bool generic = valid_symbols[generic_symbol];
    if (!leading && !generic) return false;

    bool escaped = false;
    bool qualifier = false;
    if (!conditional_macro_body(lexer, symbols, &escaped, &qualifier)) return false;
    if (leading && conditional_macro_type_prefix(lexer, symbols, escaped, qualifier)) {
        lexer->result_symbol = leading_symbol;
        return true;
    }
    lexer->result_symbol = generic_symbol;
    return generic;
}

static bool conditional_macro_body(TSLexer *lexer, const ConditionalMacroSymbols *symbols, bool *escaped, bool *qualifier) {
    bool separated = false;
    MacroName condition = {.ascii = true};
    if (!conditional_macro_spacing(lexer, &separated, escaped, false) || !separated ||
        !conditional_macro_word(lexer, &condition, *escaped) || !conditional_macro_next_line(lexer, symbols, escaped)) return false;
    if (!conditional_macro_marker_line(lexer, symbols, escaped, qualifier) || !conditional_macro_closing(lexer)) return false;
    return conditional_macro_skip_lines(lexer, symbols, escaped) && !pragma_eof(lexer) && lexer->lookahead != '#';
}

static bool conditional_macro_closing(TSLexer *lexer) {
    char directive[7] = {0};
    MacroName command = {.word = directive, .capacity = sizeof(directive) - 1, .ascii = true};
    if (!conditional_macro_directive(lexer, &command) || !command.ascii || strcmp(directive, "endif") != 0)
        return false;
    bool separated = false;
    bool escaped = false;
    if (!conditional_macro_spacing(lexer, &separated, &escaped, false)) return false;
    return !escaped && (pragma_eof(lexer) || lexer->lookahead == '\n' || lexer->lookahead == '\r');
}


typedef enum {
    CONDITIONAL_TYPE, CONDITIONAL_MODIFIER, CONDITIONAL_TYPE_MODIFIER, CONDITIONAL_ALIAS, CONDITIONAL_RESERVED,
    CONDITIONAL_INVALID,
} ConditionalMacroPrefix;

static ConditionalMacroPrefix conditional_macro_prefix_kind(const ConditionalMacroSymbols *symbols, const MacroName *name, const char *word);

static ConditionalMacroPrefix conditional_macro_prefix(TSLexer *lexer, const ConditionalMacroSymbols *symbols, bool *escaped);

static bool conditional_macro_type_prefix(TSLexer *lexer, const ConditionalMacroSymbols *symbols, bool escaped, bool qualifier) {
    ConditionalMacroPrefix kind;
    do {
        kind = conditional_macro_prefix(lexer, symbols, &escaped);
    } while (kind == CONDITIONAL_MODIFIER);
    if (kind == CONDITIONAL_TYPE) return true;
    if (kind != CONDITIONAL_ALIAS) return false;
    if (!qualifier) {
        if (lexer->lookahead == '*') return true;
        MacroName declarator = {.ascii = true};
        return conditional_macro_word(lexer, &declarator, escaped);
    }
    return conditional_macro_qualifier_declarator(lexer, symbols, escaped);
}

// code-gauge-allow functionCognitiveComplexity -- The alias continuation consumes grouped declarator starters and complete attributes before deciding which field owns the guard.
static bool conditional_macro_qualifier_declarator(TSLexer *lexer, const ConditionalMacroSymbols *symbols, bool escaped) {
    for (;;) {
        if (lexer->lookahead == '*') return true;
        if (lexer->lookahead == '(') {
            lexer->advance(lexer, false);
            if (!conditional_macro_skip_lines(lexer, symbols, &escaped)) return false;
            continue;
        }
        if (lexer->lookahead == '[') {
            if (!conditional_macro_attribute_declaration(lexer, symbols, &escaped)) return false;
            continue;
        }
        char word[FUNCTION_MACRO_KEYWORD_MAX_LENGTH + 1] = {0};
        MacroName name = {.ascii = true, .capacity = sizeof(word) - 1, .word = word};
        if (!conditional_macro_word(lexer, &name, escaped)) return false;
        if (!name.ascii || !function_macro_attribute_keyword(word, true)) return true;
        if (!conditional_macro_skip_lines(lexer, symbols, &escaped)) return false;
        if (lexer->lookahead != '(') return true;
        if (!conditional_macro_modifier_group(lexer, symbols, word, &escaped)) return false;
    }
}

static ConditionalMacroPrefix conditional_macro_prefix(TSLexer *lexer, const ConditionalMacroSymbols *symbols, bool *escaped) {
    if (lexer->lookahead == '[') {
        return conditional_macro_attribute_declaration(lexer, symbols, escaped) ? CONDITIONAL_MODIFIER : CONDITIONAL_INVALID;
    }
    char word[FUNCTION_MACRO_KEYWORD_MAX_LENGTH + 1] = {0};
    MacroName type = {.word = word, .capacity = sizeof(word) - 1, .ascii = true};
    if (!conditional_macro_word(lexer, &type, *escaped)) return CONDITIONAL_INVALID;
    ConditionalMacroPrefix kind = conditional_macro_prefix_kind(symbols, &type, word);
    if (kind == CONDITIONAL_TYPE) return kind;
    if (!conditional_macro_skip_lines(lexer, symbols, escaped)) return CONDITIONAL_INVALID;
    if (kind == CONDITIONAL_TYPE_MODIFIER && lexer->lookahead == '(') return CONDITIONAL_TYPE;
    if (kind == CONDITIONAL_MODIFIER || kind == CONDITIONAL_TYPE_MODIFIER) {
        return conditional_macro_modifier_group(lexer, symbols, word, escaped) ? CONDITIONAL_MODIFIER : CONDITIONAL_INVALID;
    }
    return kind;
}

static ConditionalMacroPrefix conditional_macro_prefix_kind(const ConditionalMacroSymbols *symbols, const MacroName *name, const char *word) {
    if (name->ascii && strcmp(word, pragma_word) == 0) return CONDITIONAL_MODIFIER;
    if (!name->ascii) return CONDITIONAL_ALIAS;
    if (!function_macro_keyword(word)) {
        return conditional_macro_reserved_word(symbols, word) ? CONDITIONAL_RESERVED : CONDITIONAL_ALIAS;
    }
    bool type = function_macro_word_in(word, function_macro_type_keywords,
        sizeof(function_macro_type_keywords) / sizeof(function_macro_type_keywords[0]));
    bool modifier = (!type && function_macro_object_prefix_keyword(word)) ||
        function_macro_word_in(word, function_macro_declaration_modifiers,
            sizeof(function_macro_declaration_modifiers) / sizeof(function_macro_declaration_modifiers[0]));
    if (type) return modifier ? CONDITIONAL_TYPE_MODIFIER : CONDITIONAL_TYPE;
    return modifier ? CONDITIONAL_MODIFIER : CONDITIONAL_RESERVED;
}

static bool conditional_macro_reserved_word(const ConditionalMacroSymbols *symbols, const char *word) {
    if (!symbols->reserved_words) return false;
    for (unsigned i = 0; i < symbols->reserved_word_count; i++) {
        if (strcmp(word, symbols->reserved_words[i]) == 0) return true;
    }
    return false;
}

static bool conditional_macro_modifier_group(TSLexer *lexer, const ConditionalMacroSymbols *symbols, const char *word, bool *escaped) {
    if (!function_macro_attribute_keyword(word, true) || lexer->lookahead != '(') return true;
    return function_macro_modifier_balanced(lexer, '(', ')', &(PragmaTrivia){symbols->skip_empty, symbols->empty_context}) && conditional_macro_skip_lines(lexer, symbols, escaped);
}

static bool conditional_macro_attribute_declaration(TSLexer *lexer, const ConditionalMacroSymbols *symbols, bool *escaped) {
    lexer->advance(lexer, false);
    if (!conditional_macro_skip_lines(lexer, symbols, escaped) || lexer->lookahead != '[') return false;
    if (!function_macro_modifier_balanced(lexer, '[', ']', &(PragmaTrivia){symbols->skip_empty, symbols->empty_context}) ||
        !conditional_macro_skip_lines(lexer, symbols, escaped) || lexer->lookahead != ']') return false;
    lexer->advance(lexer, false);
    return conditional_macro_skip_lines(lexer, symbols, escaped);
}

static bool conditional_macro_skip_lines(TSLexer *lexer, const ConditionalMacroSymbols *symbols, bool *escaped) {
    bool separated = false;
    for (;;) {
        *escaped = false;
        if (!conditional_macro_spacing(lexer, &separated, escaped, false)) return false;
        if (symbols->skip_empty && symbols->skip_empty(lexer, symbols->empty_context)) continue;
        if (*escaped || !scan_preproc_newline(lexer, false)) return true;
    }
}

static bool conditional_macro_marker_line(TSLexer *lexer, const ConditionalMacroSymbols *symbols, bool *escaped, bool *qualifier) {
    char word[FUNCTION_MACRO_KEYWORD_MAX_LENGTH + 1] = {0};
    MacroName marker = {.word = word, .capacity = sizeof(word) - 1, .ascii = true};
    if (!conditional_macro_word(lexer, &marker, *escaped)) return false;
    *qualifier = marker.ascii && function_macro_word_in(word, conditional_macro_type_qualifiers,
        sizeof(conditional_macro_type_qualifiers) / sizeof(*conditional_macro_type_qualifiers));
    if (marker.ascii && (conditional_macro_reserved_word(symbols, word) ||
        (function_macro_keyword(word) && !*qualifier))) return false;
    return conditional_macro_next_line(lexer, symbols, escaped);
}

static bool conditional_macro_directive(TSLexer *lexer, MacroName *name) {
    if (lexer->lookahead != '#') return false;
    lexer->advance(lexer, false);
    bool separated = false;
    bool escaped = false;
    return conditional_macro_spacing(lexer, &separated, &escaped, true) && !escaped &&
        conditional_macro_word(lexer, name, false);
}

static bool conditional_macro_next_line(TSLexer *lexer, const ConditionalMacroSymbols *symbols, bool *escaped) {
    bool separated = false;
    *escaped = false;
    if (!conditional_macro_spacing(lexer, &separated, escaped, false) || *escaped ||
        !scan_preproc_newline(lexer, false)) return false;
    for (;;) {
        if (!conditional_macro_spacing(lexer, &separated, escaped, false) || pragma_eof(lexer)) return false;
        if (symbols->skip_empty && symbols->skip_empty(lexer, symbols->empty_context)) continue;
        if (*escaped || !scan_preproc_newline(lexer, false)) return true;
    }
}

static bool conditional_macro_spacing(TSLexer *lexer, bool *separated, bool *escaped, bool directive) {
    while (lexer->lookahead != '\n' && lexer->lookahead != '\r') {
        int32_t c = lexer->lookahead;
        if (conditional_macro_space(c, directive)) {
            *separated = true;
            lexer->advance(lexer, false);
            continue;
        }
        if (c == '/') {
            *separated = true;
            if (!function_macro_argument_slash(lexer, false)) return false;
            continue;
        }
        if (c != '\\') return true;
        lexer->advance(lexer, false);
        if (scan_preproc_newline(lexer, false)) continue;
        *escaped = true;
        return true;
    }
    return true;
}

static bool conditional_macro_space(int32_t c, bool directive) {
    return directive ? c == ' ' || c == '\t' || c == '\v' || c == '\f' : pragma_space(c);
}

static bool conditional_macro_word(TSLexer *lexer, MacroName *name, bool escaped) {
    bool has_name = escaped;
    if (escaped) {
        name->ascii = false;
        if (!scan_macro_name_ucn(lexer)) return false;
    }
    for (;;) {
        MacroNameCharacter character = scan_macro_name_character(lexer, has_name, name);
        if (character == MACRO_NAME_END) return has_name;
        if (character == MACRO_NAME_SPLICE) continue;
        if (character != MACRO_NAME_CHARACTER) return false;
        has_name = true;
    }
}

#endif
