#ifndef TREE_SITTER_CPP_UNBALANCED_GROUPS_H_
#define TREE_SITTER_CPP_UNBALANCED_GROUPS_H_

#include "tree_sitter/parser.h"
#include "pragma.h"
#include "functionMacro.h"
#include "emptyDirectives.h"
#include "macroProof.h"

#include <stdbool.h>
#include <stdint.h>
#include <stdlib.h>

/**
 * Remembers what lookahead checks found unclosed before the end of the input, so that each later check reaching the
 * same opening stops at once instead of reading to the end again. `memo` marks the byte of each opening delimiter
 * whose group failed, and its trace holds the delimiters still open in the group being read. A delimiter still open
 * where a read fails opens a group that fails on its own, since its read meets the same failure no later.
 * `angles` holds the `<` still open in a template argument scan with the group depth each opened at.
 * `open_base_clause` is one more than the first byte from which a tag base clause runs to the end of the input.
 * `directives`, when set, are the empty directives the reads skip.
 */
typedef struct {
    uint32_t byte, depth;
} UnbalancedAngle;
typedef struct {
    EmptyDirectives *directives;
    MacroProofMemo memo;
    UnbalancedAngle *angles;
    uint32_t angle_count, angle_capacity, open_base_clause;
    bool reading, lost;
} UnbalancedGroups;

static bool observe_unbalanced_group(TSLexer *lexer, void *payload);
static UnbalancedGroups *unbalanced_groups_of(const PragmaTrivia *trivia);
static bool unbalanced_group_known(UnbalancedGroups *groups, uint32_t start);
static void unbalanced_group_begin(UnbalancedGroups *groups, uint32_t start);
static void unbalanced_group_open(UnbalancedGroups *groups, uint32_t byte);
static void unbalanced_group_finish(UnbalancedGroups *groups, bool balanced);
static void unbalanced_angle_open(UnbalancedGroups *groups, uint32_t byte, uint32_t depth);
static void unbalanced_angles_finish(UnbalancedGroups *groups, bool closed);
static uint32_t lexer_byte(const TSLexer *lexer);

/// Reads the group after its opening delimiter at byte `start`, through `trivia` built on `observe_unbalanced_group`.
static bool unbalanced_group_contents(TSLexer *lexer, const PragmaTrivia *trivia, int32_t open, int32_t close, uint32_t start) {
    UnbalancedGroups *groups = unbalanced_groups_of(trivia);
    if (!groups) return function_macro_group_contents(lexer, open, close, NULL, NULL, false, true, trivia) == MACRO_GROUP_BALANCED;
    if (unbalanced_group_known(groups, start)) return false;
    unbalanced_group_begin(groups, start);
    groups->reading = true;
    bool balanced = function_macro_group_contents(lexer, open, close, NULL, NULL, false, true, trivia) == MACRO_GROUP_BALANCED;
    groups->reading = false;
    unbalanced_group_finish(groups, balanced);
    return balanced;
}

static bool observe_unbalanced_group(TSLexer *lexer, void *payload) {
    UnbalancedGroups *groups = payload;
    if (groups->directives && empty_directives_skip(lexer, groups->directives)) return true;
    if (!groups->reading) return false;
    int32_t c = lexer->lookahead;
    if (c == '(' || c == '[' || c == '{') unbalanced_group_open(groups, lexer_byte(lexer));
    else if ((c == ')' || c == ']' || c == '}') && groups->memo.length) groups->memo.length--;
    return false;
}

static UnbalancedGroups *unbalanced_groups_of(const PragmaTrivia *trivia) {
    return trivia && trivia->skip_empty == observe_unbalanced_group ? trivia->empty_context : NULL;
}

static bool unbalanced_group_known(UnbalancedGroups *groups, uint32_t start) {
    MacroProofPage *page = groups ? macro_proof_page(&groups->memo, start, false) : NULL;
    return page && page->values[start & 255];
}

static void unbalanced_group_begin(UnbalancedGroups *groups, uint32_t start) {
    groups->memo.length = 0;
    groups->lost = false;
    unbalanced_group_open(groups, start);
}

static void unbalanced_group_open(UnbalancedGroups *groups, uint32_t byte) {
    uint32_t length = groups->memo.length;
    macro_proof_append(&groups->memo, (MacroProofKey){.byte = byte});
    groups->lost |= groups->memo.length == length;
}

static void unbalanced_group_finish(UnbalancedGroups *groups, bool balanced) {
    MacroProofMemo *memo = &groups->memo;
    for (uint32_t i = 0; !balanced && !groups->lost && i < memo->length; i++) {
        MacroProofPage *page = macro_proof_page(memo, memo->trace[i].byte, true);
        if (page) page->values[memo->trace[i].byte & 255] = 1;
    }
    memo->length = 0;
}

static void unbalanced_angle_open(UnbalancedGroups *groups, uint32_t byte, uint32_t depth) {
    if (groups->angle_count == groups->angle_capacity) {
        uint32_t capacity = groups->angle_capacity ? groups->angle_capacity * 2 : 16;
        UnbalancedAngle *angles = realloc(groups->angles, capacity * sizeof *angles);
        if (!angles) {
            groups->lost = true;
            return;
        }
        groups->angles = angles;
        groups->angle_capacity = capacity;
    }
    groups->angles[groups->angle_count++] = (UnbalancedAngle){byte, depth};
}

static void unbalanced_angles_finish(UnbalancedGroups *groups, bool closed) {
    for (uint32_t i = 0; !closed && !groups->lost && i < groups->angle_count; i++) {
        MacroProofPage *page = macro_proof_page(&groups->memo, groups->angles[i].byte, true);
        if (page) page->values[groups->angles[i].byte & 255] = 1;
    }
    groups->angle_count = 0;
}

static inline void unbalanced_groups_destroy(UnbalancedGroups *groups) {
    macro_proof_destroy(&groups->memo);
    free(groups->angles);
}

static uint32_t lexer_byte(const TSLexer *lexer) {
    TSLexerPosition position;
    lexer->get_position(lexer, &position);
    return position.bytes;
}

#endif // TREE_SITTER_CPP_UNBALANCED_GROUPS_H_
