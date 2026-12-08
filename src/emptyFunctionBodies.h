#ifndef TREE_SITTER_CPP_EMPTY_FUNCTION_BODIES_H_
#define TREE_SITTER_CPP_EMPTY_FUNCTION_BODIES_H_

#include "emptyBodyWindows.h"

// Joining the definition and initializer parses at every declarator also forks recovery in unrelated declarations.
// These byte ranges enable that grammar choice only for a declarator followed by an empty body and a semicolon.

enum HeadToken {
    HEAD_WORD = 256,
    HEAD_MACRO,
    HEAD_TYPE_GROUP,
    HEAD_QUALIFIER,
    HEAD_OPERATOR,
    HEAD_SCOPE,
    HEAD_ARROW,
    HEAD_GROUP,
    HEAD_LITERAL,
    HEAD_REQUIRES,
    HEAD_DIRECTIVE
};
typedef struct {
    int kind;
    uint32_t before, start, index, end_index;
} HeadPiece;
typedef struct {
    HeadPiece *items;
    uint32_t count, capacity;
} HeadPieces;

static bool is_head_name_word(int kind) {
    return kind == HEAD_WORD || kind == HEAD_MACRO;
}

static uint32_t template_name(const HeadPiece *p, uint32_t end) {
    uint32_t depth = 1;
    for (uint32_t i = end; i > 0;) {
        --i;
        if (p[i].kind == '>') ++depth;
        if (p[i].kind == '<' && !--depth) return i && is_head_name_word(p[i - 1].kind) ? i - 1 : end;
    }
    return end;
}

static bool is_literal_operator(const HeadPiece *p, uint32_t i) {
    return i >= 2 && p[i - 1].kind == HEAD_LITERAL && p[i - 2].kind == HEAD_OPERATOR;
}

static bool head_name(const HeadPiece *p, uint32_t end, uint32_t *start) {
    if (!end) return false;
    uint32_t i = end - 1;
    if (p[i].kind == '>') i = template_name(p, i);
    if (p[i].kind == HEAD_GROUP && i && p[i - 1].kind == HEAD_OPERATOR) --i;
    if (p[i].kind != HEAD_GROUP && !is_head_name_word(p[i].kind) && p[i].kind != HEAD_OPERATOR) {
        while (i && p[i].kind != HEAD_OPERATOR) --i;
        if (p[i].kind != HEAD_OPERATOR) return false;
    }
    if (is_literal_operator(p, i)) i -= 2;
    if (i && (p[i - 1].kind == HEAD_OPERATOR || p[i - 1].kind == '~')) --i;
    *start = i;
    return true;
}

static uint32_t before_trailing_return_or_constraint(const HeadPiece *p, uint32_t i) {
    for (uint32_t j = 0; j < i; ++j) {
        if ((p[j].kind == HEAD_ARROW && (!j || p[j - 1].kind != HEAD_OPERATOR)) ||
            (p[j].kind == HEAD_REQUIRES && j && (p[j - 1].kind == HEAD_GROUP || p[j - 1].kind == HEAD_QUALIFIER || p[j - 1].kind == '&' || p[j - 1].kind == ']'))) {
            return j;
        }
    }
    return i;
}

static uint32_t before_attribute(const HeadPiece *p, uint32_t end) {
    for (uint32_t i = end - 2; i >= 2; --i) {
        if (p[i - 2].kind == '[' && p[i - 1].kind == '[') return i - 2;
    }
    return 0;
}

static uint32_t before_macro_suffix(const HeadPiece *p, uint32_t i) {
    uint32_t end = i;
    if (end && p[end - 1].kind == HEAD_GROUP) --end;
    uint32_t first = end;
    while (first && p[first - 1].kind == HEAD_MACRO) --first;
    if (!first || first == end) return i;
    switch (p[first - 1].kind) {
        case HEAD_GROUP: return first >= 2 && p[first - 2].kind == HEAD_TYPE_GROUP ? i : first;
        case HEAD_QUALIFIER: case '&': case ']': return first;
        default: return i;
    }
}

static uint32_t before_function_suffix(HeadPieces *head) {
    HeadPiece *p = head->items;
    uint32_t i = head->count;
    i = before_trailing_return_or_constraint(p, i);
    for (;;) {
        uint32_t annotation = before_macro_suffix(p, i);
        if (annotation < i) {
            i = annotation;
            continue;
        }
        if (i && (p[i - 1].kind == HEAD_QUALIFIER || p[i - 1].kind == '&')) {
            --i;
            continue;
        }
        if (i >= 2 && p[i - 1].kind == HEAD_GROUP && p[i - 2].kind == HEAD_QUALIFIER) {
            i -= 2;
            continue;
        }
        if (i >= 4 && p[i - 1].kind == ']' && p[i - 2].kind == ']') {
            i = before_attribute(p, i);
            continue;
        }
        break;
    }
    return i;
}

static uint32_t before_pointer_operators(const HeadPiece *p, uint32_t name) {
    for (;;) {
        uint32_t j = name;
        while (j && p[j - 1].kind == HEAD_QUALIFIER) --j;
        if (!j || (p[j - 1].kind != '*' && p[j - 1].kind != '&')) break;
        name = j - 1;
    }
    return name;
}

static bool same_head_name(DirectiveBuffer *buffer, HeadPiece a, HeadPiece b) {
    if (!is_head_name_word(a.kind) || !is_head_name_word(b.kind)) return false;
    DirectiveInput left = {.buffer = buffer, .index = a.index, .byte = a.start};
    DirectiveInput right = {.buffer = buffer, .index = b.index, .byte = b.start};
    while (left.index < a.end_index && right.index < b.end_index) {
        if (directive_next(&left) != directive_next(&right)) return false;
    }
    return left.index == a.end_index && right.index == b.end_index;
}

static bool head_span(HeadPieces *head, DirectiveBuffer *buffer, DirectiveSpan *out) {
    const HeadPiece *p = head->items;
    uint32_t i = before_function_suffix(head);
    uint32_t name;
    if (!i || p[i - 1].kind != HEAD_GROUP || !head_name(p, i - 1, &name)) return false;
    uint32_t member = name;
    bool special_member = p[name].kind == HEAD_OPERATOR || p[name].kind == '~';
    while (name >= 2 && p[name - 1].kind == HEAD_SCOPE) {
        uint32_t qualifier;
        if (!head_name(p, name - 1, &qualifier)) break;
        special_member |= p[qualifier].kind == HEAD_OPERATOR ||
            (name == member && same_head_name(buffer, p[qualifier], p[member]));
        if (qualifier == 0 && name == 2 && !special_member) {
            --name;
            break;
        }
        name = qualifier;
    }
    if (name && p[name - 1].kind == HEAD_SCOPE) --name;
    name = before_pointer_operators(p, name);
    if (name && (p[name - 1].kind == ':' || p[name - 1].kind == ',' || p[name - 1].kind == '=')) return false;
    *out = (DirectiveSpan){p[name].before, p[name].start + 1};
    return true;
}

static bool head_word_suffix(DirectiveInput from, const DirectiveInput *end, const char *suffix) {
    while (*suffix && directive_next(&from) == *suffix) ++suffix;
    return !*suffix && from.index == end->index;
}

static bool macro_case_word(int32_t first, DirectiveInput suffix, uint32_t end) {
    bool upper = first >= 'A' && first <= 'Z';
    if (!upper && first != '_') return false;
    while (suffix.index < end) {
        int32_t next = directive_next(&suffix);
        if (next >= 'A' && next <= 'Z') upper = true;
        else if (next != '_' && !(next >= '0' && next <= '9')) return false;
    }
    return upper;
}

static int head_word(DirectiveInput *in, int32_t c) {
    DirectiveInput suffix = *in;
    DirectiveWord token = directive_word(in, c, false, true, false);
    if (directive_peek(in) == '"' && gnu_raw_string_prefix(&token.raw) && directive_raw(in)) return HEAD_LITERAL;
    const char *word = token.directive;
    if (!strcmp(word, "operator")) return HEAD_OPERATOR;
    if (!strcmp(word, "requires")) return HEAD_REQUIRES;
    if (!strcmp(word, "const") || !strcmp(word, "volatile") || !strcmp(word, "override") || !strcmp(word, "final") ||
        !strcmp(word, "noexcept") || !strcmp(word, "throw") || (c == '_' && head_word_suffix(suffix, in, "_attribute__")) ||
        !strcmp(word, "__attribute") || !strcmp(word, "__restrict") || !strcmp(word, "__restrict__") ||
        !strcmp(word, "restrict"))
        return HEAD_QUALIFIER;
    if (!strcmp(word, "decltype") || !strcmp(word, "typeof") || !strcmp(word, "__typeof__") || !strcmp(word, "__declspec"))
        return HEAD_TYPE_GROUP;
    return macro_case_word(c, suffix, in->index) ? HEAD_MACRO : HEAD_WORD;
}

static void skip_head_directive(DirectiveInput *in) {
    int32_t c;
    while ((c = directive_next(in)) >= 0 && c != '\n') {
        if (c == '/' && (directive_peek(in) == '/' || directive_peek(in) == '*')) {
            bool line;
            directive_comment(in, &line);
            if (line) break;
        } else if (preproc_word(c, false) || (c >= '0' && c <= '9')) {
            directive_word(in, c, true, false, false);
        } else if ((c == '"' || c == '\'') && directive_quoted(in, c)) break;
    }
}

static int head_token(DirectiveInput *in, int32_t c) {
    if (c == '#') {
        skip_head_directive(in);
        return HEAD_DIRECTIVE;
    }
    if (preproc_word(c, false) || (c >= '0' && c <= '9'))
        c = head_word(in, c);
    else if (c == '"' || c == '\'') {
        directive_quoted(in, c);
        c = HEAD_LITERAL;
    } else if (c == ':' && directive_peek(in) == ':') {
        directive_next(in);
        c = HEAD_SCOPE;
    } else if (c == '-' && directive_peek(in) == '>') {
        directive_next(in);
        c = HEAD_ARROW;
    }
    return c;
}

static void discard_consumed_head_input(DirectiveInput *in) {
    if (in->index < DIRECTIVE_PAGE_SIZE) return;
    DirectiveBuffer *buffer = in->buffer;
    uint32_t byte = in->byte;
    directive_shift(buffer, in->index);
    *in = (DirectiveInput){.buffer = buffer, .byte = byte, .previous_byte = byte, .before_previous_byte = byte};
}

typedef struct {
    uint32_t parent;
    HeadPiece group;
} HeadGroup;

typedef struct {
    HeadGroup *items;
    uint32_t count, capacity;
} HeadGroups;

static int32_t next_head_token(DirectiveInput *in, HeadPiece *piece, bool can_discard) {
    for (;;) {
        if (can_discard) discard_consumed_head_input(in);
        piece->index = in->index;
        piece->start = in->byte;
        int32_t c = directive_next(in);
        if (c < 0) return c;
        if (pragma_space(c)) continue;
        if (c != '/' || (directive_peek(in) != '/' && directive_peek(in) != '*')) return head_token(in, c);
        bool line;
        directive_comment(in, &line);
    }
}

typedef struct {
    DirectiveSpan span;
    enum { NO_BODY, OPEN_BODY, CLOSED_BODY } state;
} EmptyBody;

static void record_empty_body(EmptyBody *body, HeadPiece piece, HeadPieces *head, DirectiveBuffer *buffer) {
    if (piece.kind == '}' && body->state == OPEN_BODY)
        body->state = CLOSED_BODY;
    else
        body->state = piece.kind == '{' && head_span(head, buffer, &body->span) ? OPEN_BODY : NO_BODY;
}

static bool open_head_group(HeadGroups *groups, const HeadPieces *head, uint32_t *scope, HeadPiece piece) {
    if (!directive_grow_items((void **)&groups->items, groups->count, &groups->capacity, sizeof(*groups->items))) return false;
    groups->items[groups->count++] = (HeadGroup){*scope, {HEAD_GROUP, piece.before, piece.start}};
    *scope = head->count;
    return true;
}

static HeadPiece close_head_group(HeadGroups *groups, HeadPieces *head, uint32_t *scope) {
    HeadGroup frame = groups->items[--groups->count];
    head->count = *scope;
    *scope = frame.parent;
    return frame.group;
}

static bool append_head_piece(HeadPieces *head, uint32_t scope, HeadPiece piece, EmptyBody *body,
                              EmptyDirectives *ranges, DirectiveBuffer *buffer) {
    HeadPieces local = {.items = head->items ? head->items + scope : NULL, .count = head->count - scope};
    if (piece.kind == ';' && body->state == CLOSED_BODY)
        directive_set_range(ranges, buffer, &ranges->starts, body->span.start, body->span.end);
    record_empty_body(body, piece, &local, buffer);
    if (piece.kind == ';' || piece.kind == '{' || piece.kind == '}') {
        head->count = scope;
        return true;
    }
    if (!directive_grow_items((void **)&head->items, head->count, &head->capacity, sizeof(*head->items))) return false;
    head->items[head->count++] = piece;
    return true;
}

static uint32_t merge_reached_windows(const DirectiveSpans *windows, uint32_t *window, uint32_t byte, uint32_t limit) {
    while (windows && *window + 1 < windows->count && windows->items[*window + 1].start <= byte)
        limit = windows->items[++*window].end;
    return limit;
}

// code-gauge-allow functionCognitiveComplexity -- The token loop keeps parenthesis frames and pending empty bodies synchronized as declaration windows overlap.
static void scan_function_window(DirectiveInput *input, EmptyDirectives *ranges, uint32_t limit,
                                 const DirectiveSpans *windows, uint32_t *window) {
    DirectiveInput in = *input;
    HeadPieces head = {0};
    HeadGroups groups = {0};
    EmptyBody body = {0};
    uint32_t end = in.byte, scope = 0;
    for (;;) {
        limit = merge_reached_windows(windows, window, in.byte, limit);
        if (in.byte >= limit && body.state == NO_BODY) break;
        HeadPiece piece = {.before = end};
        int32_t token = next_head_token(&in, &piece, !head.count && !groups.count);
        if (token < 0) break;
        piece.kind = token;
        piece.end_index = in.index;
        end = in.byte;
        if (token == HEAD_DIRECTIVE) continue;
        if (token == '(') {
            if (!open_head_group(&groups, &head, &scope, piece)) break;
            body.state = NO_BODY;
            continue;
        }
        if (token == ')' && groups.count) piece = close_head_group(&groups, &head, &scope);
        if (!append_head_piece(&head, scope, piece, &body, ranges, in.buffer)) break;
    }
    free(groups.items);
    free(head.items);
    *input = in;
}

static void empty_function_ranges(TSLexer *lexer, EmptyDirectives *ranges, uint32_t input_end) {
    TSLexerPosition at;
    lexer->get_position(lexer, &at);
    DirectiveBuffer buffer = {.lexer = lexer, .fill_byte = at.bytes, .spaced_splices = true};
    DirectiveInput in = {.buffer = &buffer, .byte = at.bytes};
    DirectiveSpans windows = {0};
    if (!body_windows(lexer, at.bytes, input_end, &windows)) {
        scan_function_window(&in, ranges, UINT32_MAX, NULL, NULL);
    } else for (uint32_t i = 0; i < windows.count; ++i) {
        DirectiveSpan span = windows.items[i];
        if (span.start > buffer.fill_byte) {
            directive_release(&buffer);
            advance_to_body_window(lexer, span.start);
            lexer->get_position(lexer, &at);
            buffer = (DirectiveBuffer){.lexer = lexer, .fill_byte = at.bytes, .spaced_splices = true};
            in = (DirectiveInput){.buffer = &buffer, .byte = at.bytes};
        }
        while (in.byte < span.start && directive_has(&in, in.index)) directive_physical_next(&in);
        scan_function_window(&in, ranges, span.end, &windows, &i);
    }
    free(windows.items);
    directive_release(&buffer);
}

#endif
