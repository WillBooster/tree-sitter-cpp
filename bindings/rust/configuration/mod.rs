//! C++ source as written or selected with a set of macro definitions.

mod condition;
mod lexical;
mod macros;
#[cfg(all(feature = "web", target_arch = "wasm32", target_os = "unknown"))]
mod web;

use lexical::{Kind, Lexer, Line, Token};
use macros::Macros;
use std::{collections::HashSet, ops::Range};

use tree_sitter::SourceView;

/// Selects C++ semantics: alternative tokens are operators. The C crate holds the same module and
/// differs in this constant and in the documented examples.
const CPLUSPLUS: bool = true;

#[derive(Debug)]
pub struct Projection<'a> {
    pub view: SourceView<'a>,
    /// Active #define and #undef lines, which stay in the view.
    pub definitions: Vec<Range<usize>>,
    pub branches: Vec<Branch>,
    /// Names read while selecting a build, including file-local names.
    pub tested_symbols: HashSet<String>,
    /// Externally read macro names and expanded queries in answer syntax.
    pub external_symbols: HashSet<String>,
}

#[derive(Debug)]
#[cfg_attr(
    all(feature = "web", target_arch = "wasm32", target_os = "unknown"),
    derive(serde::Serialize)
)]
pub struct Branch {
    /// Index of the #if branch in the same group.
    pub group: usize,
    /// The original directive line, excluding its line ending.
    pub directive: Range<usize>,
    /// Original condition without the directive name or trailing comments.
    pub condition: Option<Range<usize>>,
    /// Up to the start of the next alternative or closing directive.
    pub body: Range<usize>,
    pub active: bool,
}

struct Group {
    parent_active: bool,
    taken: bool,
    branch: usize,
    first: usize,
}

/// Select a configuration, including a build with no supplied symbols.
pub fn project<'a>(source: &'a str, symbols: &[&str]) -> Result<Projection<'a>, String> {
    select(source, Some(symbols))
}

/// Pass `None` for the written file or `Some(&[])` for a build with no supplied definitions.
/// Symbols can be arguments of a `-D` option: `NAME` defines `NAME` as `1`,
/// `NAME=value` and `NAME(params)=body` define it as written. Predefined macros such as
/// `__cplusplus` are defined only when supplied. Answer an individual query with
/// `?__has_include(<stdio.h>)` (value 1) or append `=N` for a decimal u64. Queries without an
/// answer yield 0. Explicit macros take precedence. Other undefined calls are errors.
/// Embed parameters match by expanded tokens. The compiler checks their meaning.
/// Parsing `&projection.view` retains the original UTF-8 byte positions in either case.
/// Use the written view for round trips. It has no build metadata.
pub fn select<'a>(source: &'a str, symbols: Option<&[&str]>) -> Result<Projection<'a>, String> {
    let (mut projection, excluded) = scan(source, symbols)?;
    if let Some(excluded) = excluded {
        projection.view = SourceView::selected(source, excluded)
            .map_err(|index| format!("Invalid exclusion at index {index}"))?;
    }
    Ok(projection)
}

type Selection<'a> = (Projection<'a>, Option<Vec<Range<usize>>>);

fn scan<'a>(source: &'a str, symbols: Option<&[&str]>) -> Result<Selection<'a>, String> {
    let mut projection = Projection {
        view: SourceView::written(source),
        definitions: Vec::new(),
        branches: Vec::new(),
        tested_symbols: HashSet::new(),
        external_symbols: HashSet::new(),
    };
    let Some(symbols) = symbols else {
        return Ok((projection, None));
    };
    let mut macros = Macros::supplied(symbols)?;
    let mut groups = Vec::new();
    let mut excluded = Vec::new();
    let mut active = true;
    let mut lexer = Lexer::new(source);
    while let Some(line) = lexer.line() {
        let conditional = projection
            .directive(&mut groups, &mut macros, &mut active, &line)
            .map_err(|error| format!("{error} at byte {}", line.content.start))?;
        if !active || conditional {
            exclude(&mut excluded, source, line.content);
        }
    }
    if !groups.is_empty() {
        return Err("Missing #endif".into());
    }
    projection.tested_symbols = macros.tested;
    projection.external_symbols = macros.external;
    Ok((projection, Some(excluded)))
}

impl Projection<'_> {
    /// Applies a directive line, returning whether it is a conditional directive.
    fn directive(
        &mut self,
        groups: &mut Vec<Group>,
        macros: &mut Macros,
        active: &mut bool,
        line: &Line,
    ) -> Result<bool, String> {
        let Some((name, arguments)) = line.directive.as_deref().and_then(<[Token]>::split_first)
        else {
            return Ok(false);
        };
        let kind = name.text.as_str();
        if matches!(
            kind,
            "if" | "ifdef" | "ifndef" | "elif" | "elifdef" | "elifndef" | "else" | "endif"
        ) {
            *active = self.process(groups, macros, *active, line, (kind, arguments))?;
            return Ok(true);
        }
        if *active && matches!(kind, "define" | "undef") {
            macros.update(kind == "define", arguments)?;
            self.definitions.push(line.content.clone());
        }
        Ok(false)
    }

    fn process(
        &mut self,
        groups: &mut Vec<Group>,
        macros: &mut Macros,
        active: bool,
        line: &Line,
        (kind, arguments): (&str, &[Token]),
    ) -> Result<bool, String> {
        let index = self.branches.len();
        if matches!(kind, "if" | "ifdef" | "ifndef") {
            groups.push(Group {
                parent_active: active,
                taken: false,
                branch: index,
                first: index,
            });
        } else {
            let group = groups.last().ok_or_else(|| format!("Unexpected #{kind}"))?;
            self.branches[group.branch].body.end = line.content.start;
            if kind == "endif" {
                return Ok(groups.pop().unwrap().parent_active);
            }
            if self.branches[group.branch].condition.is_none() {
                return Err(format!("Unexpected #{kind} after #else"));
            }
        }
        let group = groups.last_mut().unwrap();
        group.branch = index;
        let selected = group.parent_active
            && !group.taken
            && (kind == "else" || condition(macros, kind, arguments)?);
        group.taken |= selected;
        let first = group.first;
        let condition = (kind != "else").then(|| match (arguments.first(), arguments.last()) {
            (Some(first), Some(last)) => first.range.start..last.range.end,
            _ => line.content.end..line.content.end,
        });
        self.branches.push(Branch {
            group: first,
            directive: line.content.clone(),
            condition,
            body: line.next..self.view.source().len(),
            active: selected,
        });
        Ok(selected)
    }
}

/// Excludes a logical line except the physical line terminators that splices, comments or
/// raw string literals leave inside it.
fn exclude(excluded: &mut Vec<Range<usize>>, source: &str, range: Range<usize>) {
    let mut start = range.start;
    for (offset, _) in source[range.clone()].match_indices(['\r', '\n']) {
        let at = range.start + offset;
        if start < at {
            excluded.push(start..at);
        }
        start = at + 1;
    }
    if start < range.end {
        excluded.push(start..range.end);
    }
}

fn condition(macros: &mut Macros, kind: &str, arguments: &[Token]) -> Result<bool, String> {
    if matches!(kind, "if" | "elif") {
        return condition::evaluate(&macros.expand(arguments)?);
    }
    let name = arguments
        .first()
        .filter(|token| token.kind == Kind::Identifier)
        .ok_or_else(|| format!("Expected a macro name after #{kind}"))?;
    Ok(macros.defined(&name.text) == matches!(kind, "ifdef" | "elifdef"))
}

#[cfg(test)]
mod tests {
    use super::{project, select};
    use std::collections::HashSet;
    use tree_sitter::Parser;

    fn parser() -> Parser {
        let mut parser = Parser::new();
        parser.set_language(&crate::LANGUAGE.into()).unwrap();
        parser
    }

    fn selects(source: &str, symbols: &[&str], expected: &str) {
        let projection = project(source, symbols).unwrap();
        assert_eq!(
            projection
                .view
                .code()
                .split_whitespace()
                .collect::<Vec<_>>(),
            expected.split_whitespace().collect::<Vec<_>>(),
            "{source:?} with {symbols:?}"
        );
    }

    #[test]
    fn selected_code_keeps_original_positions() {
        let source = "#if DEBUG /* note */\r\n#  if TRACE\r\nint t;\r\n#  endif\r\n#el\\\r\nse\r\nint caf\u{e9} = 1;\r\n#endif\r\nint after;";
        let written = select(source, None).unwrap();
        assert_eq!(written.view.code(), source);
        assert!(written.view.excluded().is_none() && written.branches.is_empty());

        let empty = select(source, Some(&[])).unwrap();
        assert_eq!(empty.view.source(), source);
        let lines = |code: &str| (code.len(), code.matches("\r\n").count());
        assert_eq!(lines(empty.view.code()), lines(source));
        let tree = parser().parse(&empty.view).unwrap();
        let root = tree.root_node();
        assert!(!root.has_error(), "{}", root.to_sexp());
        let name = source.find("caf").unwrap();
        let node = root
            .named_descendant_for_byte_range(name, name + 1)
            .unwrap();
        assert_eq!(&source[node.byte_range()], "caf\u{e9}");
        assert_eq!(node.start_position().row, 6);

        let [first, nested, last] = empty.branches.as_slice() else {
            panic!("{:?}", empty.branches)
        };
        assert_eq!(&source[first.directive.clone()], "#if DEBUG /* note */");
        assert_eq!(&source[first.condition.clone().unwrap()], "DEBUG");
        assert_eq!(&source[nested.body.clone()], "int t;\r\n");
        assert_eq!(&source[last.directive.clone()], "#el\\\r\nse");
        assert_eq!(&source[last.body.clone()], "int caf\u{e9} = 1;\r\n");
        assert_eq!((first.group, last.group, nested.group), (0, 0, 1));
        assert!(last.condition.is_none());
        assert_eq!(
            [first.active, nested.active, last.active],
            [false, false, true]
        );
        let tested = &empty.tested_symbols;
        assert!(tested.contains("DEBUG") && !tested.contains("TRACE"));
        selects(source, &["DEBUG", "TRACE=0"], "int after;");
        selects(source, &["DEBUG", "TRACE"], "int t; int after;");
    }

    #[test]
    fn conditions_expand_macros_with_integer_semantics() {
        let cases: &[(&str, &[&str], bool)] = &[
            ("VERSION >= 202311L", &["VERSION=202311L"], true),
            ("VERSION >= 202311L", &["VERSION"], false),
            (
                "!IS_EQ(5, 1) && IS_EQ(1, 1)",
                &[
                    "IS_EQ(a,b)=HAS_COMMA(CAT(IS_,a,_EQ_,b)())",
                    "CAT(a,b,c,d)=a##b##c##d",
                    "IS_1_EQ_1(...)=,",
                    "HAS_COMMA(...)=PICK(__VA_ARGS__,1,0)",
                    "PICK(a,b,c,...)=c",
                ],
                true,
            ),
            ("-1 < 0u", &[], false),
            ("-1 < 0", &[], true),
            ("0xFFFFFFFFFFFFFFFF == -1", &[], true),
            ("(1 ? -1 : 0u) > 0", &[], true),
            ("1 << 63 < 0", &[], true),
            ("'\\377' < 0 && u'x' == 120 && '\\0' == 0", &[], true),
            ("!(0 && 1 / 0) && (1 || 1 % 0)", &[], true),
            ("UNKNOWN == 0 && !UNKNOWN", &[], true),
            ("true && !false", &[], true),
            ("defined DEBUG || defined(TRACE)", &["TRACE="], true),
            ("MAX(2, 3) == 3", &["MAX(a,b)=((a)>(b)?(a):(b))"], true),
            (
                "SUM(1, 2, 3) == 6",
                &["SUM(x,...)=x+ADD(__VA_ARGS__)", "ADD(a,b)=a+b"],
                true,
            ),
            ("CAT(0x, 10) == 16", &["CAT(a,b)=a##b"], true),
            ("SELF == 0", &["SELF=SELF"], true),
            ("HAS_A", &["HAS_A=defined(A)", "A"], true),
            (
                "defined(__has_feature) && !__has_feature(other)",
                &["__has_feature(x)=0"],
                true,
            ),
            ("OPT() + OPT(x) == 1", &["OPT(...)=__VA_OPT__(1)+0"], true),
            (
                "OPT(EMPTY) == 0",
                &["OPT(...)=__VA_OPT__(1)+0", "EMPTY="],
                true,
            ),
            (
                "1'000 == 1000 && 0b101 == 5 && 10ULL == 10 && 1uz == 1",
                &[],
                true,
            ),
            (
                "__cplusplus >= 201703L and not defined(X) and compl 0 == -1",
                &["__cplusplus=201703L"],
                true,
            ),
            (
                "__has_cpp_attribute(nodiscard) >= 201603L",
                &["__has_cpp_attribute(x)=201907L"],
                true,
            ),
        ];
        for &(condition, symbols, expected) in cases {
            let source = format!("#if {condition}\nint selected;\n#endif\n");
            let selected = project(&source, symbols)
                .map(|p| p.view.code().contains("selected"))
                .map_err(|e| format!("{condition}: {e}"));
            assert_eq!(selected, Ok(expected), "{condition} with {symbols:?}");
        }
    }

    #[test]
    fn local_definitions_apply_in_source_order_and_only_when_active() {
        let source = "#define LIMIT 4\n#ifdef EXTRA\n#undef LIMIT\n#define LIMIT(n) n\n#endif\n#if defined(LIMIT) && LIMIT + 0 == 4\nint four;\n#elif LIMIT(8) == 8\nint eight;\n#endif\n#undef LIMIT\n#ifndef LIMIT\nint undefined;\n#endif\n";
        selects(
            source,
            &[],
            "#define LIMIT 4 int four; #undef LIMIT int undefined;",
        );
        let extra = project(source, &["EXTRA", "LIMIT=1"]).unwrap();
        assert!(extra.view.code().contains("int eight;"));
        assert_eq!(extra.definitions.len(), 4);
        assert!(extra.external_symbols.contains("EXTRA"));
        assert!(!extra.external_symbols.contains("LIMIT"));
        assert!(extra.tested_symbols.contains("LIMIT"));
    }

    #[test]
    fn directives_follow_comments_literals_and_splices() {
        let source = concat!(
            "/* #if HIDDEN */ const char *s = \"/*\";\n",
            "/*\n#endif\n*/ %: if A\n",
            "int a; // \\\n#else\n",
            "const char *r = R\"x(\n#else\n)x\";\n",
            "# \\\nelse\nint b;\n",
            "#endif\n",
        );
        selects(
            source,
            &["A"],
            "/* #if HIDDEN */ const char *s = \"/*\"; int a; // \\ #else const char *r = R\"x( #else )x\";",
        );
        selects(
            source,
            &[],
            "/* #if HIDDEN */ const char *s = \"/*\"; int b;",
        );
        let projection = project(source, &[]).unwrap();
        assert_eq!(projection.branches.len(), 2);
        assert_eq!(
            &source[projection.branches[0].directive.clone()],
            "/*\n#endif\n*/ %: if A"
        );
        selects(
            "\u{feff}#ifndef GUARD_H\nint a;\n#endif\n",
            &["GUARD_H"],
            "",
        );
        assert!(
            !parser()
                .parse(&projection.view)
                .unwrap()
                .root_node()
                .has_error()
        );
    }

    #[test]
    fn reads_of_the_supplied_configuration_follow_the_selected_path() {
        let source = "#if A\n#define B 1\n#undef A\n#endif\n#if A || B || __has_include(<stdio.h>)\nint x;\n#endif\n";
        let selected = project(source, &["A"]).unwrap();
        assert!(selected.tested_symbols.contains("B"));
        // Expansion of the whole condition precedes short-circuit evaluation.
        let query = ["?__has_include(<stdio.h>)".into()];
        let reads = |names: &[&str]| {
            let mut reads: HashSet<String> = names.iter().map(|&name| name.into()).collect();
            reads.extend(query.clone());
            reads
        };
        assert_eq!(selected.external_symbols, reads(&["A"]));
        let other = project(source, &[]).unwrap();
        assert_eq!(other.external_symbols, reads(&["A", "B"]));
        assert!(!other.view.code().contains("int x;"));
        let guarded = "#ifndef __has_include\n#define __has_include(x) 0\n#endif\n#if __has_include(<a.h>)\nint x;\n#endif\n";
        assert!(
            !project(guarded, &[])
                .unwrap()
                .view
                .code()
                .contains("int x;")
        );
        let supplied = project(guarded, &["__has_include(x)=1"]).unwrap();
        assert!(supplied.view.code().contains("int x;"));
    }

    #[test]
    fn selects_by_expanded_query_and_reuses_reported_answers() {
        let source = r#"
#define COUNT 4
#define stdio replaced
#define CHECK __has_include
#define HEADER <stdio.h>
#if CHECK(<stdio.h>) && !CHECK(HEADER)
int literal;
#endif
#ifndef __has_feature
#define __has_feature(x) 0
#endif
#if defined(__has_feature) && __has_feature(fast) && !__has_feature(slow)
int fast;
#endif
#undef __has_feature
#if !defined(__has_feature) && !__has_feature(fast)
#define __has_feature(x) 2
#endif
#if __has_feature(fast) == 2
int fallback;
#endif
#if __has_include(<stdio.h>) && !__has_include(<threads.h>)
int included;
#endif
#if __has_cpp_attribute(gnu::always_inline) and not __has_cpp_attribute(gnu::cold)
int attributed;
#endif
#if __has_embed("stdio" limit(COUNT)) == 2
int embedded;
#endif
"#;
        let answers = [
            "?__has_feature(fast)",
            "?__has_include(<stdio.h>)",
            "?__has_cpp_attribute(gnu :: always_inline)",
            "?__has_embed(\"stdio\" limit(4))=2",
        ];
        let selected = project(source, &answers).unwrap();
        for declaration in [
            "int fast;",
            "int literal;",
            "int fallback;",
            "int included;",
            "int attributed;",
            "int embedded;",
        ] {
            assert!(selected.view.code().contains(declaration));
        }
        assert!(selected.external_symbols.contains("?__has_feature(slow)"));
        for (prefix, symbols) in [
            (
                "#define HAS(x) __has_include(<x>)\n",
                vec!["?__has_include(<vector>)"],
            ),
            (
                "",
                vec!["HAS(x)=__has_include(<x>)", "?__has_include(<vector>)"],
            ),
        ] {
            let source =
                format!("{prefix}#if HAS(vector) && !HAS(missing.h)\nint available;\n#endif\n");
            let selected = project(&source, &symbols).unwrap();
            assert!(selected.view.code().contains("int available;"));
            assert!(
                selected
                    .external_symbols
                    .contains("?__has_include(<missing.h>)")
            );
        }
        let include = "#define H <stdio.h>\n#if __has_include(H)\nint enabled;\n#endif\n";
        let first = project(include, &[]).unwrap();
        let key = first
            .external_symbols
            .get("?__has_include(<stdio.h>)")
            .unwrap();
        assert!(!first.view.code().contains("int enabled;"));
        assert!(
            project(include, &[key])
                .unwrap()
                .view
                .code()
                .contains("int enabled;")
        );
    }

    #[test]
    fn malformed_groups_and_evaluated_errors_are_reported() {
        for source in [
            "#if 1\n",
            "#endif\n",
            "#if 1\n#else\n#elif 1\n#endif\n",
            "#if 1 / 0\n#endif\n",
            "#if 1.0\n#endif\n",
            "#if 0\n#elif\n#endif\n",
            "#define\n",
            "#if 1 || F(\n#endif\n",
        ] {
            assert!(project(source, &[]).is_err(), "{source:?}");
        }
        assert!(project("#if 1\n#elif 1 / 0\n#endif\n#if 0\n#define\n#endif\n", &[]).is_ok());
        let feature = project(
            "#if defined(__has_feature)\n#endif\n",
            &["__has_feature(x)=1"],
        );
        assert!(feature.unwrap().external_symbols.contains("__has_feature"));
        assert!(project("", &["1A"]).is_err());
        for answer in [
            "?",
            "?other(x)",
            "?__has_feature)",
            "?__has_include(<a.h>",
            "?__has_include()",
            "?__has_include(<a>)=",
            "?__has_feature(x,y)",
            "?__has_include(L\"stdio.h\")",
            "?__has_include(<sys/\ntypes.h>)",
            "?__has_warning(\"-Wformat\n)",
            "?__has_embed(u8\"file.bin\")",
            "?__has_cpp_attribute(nodiscard + deprecated)",
            "?__has_feature(x)=18446744073709551616",
        ] {
            assert!(project("", &[answer]).is_err(), "{answer}");
        }
    }
}
