#ifndef TREE_SITTER_CPP_EMPTY_BODY_WINDOWS_H_
#define TREE_SITTER_CPP_EMPTY_BODY_WINDOWS_H_

#include "emptyDirectives.h"

enum { BODY_WINDOW_LOOKAHEAD = 4096 };

static const char *window_splice_end(const char *slash, const char *end) {
    const char *p = slash + 1;
    while (p < end && directive_horizontal((unsigned char)*p)) ++p;
    if (p == end) return end;
    if (!directive_newline(*p)) return slash;
    char newline = *p++;
    if (p < end && directive_newline(*p) && *p != newline) ++p;
    return p;
}

static const char *window_line_end(const char *p, const char *end) {
    while (p < end && *p != '\n' && *p != '\r') {
        if (*p == '\\' || (*p == '/' && end - p > 1 && p[1] == '*')) return end;
        ++p;
    }
    return p;
}

static const char *window_comment_end(const char *p, const char *end) {
    while (end - p >= 2) {
        if (*p == '\\') return end;
        if (*p == '*' && p[1] == '/') return p + 2;
        ++p;
    }
    return end;
}

// The source view omits the last unit. A suffix that reaches it may still end in a semicolon.
static const char *body_window_trivia(const char *p, const char *end) {
    while (p < end) {
        unsigned char c = (unsigned char)*p;
        if (c >= 128) return end;
        const char *before = p;
        if (c == '\\') p = window_splice_end(p, end);
        else if (pragma_space(c)) ++p;
        else if (c == '#' || (c == '/' && end - p > 1 && p[1] == '/')) p = window_line_end(p, end);
        else if (c == '/' && end - p > 1 && p[1] == '*') p = window_comment_end(p + 2, end);
        if (p == before) break;
    }
    return p;
}

static bool uncertain_head_byte(char c) {
    return c == '/' || c == '#' || c == '\\' || c == '"' || c == '\'' || (unsigned char)c >= 128;
}

static bool plain_boundary_line(const char *p, const char *limit, const char *begin) {
    while (p > limit && p[-1] != '\n' && p[-1] != '\r')
        if (uncertain_head_byte(*--p)) return false;
    if (p == limit) return p == begin;
    while (p > limit && pragma_space((unsigned char)p[-1])) --p;
    return p == begin || (p > limit && p[-1] != '\\');
}

typedef struct {
    DirectiveScan lexical;
    const char *next, *boundary, *plain_end;
    uint32_t parentheses;
    bool directive, parameters;
} BodyBoundary;

static void note_body_punctuation(BodyBoundary *cursor, const char *p) {
    switch (*p) {
        case '#': cursor->directive = true; break;
        case '(': ++cursor->parentheses; break;
        case ')':
            if (cursor->parentheses) --cursor->parentheses;
            cursor->parameters = true;
            break;
        case '{': case '}': case ';':
            if (!cursor->parentheses) {
                cursor->boundary = p + 1;
                cursor->parameters = false;
            }
            break;
    }
}

static void advance_body_boundary(BodyBoundary *cursor, const char *p) {
    unsigned char c = (unsigned char)*p;
    DirectiveScan *scan = &cursor->lexical;
    bool spliced = scan->splice || (scan->pair && scan->pair != c);
    directive_scan_feed(scan, c);
    if (cursor->directive) {
        if (directive_newline(c) && !spliced && scan->mode == SCAN_CODE) cursor->directive = false;
        return;
    }
    if (scan->mode != SCAN_CODE) return;
    note_body_punctuation(cursor, p);
}

// A complete plain token preceding whitespace or punctuation cannot continue into a raw string prefix or digit separator.
static const char *plain_body_prefix(BodyBoundary *cursor, const char *p, const char *end) {
    const char *restart = p;
    for (; p < end && !uncertain_head_byte(*p); ++p) {
        switch (*p) {
            case '(': case ')': case '{': case '}': case ';':
                if (!cursor->directive) note_body_punctuation(cursor, p);
                break;
            case '\r': case '\n':
                cursor->directive = false;
                break;
            case ' ': case '\t':
                break;
            default:
                continue;
        }
        restart = p + 1;
    }
    cursor->plain_end = p;
    return restart;
}

static const char *lexical_body_start(BodyBoundary *cursor, const char *brace) {
    while (cursor->next < brace) {
        DirectiveScan *scan = &cursor->lexical;
        if ((!cursor->plain_end || cursor->next >= cursor->plain_end) &&
            scan->mode == SCAN_CODE && !scan->splice && !scan->pair) {
            const char *after = plain_body_prefix(cursor, cursor->next, brace);
            if (after != cursor->next) {
                cursor->next = after;
                if (after == brace) break;
            }
        }
        advance_body_boundary(cursor, cursor->next++);
    }
    return cursor->parameters || cursor->parentheses ? cursor->boundary : NULL;
}

// Without lexical trivia, reverse-balanced parameter lists identify a preceding declaration boundary.
// Ambiguous boundaries use one shared lexical cursor that advances in source order.
// code-gauge-allow functionCognitiveComplexity -- The backward scan distinguishes parameter groups, ambiguous lexical boundaries and complete object declarations.
static const char *body_window_start(const char *begin, const char *brace, BodyBoundary *cursor) {
    const char *p = brace;
    const char *limit = brace - begin > BODY_WINDOW_LOOKAHEAD ? brace - BODY_WINDOW_LOOKAHEAD : begin;
    unsigned depth = 0;
    bool parameters = false;
    while (p > limit) {
        char c = *--p;
        if (uncertain_head_byte(c)) return lexical_body_start(cursor, brace);
        if (c == ')') { ++depth; parameters = true; }
        if (c == '(' && depth) --depth;
        if (depth || (c != '{' && c != '}' && c != ';')) continue;
        if (!plain_boundary_line(p, limit, begin)) return lexical_body_start(cursor, brace);
        return parameters ? p + 1 : NULL;
    }
    if (limit != begin) return lexical_body_start(cursor, brace);
    return parameters ? begin : NULL;
}

static void add_body_window(DirectiveSpans *windows, uint32_t start, uint32_t end) {
    while (windows->count && windows->items[windows->count - 1].end >= start) {
        DirectiveSpan prev = windows->items[--windows->count];
        if (prev.start < start) start = prev.start;
        if (prev.end > end) end = prev.end;
    }
    directive_spans_push(windows, start, end);
}

static bool plan_body_window(const char *units, const char *brace, const char *end,
                             uint32_t origin, DirectiveSpans *windows, BodyBoundary *cursor) {
    const char *p = brace + 1;
    const char *limit = end - p > BODY_WINDOW_LOOKAHEAD ? p + BODY_WINDOW_LOOKAHEAD : end;
    const char *close = body_window_trivia(p, limit);
    if (close < limit && *close != '}') return true;
    const char *semi = close < limit ? body_window_trivia(close + 1, limit) : limit;
    if (semi < limit && *semi != ';') return true;
    const char *start = body_window_start(units, brace, cursor);
    if (start) {
        uint32_t after = semi == limit ? origin + (uint32_t)(brace - units) + 1 :
            origin + (uint32_t)(semi - units) + 1;
        add_body_window(windows, origin + (uint32_t)(start - units), after);
    }
    return !windows->failed;
}

static bool body_windows(TSLexer *lexer, uint32_t origin, uint32_t input_end, DirectiveSpans *windows) {
    uint32_t count, size;
    const char *units = lexer->peek_units(lexer, &count, &size);
    if (!units || size != 1 || (uint64_t)origin + count + 1 < input_end) return false;
    const char *end = units + count;
    bool pragma = false;
    BodyBoundary cursor = {.lexical = {.beginning = true, .pragma = &pragma}, .next = units, .boundary = units};
    for (const char *p = units; (p = memchr(p, '{', (size_t)(end - p))); ++p)
        if (!plan_body_window(units, p, end, origin, windows, &cursor)) return false;
    return true;
}

static DirectiveUnits window_ascii_run(const char *units, uint32_t size, uint32_t count) {
    DirectiveUnits run = {0};
    while (run.consumed < count) {
        uint32_t c = directive_unit(units, size, run.consumed);
        if (c >= 128) break;
        if (c == '\n') { ++run.line_feeds; run.tail = 0; } else ++run.tail;
        ++run.consumed;
    }
    return run;
}

static void advance_to_body_window(TSLexer *lexer, uint32_t end) {
    TSLexerPosition at;
    lexer->get_position(lexer, &at);
    while (at.bytes < end && !pragma_eof(lexer)) {
        uint32_t count, size;
        const char *units = lexer->peek_units(lexer, &count, &size);
        if (size && count > (end - at.bytes) / size) count = (end - at.bytes) / size;
        DirectiveUnits run = window_ascii_run(units, size, count);
        if (run.consumed) lexer->advance_units(lexer, run.consumed, run.line_feeds, run.tail);
        else lexer->advance(lexer, false);
        lexer->get_position(lexer, &at);
    }
}

#endif
