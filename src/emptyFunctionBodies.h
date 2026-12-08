#ifndef TREE_SITTER_CPP_EMPTY_FUNCTION_BODIES_H_
#define TREE_SITTER_CPP_EMPTY_FUNCTION_BODIES_H_

#include "emptyDirectives.h"

// Joining the definition and initializer parses at every declarator also forks recovery in unrelated declarations.
// These byte ranges enable that grammar choice only for a declarator followed by an empty body and a semicolon.

enum HeadToken {
    HEAD_WORD = 256,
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
    uint32_t before, start;
} HeadPiece;
typedef struct {
    HeadPiece *items;
    uint32_t count, capacity;
} HeadPieces;

static uint32_t template_name(const HeadPiece *p, uint32_t end) {
    uint32_t depth = 1;
    for (uint32_t i = end; i > 0;) {
        --i;
        if (p[i].kind == '>') ++depth;
        if (p[i].kind == '<' && !--depth) return i && p[i - 1].kind == HEAD_WORD ? i - 1 : end;
    }
    return end;
}

static bool head_name(const HeadPiece *p, uint32_t end, uint32_t *start) {
    if (!end) return false;
    uint32_t i = end - 1;
    if (p[i].kind == '>') i = template_name(p, i);
    if (p[i].kind == HEAD_GROUP && i && p[i - 1].kind == HEAD_OPERATOR) --i;
    if (p[i].kind != HEAD_GROUP && p[i].kind != HEAD_WORD && p[i].kind != HEAD_OPERATOR) {
        while (i && p[i].kind != HEAD_OPERATOR) --i;
        if (p[i].kind != HEAD_OPERATOR) return false;
    }
    if (i && (p[i - 1].kind == HEAD_OPERATOR || p[i - 1].kind == '~')) --i;
    *start = i;
    return true;
}

static uint32_t before_trailing_return_or_constraint(const HeadPiece *p, uint32_t i) {
    for (uint32_t j = 0; j < i; ++j) {
        if ((p[j].kind == HEAD_ARROW && (!j || p[j - 1].kind != HEAD_OPERATOR)) ||
            (p[j].kind == HEAD_REQUIRES && j && (p[j - 1].kind == HEAD_GROUP || p[j - 1].kind == HEAD_QUALIFIER))) {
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

static uint32_t before_function_suffix(HeadPieces *head) {
    HeadPiece *p = head->items;
    uint32_t i = head->count;
    i = before_trailing_return_or_constraint(p, i);
    for (;;) {
        while (i && (p[i - 1].kind == HEAD_QUALIFIER || p[i - 1].kind == '&')) --i;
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

static bool head_span(HeadPieces *head, DirectiveSpan *out) {
    const HeadPiece *p = head->items;
    uint32_t i = before_function_suffix(head);
    uint32_t name;
    if (!i || p[i - 1].kind != HEAD_GROUP || !head_name(p, i - 1, &name)) return false;
    while (name >= 2 && p[name - 1].kind == HEAD_SCOPE) {
        uint32_t qualifier;
        if (!head_name(p, name - 1, &qualifier)) break;
        name = qualifier;
    }
    name = before_pointer_operators(p, name);
    if (name && (p[name - 1].kind == ':' || p[name - 1].kind == ',' || p[name - 1].kind == '=')) return false;
    *out = (DirectiveSpan){p[name].before, p[name].start + 1};
    return true;
}

static int head_word(DirectiveInput *in, int32_t c) {
    DirectiveWord token = directive_word(in, c, false, true, false);
    if (directive_peek(in) == '"' && gnu_raw_string_prefix(&token.raw) && directive_raw(in)) return HEAD_LITERAL;
    const char *word = token.directive;
    if (!strcmp(word, "operator")) return HEAD_OPERATOR;
    if (!strcmp(word, "requires")) return HEAD_REQUIRES;
    if (!strcmp(word, "const") || !strcmp(word, "volatile") || !strcmp(word, "override") || !strcmp(word, "final") ||
        !strcmp(word, "noexcept") || !strcmp(word, "throw"))
        return HEAD_QUALIFIER;
    return HEAD_WORD;
}

static int head_token(DirectiveInput *in, int32_t c) {
    if (c == '#') {
        while ((c = directive_next(in)) >= 0 && c != '\n') {
        }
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
    uint32_t depth;
    HeadPiece group;
} HeadGroups;

static bool complete_head_piece(HeadGroups *groups, HeadPiece *piece) {
    if (piece->kind == '(') {
        if (!groups->depth) groups->group = (HeadPiece){HEAD_GROUP, piece->before, piece->start};
        groups->depth++;
        return false;
    }
    if (!groups->depth) return true;
    if (piece->kind != ')' || --groups->depth) return false;
    *piece = groups->group;
    return true;
}

static int32_t next_head_token(DirectiveInput *in, uint32_t *start) {
    for (;;) {
        discard_consumed_head_input(in);
        *start = in->byte;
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

static void record_empty_body(EmptyBody *body, HeadPiece piece, HeadPieces *head, DirectiveSpans *ranges) {
    if (piece.kind == ';' && body->state == CLOSED_BODY) directive_spans_push(ranges, body->span.start, body->span.end);
    if (piece.kind == '}' && body->state == OPEN_BODY)
        body->state = CLOSED_BODY;
    else
        body->state = piece.kind == '{' && head_span(head, &body->span) ? OPEN_BODY : NO_BODY;
}

static void empty_function_ranges(TSLexer *lexer, DirectiveSpans *ranges) {
    TSLexerPosition position;
    lexer->get_position(lexer, &position);
    DirectiveBuffer buffer = {.lexer = lexer, .fill_byte = position.bytes, .spaced_splices = true};
    DirectiveInput in = {.buffer = &buffer, .byte = position.bytes};
    HeadPieces head = {0};
    HeadGroups groups = {0};
    EmptyBody body = {0};
    uint32_t end = position.bytes, start;
    int32_t token;
    while ((token = next_head_token(&in, &start)) >= 0) {
        if (token == HEAD_DIRECTIVE && groups.depth) continue;
        HeadPiece piece = {token, end, start};
        end = in.byte;
        if (!complete_head_piece(&groups, &piece)) continue;
        record_empty_body(&body, piece, &head, ranges);
        if (piece.kind == ';' || piece.kind == '{' || piece.kind == '}' || piece.kind == HEAD_DIRECTIVE) {
            head.count = 0;
        } else {
            if (!directive_grow_items((void **)&head.items, head.count, &head.capacity, sizeof(*head.items))) break;
            head.items[head.count++] = piece;
        }
    }
    free(head.items);
    directive_release(&buffer);
}

static bool empty_function_start(const DirectiveSpans *ranges, uint32_t at) {
    uint32_t lo = 0, hi = ranges->count;
    while (lo < hi) {
        uint32_t mid = lo + (hi - lo) / 2;
        if (ranges->items[mid].end <= at)
            lo = mid + 1;
        else
            hi = mid;
    }
    return lo < ranges->count && ranges->items[lo].start <= at;
}
#endif
