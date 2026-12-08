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

static const char *window_quote_end(const char *p, const char *end) {
    char quote = *p++;
    while (p < end) {
        char c = *p++;
        if (c == quote) return p;
        if (c == '\\' && p < end) ++p;
    }
    return NULL;
}

static bool raw_close_before_quote(const char *line, const char *quote) {
    const char *p = quote;
    while (p > line && quote - p <= 16) {
        unsigned char c = (unsigned char)*--p;
        if (c == ')') return true;
        if (c <= ' ' || c == '(' || c == '\\') break;
    }
    return false;
}

// A reverse search can enter a line inside a raw string or block comment. Either can end on this line.
static bool may_close_multiline_token(const char *line, const char *end) {
    for (const char *p = line; p < end; ++p) {
        if (*p == '/' && p > line && p[-1] == '*') return true;
        if (*p == '"' && raw_close_before_quote(line, p)) return true;
    }
    return false;
}

static const char *simple_window_token(const char *p, const char *end) {
    char c = *p++;
    if (c == '\\' || (c == 'R' && p < end && *p == '"')) return NULL;
    if (c == '"' || c == '\'') return window_quote_end(p - 1, end);
    if (c != '/' || p == end) return p;
    if (*p == '/') return end;
    return *p == '*' ? NULL : p;
}

static bool window_line_punctuation(const char *line, const char *end, uint16_t *positions, unsigned *count) {
    if (may_close_multiline_token(line, end)) return false;
    const char *p = line;
    while (p < end && pragma_space((unsigned char)*p)) ++p;
    bool directive = p < end && *p == '#';
    while (p < end) {
        if (!directive && (*p == '(' || *p == ')' || *p == '{' || *p == '}' || *p == ';'))
            positions[(*count)++] = (uint16_t)(p - line);
        p = simple_window_token(p, end);
        if (!p) return false;
    }
    return true;
}

static const char *previous_window_line(const char *begin, const char *limit, const char *line) {
    if (line == begin) return line;
    const char *previous = line - 1;
    if (previous > begin && directive_newline(previous[-1]) && previous[-1] != *previous) --previous;
    const char *tail = previous;
    while (tail > limit && directive_horizontal((unsigned char)tail[-1])) --tail;
    if (tail <= limit && limit != begin) return NULL;
    return tail > begin && tail[-1] == '\\' ? NULL : previous;
}

static bool preceding_body_boundary(char c, unsigned *depth, bool *parameters) {
    switch (c) {
        case ')': ++*depth; *parameters = true; return false;
        case '(': if (*depth) --*depth; return false;
        default: return !*depth;
    }
}

// code-gauge-allow functionCognitiveComplexity -- A backward line walk carries the parenthesis depth through complete lexical lines and falls back at ambiguous boundaries.
static const char *local_declaration_start(const char *begin, const char *limit, const char *brace) {
    const char *end = brace;
    unsigned depth = 0;
    bool parameters = false;
    uint16_t positions[BODY_WINDOW_LOOKAHEAD];
    while (end > limit) {
        const char *line = end;
        while (line > limit && !directive_newline(line[-1])) --line;
        if (line == limit && limit != begin) break;
        unsigned count = 0;
        const char *previous = previous_window_line(begin, limit, line);
        if (!previous || !window_line_punctuation(line, end, positions, &count)) break;
        while (count) {
            const char *p = line + positions[--count];
            if (preceding_body_boundary(*p, &depth, &parameters)) return parameters ? p + 1 : NULL;
        }
        if (line == begin) return parameters ? begin : NULL;
        end = previous;
    }
    return begin;
}

// Without lexical trivia, reverse-balanced parameter lists identify a preceding declaration boundary.
// Lines with single-line trivia can supply a local boundary. Multiline uncertainty takes the full token path.
// code-gauge-allow functionCognitiveComplexity -- The backward scan distinguishes parameter groups, ambiguous lexical boundaries and complete object declarations.
static const char *body_window_start(const char *begin, const char *brace) {
    const char *p = brace;
    const char *limit = brace - begin > BODY_WINDOW_LOOKAHEAD ? brace - BODY_WINDOW_LOOKAHEAD : begin;
    unsigned depth = 0;
    bool parameters = false;
    while (p > limit) {
        char c = *--p;
        if (uncertain_head_byte(c)) return local_declaration_start(begin, limit, brace);
        if (c == ')') { ++depth; parameters = true; }
        if (c == '(' && depth) --depth;
        if (depth || (c != '{' && c != '}' && c != ';')) continue;
        if (!plain_boundary_line(p, limit, begin)) return local_declaration_start(begin, limit, brace);
        return parameters ? p + 1 : NULL;
    }
    return parameters || limit != begin ? begin : NULL;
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
                             uint32_t origin, DirectiveSpans *windows) {
    const char *p = brace + 1;
    const char *limit = end - p > BODY_WINDOW_LOOKAHEAD ? p + BODY_WINDOW_LOOKAHEAD : end;
    const char *close = body_window_trivia(p, limit);
    if (close < limit && *close != '}') return true;
    const char *semi = close < limit ? body_window_trivia(close + 1, limit) : limit;
    if (semi < limit && *semi != ';') return true;
    const char *start = body_window_start(units, brace);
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
    for (const char *p = units; (p = memchr(p, '{', (size_t)(end - p))); ++p)
        if (!plan_body_window(units, p, end, origin, windows)) return false;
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
