#ifndef TREE_SITTER_CPP_INITIALIZER_CONDITIONAL_H_
#define TREE_SITTER_CPP_INITIALIZER_CONDITIONAL_H_

#include "tree_sitter/alloc.h"
#include "tree_sitter/parser.h"
#include "pragma.h"
#include "cppTrivia.h"

#include <stdint.h>
#include <string.h>

typedef enum { INITIALIZER_UNKNOWN, INITIALIZER_EMPTY, INITIALIZER_NONEMPTY } InitializerConditionalKind;

#define INITIALIZER_LEAF_BIT UINT32_C(0x80000000)

typedef struct {
    uint32_t position;
    uint8_t kind;
} InitializerConditionalEntry;

typedef struct {
    uint32_t child[2];
    uint8_t bit;
} InitializerConditionalBranch;

typedef struct {
    uint32_t entry;
    bool has_else;
} InitializerConditionalFrame;

typedef struct {
    InitializerConditionalEntry *entries;
    InitializerConditionalBranch *branches;
    uint32_t root;
    uint32_t entry_count;
    uint32_t branch_count;
    uint32_t entry_capacity;
    InitializerConditionalFrame *frames;
    uint32_t frame_count;
    uint32_t frame_capacity;
    bool invalid_directive_order;
    /// The null directives that lookaheads skip as trivia.
    EmptyDirectives *directives;
} InitializerConditionals;

typedef enum { INITIALIZER_CONDITION, INITIALIZER_HEADER, INITIALIZER_REPLACEMENT, INITIALIZER_DIRECTIVE_TEXT } InitializerHeaderMode;

typedef struct {
    InitializerHeaderMode mode;
    bool after_identifier;
    bool argument_start;
    uint32_t call_depth;
} InitializerHeaderContext;

typedef enum { INITIALIZER_IF, INITIALIZER_ELSE, INITIALIZER_ELIF, INITIALIZER_ENDIF, INITIALIZER_INCLUDE, INITIALIZER_DEFINE, INITIALIZER_OTHER, INITIALIZER_INVALID } InitializerDirective;

static bool scan_empty_initializer_tail(InitializerConditionals *state, TSLexer *lexer);
static bool initializer_conditional_accept_header(InitializerConditionals *state, TSLexer *lexer, InitializerDirective directive, bool unmatched_backslash);
static bool initializer_conditional_trivia(InitializerConditionals *state, TSLexer *lexer);
static bool initializer_conditional_splice(TSLexer *lexer);
static InitializerConditionalKind initializer_conditional_lookup(const InitializerConditionals *state, uint32_t position);
static uint32_t initializer_conditional_entry(InitializerConditionals *state, uint32_t position);
static uint32_t initializer_conditional_leaf(const InitializerConditionals *state, uint32_t position);
static uint32_t initializer_conditional_append_entry(InitializerConditionals *state, uint32_t position);
static void initializer_conditional_insert_branch(InitializerConditionals *state, uint32_t position, uint32_t entry, uint8_t bit);
static inline uint8_t initializer_conditional_msb(uint32_t diff);
static void initializer_conditional_push(InitializerConditionals *state, uint32_t entry);
static bool initializer_conditional_nonempty(InitializerConditionals *state);
static InitializerDirective initializer_conditional_directive(TSLexer *lexer, bool *unmatched_backslash);
static bool initializer_conditional_header(TSLexer *lexer, InitializerHeaderMode mode, bool unmatched_backslash);
static bool initializer_conditional_header_operand(TSLexer *lexer, InitializerHeaderContext *context);
static void initializer_conditional_header_identifier(TSLexer *lexer, InitializerHeaderContext *context);
static void initializer_conditional_header_punctuation(InitializerHeaderContext *context, int32_t c);
static void initializer_conditional_pp_number(TSLexer *lexer);
static bool initializer_conditional_separator(TSLexer *lexer);
static void initializer_conditional_literal(TSLexer *lexer, int32_t closing);
static void initializer_conditional_literal_body(TSLexer *lexer, int32_t closing);

static bool scan_empty_initializer_after_keyword(InitializerConditionals *state, TSLexer *lexer, uint32_t position, bool unmatched_backslash) {
    if (state->invalid_directive_order) return false;
    state->frame_count = 0;
    initializer_conditional_push(state, initializer_conditional_entry(state, position));
    if (!initializer_conditional_accept_header(state, lexer, INITIALIZER_IF, unmatched_backslash)) {
        return initializer_conditional_nonempty(state);
    }
    return scan_empty_initializer_tail(state, lexer);
}

static bool scan_empty_initializer_at_line_end(InitializerConditionals *state, TSLexer *lexer, uint32_t position) {
    if (state->invalid_directive_order) return false;
    state->frame_count = 0;
    initializer_conditional_push(state, initializer_conditional_entry(state, position));
    if (!scan_preproc_newline(lexer, false)) return initializer_conditional_nonempty(state);
    return scan_empty_initializer_tail(state, lexer);
}

static bool scan_empty_initializer_tail(InitializerConditionals *state, TSLexer *lexer) {
    TSLexerPosition position;
    for (;;) {
        if (!initializer_conditional_trivia(state, lexer) || lexer->lookahead != '#') {
            return initializer_conditional_nonempty(state);
        }
        lexer->get_position(lexer, &position);
        bool unmatched_backslash = false;
        InitializerDirective directive = initializer_conditional_directive(lexer, &unmatched_backslash);
        if (directive == INITIALIZER_IF) {
            uint32_t entry = initializer_conditional_entry(state, position.bytes);
            if (state->entries[entry].kind == INITIALIZER_NONEMPTY) return initializer_conditional_nonempty(state);
            initializer_conditional_push(state, entry);
        }
        if (!initializer_conditional_accept_header(state, lexer, directive, unmatched_backslash)) {
            return initializer_conditional_nonempty(state);
        }
        if (!state->frame_count) return true;
    }
}

static bool initializer_conditional_accept_header(InitializerConditionals *state, TSLexer *lexer, InitializerDirective directive, bool unmatched_backslash) {
    if (directive == INITIALIZER_INVALID) return false;
    if (directive == INITIALIZER_OTHER || directive == INITIALIZER_INCLUDE || directive == INITIALIZER_DEFINE) {
        InitializerHeaderMode mode = directive == INITIALIZER_INCLUDE ? INITIALIZER_HEADER :
            directive == INITIALIZER_DEFINE ? INITIALIZER_REPLACEMENT : INITIALIZER_DIRECTIVE_TEXT;
        initializer_conditional_header(lexer, mode, unmatched_backslash);
        return true;
    }
    if (directive == INITIALIZER_IF) return initializer_conditional_header(lexer, INITIALIZER_CONDITION, unmatched_backslash);
    if (directive == INITIALIZER_ENDIF) {
        if (initializer_conditional_header(lexer, INITIALIZER_CONDITION, unmatched_backslash)) return false;
        state->entries[state->frames[--state->frame_count].entry].kind = INITIALIZER_EMPTY;
        return true;
    }
    InitializerConditionalFrame *frame = &state->frames[state->frame_count - 1];
    if (frame->has_else) {
        state->invalid_directive_order = true;
        return false;
    }
    frame->has_else = directive == INITIALIZER_ELSE;
    return initializer_conditional_header(lexer, INITIALIZER_CONDITION, unmatched_backslash) != frame->has_else;
}

static bool initializer_conditional_trivia(InitializerConditionals *state, TSLexer *lexer) {
    for (;;) {
        bool newline = false;
        if (!skip_cpp_trivia(lexer, &newline, state->directives, NULL)) return false;
        if (lexer->lookahead != '_') return true;
        if (!scan_pragma_with(lexer, &(PragmaTrivia){empty_directives_skip, state->directives})) return false;
    }
}

static bool initializer_conditional_splice(TSLexer *lexer) {
    lexer->advance(lexer, false);
    return scan_preproc_newline(lexer, false);
}

static InitializerConditionalKind initializer_conditional_lookup(const InitializerConditionals *state, uint32_t position) {
    if (!state->entry_count) return INITIALIZER_UNKNOWN;
    const InitializerConditionalEntry *entry = &state->entries[initializer_conditional_leaf(state, position)];
    return entry->position == position ? (InitializerConditionalKind)entry->kind : INITIALIZER_UNKNOWN;
}

static uint32_t initializer_conditional_entry(InitializerConditionals *state, uint32_t position) {
    if (!state->entry_count) {
        uint32_t first = initializer_conditional_append_entry(state, position);
        state->root = INITIALIZER_LEAF_BIT | first;
        return first;
    }
    uint32_t existing = initializer_conditional_leaf(state, position);
    uint32_t diff = state->entries[existing].position ^ position;
    if (!diff) return existing;
    uint32_t index = initializer_conditional_append_entry(state, position);
    initializer_conditional_insert_branch(state, position, index, initializer_conditional_msb(diff));
    return index;
}

static uint32_t initializer_conditional_leaf(const InitializerConditionals *state, uint32_t position) {
    uint32_t node = state->root;
    while (!(node & INITIALIZER_LEAF_BIT)) {
        const InitializerConditionalBranch *branch = &state->branches[node];
        node = branch->child[(position >> branch->bit) & 1u];
    }
    return node & ~INITIALIZER_LEAF_BIT;
}

static uint32_t initializer_conditional_append_entry(InitializerConditionals *state, uint32_t position) {
    if (state->entry_count == state->entry_capacity) {
        state->entry_capacity = state->entry_capacity ? state->entry_capacity * 2u : 16u;
        state->entries = ts_realloc(state->entries, (size_t)state->entry_capacity * sizeof(*state->entries));
        state->branches = ts_realloc(state->branches, (size_t)state->entry_capacity * sizeof(*state->branches));
    }
    uint32_t index = state->entry_count++;
    state->entries[index] = (InitializerConditionalEntry){.position = position, .kind = INITIALIZER_UNKNOWN};
    return index;
}

static void initializer_conditional_insert_branch(InitializerConditionals *state, uint32_t position,
                                                  uint32_t entry, uint8_t bit) {
    uint32_t *link = &state->root;
    while (!(*link & INITIALIZER_LEAF_BIT)) {
        InitializerConditionalBranch *branch = &state->branches[*link];
        if (branch->bit < bit) break;
        link = &branch->child[(position >> branch->bit) & 1u];
    }
    uint32_t direction = (position >> bit) & 1u;
    uint32_t branch_index = state->branch_count++;
    InitializerConditionalBranch *branch = &state->branches[branch_index];
    branch->bit = bit;
    branch->child[direction] = INITIALIZER_LEAF_BIT | entry;
    branch->child[1u - direction] = *link;
    *link = branch_index;
}

static inline uint8_t initializer_conditional_msb(uint32_t diff) {
#if defined(__GNUC__) || defined(__clang__)
    return (uint8_t)(31u - (unsigned)__builtin_clz(diff));
#else
    uint8_t bit = 0;
    while (diff >>= 1u) bit++;
    return bit;
#endif
}

static void initializer_conditional_push(InitializerConditionals *state, uint32_t entry) {
    if (state->frame_count == state->frame_capacity) {
        state->frame_capacity = state->frame_capacity ? state->frame_capacity * 2 : 16;
        state->frames = ts_realloc(state->frames, state->frame_capacity * sizeof(*state->frames));
    }
    state->frames[state->frame_count++] = (InitializerConditionalFrame){.entry = entry};
}

static bool initializer_conditional_nonempty(InitializerConditionals *state) {
    for (uint32_t i = 0; i < state->frame_count; i++) {
        state->entries[state->frames[i].entry].kind = INITIALIZER_NONEMPTY;
    }
    return false;
}

static InitializerDirective initializer_conditional_directive(TSLexer *lexer, bool *unmatched_backslash) {
    CppDirectiveWord directive = {0};
    if (!scan_cpp_directive_word(lexer, &directive)) return INITIALIZER_INVALID;
    *unmatched_backslash = directive.unmatched_backslash;
    const char *name = directive.keyword;
    if (!name[0]) return INITIALIZER_OTHER;
    if (!strcmp(name, "if") || !strcmp(name, "ifdef") || !strcmp(name, "ifndef")) return INITIALIZER_IF;
    if (!strcmp(name, "else")) return INITIALIZER_ELSE;
    if (!strcmp(name, "elif") || !strcmp(name, "elifdef") || !strcmp(name, "elifndef")) return INITIALIZER_ELIF;
    if (!strcmp(name, "endif")) return INITIALIZER_ENDIF;
    if (!strcmp(name, "include")) return INITIALIZER_INCLUDE;
    if (!strcmp(name, "define")) return INITIALIZER_DEFINE;
    return INITIALIZER_OTHER;
}

// code-gauge-allow functionCognitiveComplexity -- The header loop keeps newline termination and token-role transitions together.
static bool initializer_conditional_header(TSLexer *lexer, InitializerHeaderMode mode, bool unmatched_backslash) {
    bool content = unmatched_backslash;
    InitializerHeaderContext context = {.mode = mode, .argument_start = mode == INITIALIZER_HEADER};
    while (!at_eof(lexer)) {
        if (lexer->lookahead == '\n' || lexer->lookahead == '\r') {
            lexer->advance(lexer, false);
            return content;
        }
        if (lexer->lookahead == '\\') {
            content |= !initializer_conditional_splice(lexer);
        } else if (lexer->lookahead == '/') {
            bool newline = false;
            if (!skip_cpp_comment(lexer, true, &newline)) {
                content = true;
                initializer_conditional_header_punctuation(&context, '/');
            }
        } else if (initializer_conditional_header_operand(lexer, &context)) {
            content = true;
        } else if (preproc_word(lexer->lookahead, false)) {
            initializer_conditional_header_identifier(lexer, &context);
            content = true;
        } else {
            bool token = !is_unicode_whitespace(lexer->lookahead);
            content |= token;
            if (token) initializer_conditional_header_punctuation(&context, lexer->lookahead);
            lexer->advance(lexer, false);
        }
    }
    return content;
}

static bool initializer_conditional_header_operand(TSLexer *lexer, InitializerHeaderContext *context) {
    if (context->mode != INITIALIZER_DIRECTIVE_TEXT &&
        ((lexer->lookahead >= '0' && lexer->lookahead <= '9') || lexer->lookahead == '.')) {
        initializer_conditional_pp_number(lexer);
    } else if (context->mode == INITIALIZER_DIRECTIVE_TEXT && lexer->lookahead == '"') {
        lexer->advance(lexer, false);
        scan_preproc_quote(lexer, '"', false, true);
    } else if ((context->mode != INITIALIZER_DIRECTIVE_TEXT && lexer->lookahead == '\'') ||
               lexer->lookahead == '"' || (context->argument_start && lexer->lookahead == '<')) {
        initializer_conditional_literal(lexer, lexer->lookahead == '<' ? '>' : lexer->lookahead);
    } else {
        return false;
    }
    context->after_identifier = false;
    context->argument_start = false;
    return true;
}

static void initializer_conditional_header_identifier(TSLexer *lexer, InitializerHeaderContext *context) {
    do {
        lexer->advance(lexer, false);
    } while (preproc_word(lexer->lookahead, true));
    context->after_identifier = true;
    context->argument_start = false;
}

static void initializer_conditional_header_punctuation(InitializerHeaderContext *context, int32_t c) {
    if (context->mode != INITIALIZER_CONDITION) {
        context->after_identifier = false;
        context->argument_start = false;
        return;
    }
    if (c == '(') {
        context->argument_start = context->after_identifier;
        if (context->after_identifier || context->call_depth) context->call_depth++;
    } else {
        context->argument_start = c == ',' && context->call_depth;
        if (c == ')' && context->call_depth) context->call_depth--;
    }
    context->after_identifier = false;
}

// code-gauge-allow functionCognitiveComplexity -- The pp-number loop consumes continuations, separators and UCNs in one pass.
static void initializer_conditional_pp_number(TSLexer *lexer) {
    int32_t previous = 0;
    while (!at_eof(lexer)) {
        int32_t c = lexer->lookahead;
        bool exponent_sign = (c == '+' || c == '-') &&
            (previous == 'e' || previous == 'E' || previous == 'p' || previous == 'P');
        if (preproc_word(c, true) || c == '.' || exponent_sign) {
            previous = c;
            lexer->advance(lexer, false);
        } else if (c == '\'') {
            if (!initializer_conditional_separator(lexer)) return;
            previous = 0;
        } else if (c == '\\') {
            lexer->advance(lexer, false);
            if (scan_preproc_newline(lexer, false)) continue;
            bool in_number = true;
            if (!scan_preproc_ucn(lexer, &in_number) || !in_number) return;
            previous = 0;
        } else {
            return;
        }
    }
}

static bool initializer_conditional_separator(TSLexer *lexer) {
    lexer->advance(lexer, false);
    while (lexer->lookahead == '\\') {
        lexer->advance(lexer, false);
        if (scan_preproc_newline(lexer, false)) continue;
        bool in_number = true;
        if (scan_preproc_ucn(lexer, &in_number) && in_number) return true;
        if (!at_eof(lexer)) lexer->advance(lexer, false);
        initializer_conditional_literal_body(lexer, '\'');
        return false;
    }
    if (preproc_word(lexer->lookahead, true)) return true;
    initializer_conditional_literal_body(lexer, '\'');
    return false;
}

static void initializer_conditional_literal(TSLexer *lexer, int32_t closing) {
    lexer->advance(lexer, false);
    initializer_conditional_literal_body(lexer, closing);
}

static void initializer_conditional_literal_body(TSLexer *lexer, int32_t closing) {
    while (!at_eof(lexer) && lexer->lookahead != '\n' && lexer->lookahead != '\r') {
        if (lexer->lookahead == '\\') {
            bool splice = initializer_conditional_splice(lexer);
            if (!splice && closing != '>' && !at_eof(lexer)) lexer->advance(lexer, false);
        } else {
            int32_t c = lexer->lookahead;
            lexer->advance(lexer, false);
            if (c == closing) return;
        }
    }
}

static void delete_initializer_conditionals(InitializerConditionals *state) {
    if (state->entries) ts_free(state->entries);
    if (state->branches) ts_free(state->branches);
    if (state->frames) ts_free(state->frames);
}

#endif
