use super::CPLUSPLUS;
use super::lexical::{Kind, Lexer, Token};
use std::collections::{HashMap, HashSet, VecDeque};
use std::rc::Rc;

/// Bounds the work of one condition so that recursive definitions cannot exhaust memory or the stack.
const MAX_TOKENS: usize = 1 << 16;
const MAX_DEPTH: usize = 256;

#[derive(Clone, Debug)]
pub(super) struct Macro {
    /// `None` for an object-like macro.
    params: Option<Vec<String>>,
    variadic: bool,
    body: Vec<Token>,
}

impl Macro {
    /// Index of the parameter that `token` names.
    fn param(&self, token: &Token) -> Option<usize> {
        let params = self.params.as_deref()?;
        if token.kind != Kind::Identifier {
            return None;
        }
        if self.variadic && token.text == "__VA_ARGS__" {
            return Some(params.len() - 1);
        }
        params.iter().position(|p| *p == token.text)
    }
}

enum Definition {
    Macro(Rc<Macro>),
    /// A `__has_*` operator named without an operand: defined, but expanded as a query.
    Operator,
}

pub(super) struct Macros {
    supplied: HashMap<String, Definition>,
    /// Query spellings such as `__has_include(<stdio.h>)` and their values.
    queries: HashMap<String, Vec<Token>>,
    /// `None` records a local `#undef`.
    local: HashMap<String, Option<Rc<Macro>>>,
    pub tested: HashSet<String>,
    pub external: HashSet<String>,
}

#[derive(Clone)]
struct Item {
    token: Token,
    hidden: Rc<Vec<String>>,
}

impl Macros {
    /// Reads definitions spelled as `-D` option arguments: `NAME`, `NAME=value` or `NAME(params)=body`.
    pub(super) fn supplied(symbols: &[&str]) -> Result<Self, String> {
        let mut macros = Self {
            supplied: HashMap::new(),
            queries: HashMap::new(),
            local: HashMap::new(),
            tested: HashSet::new(),
            external: HashSet::new(),
        };
        for symbol in symbols {
            let invalid = || format!("Invalid symbol definition: {symbol}");
            let (head, value) = symbol.split_once('=').unwrap_or((symbol, "1"));
            let head = Lexer::new(head).tokens();
            let value = Lexer::new(value).tokens();
            let name = match head.first() {
                Some(name) if name.kind == Kind::Identifier => name.text.clone(),
                _ => return Err(invalid()),
            };
            if name.starts_with("__has_") {
                if head.len() == 1 {
                    macros.supplied.insert(name, Definition::Operator);
                    continue;
                }
                let (query, rest) = query(&head).ok_or_else(invalid)?;
                if !rest.is_empty() {
                    return Err(invalid());
                }
                macros.queries.insert(query, value);
                continue;
            }
            let mut definition = parse(&head).ok_or_else(invalid)?;
            if !definition.body.is_empty() {
                return Err(invalid());
            }
            definition.body = value;
            macros
                .supplied
                .insert(name, Definition::Macro(Rc::new(definition)));
        }
        Ok(macros)
    }

    /// Applies an active `#define` or `#undef` from its tokens after the directive name.
    pub(super) fn update(&mut self, define: bool, tokens: &[Token]) -> Result<(), String> {
        let Some(name) = tokens.first().filter(|t| t.kind == Kind::Identifier) else {
            return Err("Expected a macro name".into());
        };
        let definition = if define {
            Some(Rc::new(parse(tokens).ok_or("Invalid macro parameters")?))
        } else {
            None
        };
        self.local.insert(name.text.clone(), definition);
        Ok(())
    }

    pub(super) fn defined(&mut self, name: &str) -> bool {
        self.lookup(name).is_some()
    }

    /// Expands a `#if` condition, replacing `defined` operators and `__has_*` queries with numbers.
    pub(super) fn expand(&mut self, tokens: &[Token]) -> Result<Vec<Token>, String> {
        let input = tokens
            .iter()
            .map(|token| Item {
                token: token.clone(),
                hidden: Rc::default(),
            })
            .collect();
        let mut budget = MAX_TOKENS;
        Ok(self
            .rescan(input, &mut budget, 0)?
            .into_iter()
            .map(|item| item.token)
            .collect())
    }

    fn lookup(&mut self, name: &str) -> Option<Definition> {
        self.tested.insert(name.to_owned());
        if let Some(local) = self.local.get(name) {
            return local.clone().map(Definition::Macro);
        }
        self.external.insert(name.to_owned());
        match self.supplied.get(name)? {
            Definition::Macro(definition) => Some(Definition::Macro(definition.clone())),
            Definition::Operator => Some(Definition::Operator),
        }
    }

    fn rescan(
        &mut self,
        mut input: VecDeque<Item>,
        budget: &mut usize,
        depth: usize,
    ) -> Result<Vec<Item>, String> {
        if depth > MAX_DEPTH {
            return Err("Macro arguments are nested too deeply".into());
        }
        let mut output = Vec::new();
        while let Some(item) = input.pop_front() {
            let token = &item.token;
            if token.kind != Kind::Identifier
                || item.hidden.contains(&token.text)
                || constant(&token.text)
            {
                output.push(item);
                continue;
            }
            if token.text == "defined" {
                let value = self.defined_operator(&mut input)?;
                output.push(number(value, token));
                continue;
            }
            let invoked = input.front().is_some_and(|next| next.token.is("("));
            match self.resolve(&token.text, invoked) {
                Some(Definition::Macro(definition)) if invoked || definition.params.is_none() => {
                    let body = self.replace(&item, &definition, &mut input, budget, depth)?;
                    prepend(&mut input, body);
                }
                None | Some(Definition::Operator)
                    if invoked && token.text.starts_with("__has_") =>
                {
                    output.extend(self.answer(token, &mut input, budget, depth)?);
                }
                _ => output.push(item),
            }
        }
        Ok(output)
    }

    fn resolve(&mut self, name: &str, invoked: bool) -> Option<Definition> {
        if !(invoked && name.starts_with("__has_")) {
            return self.lookup(name);
        }
        // The configuration supplies `__has_*` operators only as queries.
        self.tested.insert(name.to_owned());
        self.local
            .get(name)
            .cloned()
            .flatten()
            .map(Definition::Macro)
    }

    fn replace(
        &mut self,
        item: &Item,
        definition: &Macro,
        input: &mut VecDeque<Item>,
        budget: &mut usize,
        depth: usize,
    ) -> Result<Vec<Item>, String> {
        let (args, mut hidden) = if definition.params.is_none() {
            (Vec::new(), (*item.hidden).clone())
        } else {
            let (args, close) = arguments(input, definition)?;
            let common = item
                .hidden
                .iter()
                .filter(|name| close.hidden.contains(name))
                .cloned()
                .collect();
            (args, common)
        };
        hidden.push(item.token.text.clone());
        self.substitute(definition, &args, Rc::new(hidden), budget, depth)
    }

    /// Replaces a `__has_*` query with its supplied value, or `0`.
    fn answer(
        &mut self,
        name: &Token,
        input: &mut VecDeque<Item>,
        budget: &mut usize,
        depth: usize,
    ) -> Result<Vec<Item>, String> {
        let tokens: Vec<Token> = input.iter().map(|item| item.token.clone()).collect();
        let close = matching(&tokens).ok_or("Unterminated __has_ operand")?;
        let mut operand: Vec<Item> = input.drain(..=close).skip(1).take(close - 1).collect();
        // A header name or string operand is used as written; other operands are macro-expanded.
        if !operand
            .first()
            .is_some_and(|item| matches!(item.token.kind, Kind::Header | Kind::String))
        {
            operand = self.rescan(operand.into(), budget, depth + 1)?;
        }
        let operand: Vec<Token> = operand.into_iter().map(|item| item.token).collect();
        let query = spell_query(&name.text, &operand);
        self.tested.insert(query.clone());
        self.external.insert(query.clone());
        let Some(value) = self.queries.get(&query) else {
            return Ok(vec![number(false, name)]);
        };
        Ok(value
            .iter()
            .map(|token| Item {
                token: Token {
                    range: name.range.clone(),
                    ..token.clone()
                },
                hidden: Rc::default(),
            })
            .collect())
    }

    fn defined_operator(&mut self, input: &mut VecDeque<Item>) -> Result<bool, String> {
        const INVALID: &str = "Expected a macro name after defined";
        let parenthesized = input.front().is_some_and(|item| item.token.is("("));
        if parenthesized {
            input.pop_front();
        }
        let name = input
            .pop_front()
            .filter(|item| item.token.kind == Kind::Identifier)
            .ok_or(INVALID)?;
        if parenthesized && !input.pop_front().is_some_and(|item| item.token.is(")")) {
            return Err(INVALID.into());
        }
        Ok(self.defined(&name.token.text))
    }

    fn substitute(
        &mut self,
        definition: &Macro,
        args: &[Vec<Item>],
        hidden: Rc<Vec<String>>,
        budget: &mut usize,
        depth: usize,
    ) -> Result<Vec<Item>, String> {
        let body = &definition.body;
        // `None` is a placemarker for an empty argument.
        let mut output: Vec<Option<Item>> = Vec::new();
        let mut paste = false;
        let mut i = 0;
        while i < body.len() {
            if body[i].is_paste() && i > 0 && i + 1 < body.len() {
                paste = true;
                i += 1;
                continue;
            }
            let (mut segment, last) = self.segment(definition, args, i, paste, budget, depth)?;
            if segment.is_empty() {
                segment.push(None);
            }
            if std::mem::take(&mut paste) {
                let left = output.pop().flatten();
                let right = segment.remove(0);
                segment.insert(0, glue(left, right)?);
            }
            output.extend(segment);
            i = last + 1;
        }
        *budget = budget
            .checked_sub(output.len())
            .ok_or("Macro expansion is too large")?;
        Ok(output
            .into_iter()
            .flatten()
            .map(|mut item| {
                let mut names = (*item.hidden).clone();
                names.extend(hidden.iter().cloned());
                item.hidden = Rc::new(names);
                item
            })
            .collect())
    }

    /// Replaces the body token at `i`, returning the index of the last token it used.
    fn segment(
        &mut self,
        definition: &Macro,
        args: &[Vec<Item>],
        i: usize,
        pasted_before: bool,
        budget: &mut usize,
        depth: usize,
    ) -> Result<(Vec<Option<Item>>, usize), String> {
        let body = &definition.body;
        let token = &body[i];
        let next = body.get(i + 1);
        let item = |token: Token| {
            Some(Item {
                token,
                hidden: Rc::default(),
            })
        };
        if definition.params.is_some()
            && token.is_hash()
            && let Some(index) = next.and_then(|t| definition.param(t))
        {
            return Ok((vec![item(stringify(&args[index], token))], i + 1));
        }
        if definition.variadic && token.is("__VA_OPT__") && next.is_some_and(|t| t.is("(")) {
            let close = matching(&body[i + 1..]).ok_or("Unterminated __VA_OPT__")? + i + 1;
            // The variable arguments count as empty when they expand to no tokens.
            let variable = args.last().map_or(&[][..], Vec::as_slice);
            if self
                .rescan(variable.iter().cloned().collect(), budget, depth + 1)?
                .is_empty()
            {
                return Ok((Vec::new(), close));
            }
            let inner = Macro {
                body: body[i + 2..close].to_vec(),
                ..definition.clone()
            };
            let items = self.substitute(&inner, args, Rc::default(), budget, depth)?;
            return Ok((items.into_iter().map(Some).collect(), close));
        }
        let Some(index) = definition.param(token) else {
            return Ok((vec![item(token.clone())], i));
        };
        let arg = &args[index];
        let items = if pasted_before || next.is_some_and(Token::is_paste) {
            arg.clone()
        } else {
            self.rescan(arg.iter().cloned().collect(), budget, depth + 1)?
        };
        Ok((items.into_iter().map(Some).collect(), i))
    }
}

/// Parses a name, an optional parameter list and the replacement list.
fn parse(tokens: &[Token]) -> Option<Macro> {
    let mut definition = Macro {
        params: None,
        variadic: false,
        body: Vec::new(),
    };
    let mut rest = &tokens[1..];
    if rest.first().is_some_and(|t| t.is("(") && !t.space) {
        let (params, variadic, tail) = parameters(&rest[1..])?;
        definition.params = Some(params);
        definition.variadic = variadic;
        rest = tail;
    }
    definition.body = rest.to_vec();
    if let Some(first) = definition.body.first_mut() {
        first.space = false;
    }
    Some(definition)
}

/// Parses parameters through the closing parenthesis, returning whether the last is variadic.
// code-gauge-allow functionCognitiveComplexity -- the parameter grammar reads as one loop
fn parameters(mut rest: &[Token]) -> Option<(Vec<String>, bool, &[Token])> {
    let mut params = Vec::new();
    if let Some((close, tail)) = rest.split_first()
        && close.is(")")
    {
        return Some((params, false, tail));
    }
    loop {
        let (token, tail) = rest.split_first()?;
        let variadic = token.is("...") || tail.first().is_some_and(|t| t.is("..."));
        if token.is("...") {
            params.push("__VA_ARGS__".to_owned());
        } else if token.kind == Kind::Identifier {
            params.push(token.text.clone());
        } else {
            return None;
        }
        let tail = if variadic && !token.is("...") {
            &tail[1..]
        } else {
            tail
        };
        let (separator, tail) = tail.split_first()?;
        rest = tail;
        if separator.is(")") {
            return Some((params, variadic, rest));
        }
        if !separator.is(",") || variadic {
            return None;
        }
    }
}

/// Collects arguments after the opening parenthesis at the front of `input`.
// code-gauge-allow functionCognitiveComplexity -- the argument count rules of the C standard read as one sequence
fn arguments(
    input: &mut VecDeque<Item>,
    definition: &Macro,
) -> Result<(Vec<Vec<Item>>, Item), String> {
    let params = definition.params.as_deref().unwrap_or_default();
    input.pop_front();
    let mut args = vec![Vec::new()];
    let mut depth = 0;
    let close = loop {
        let item = input
            .pop_front()
            .ok_or("Unterminated macro argument list")?;
        if item.token.is(")") && depth == 0 {
            break item;
        }
        if item.token.is(",") && depth == 0 && !(definition.variadic && args.len() == params.len())
        {
            args.push(Vec::new());
            continue;
        }
        if item.token.is("(") {
            depth += 1;
        } else if item.token.is(")") {
            depth -= 1;
        }
        args.last_mut().unwrap().push(item);
    };
    if params.is_empty() && args.len() == 1 && args[0].is_empty() {
        args.clear();
    }
    if definition.variadic && args.len() + 1 == params.len() {
        args.push(Vec::new());
    }
    if args.len() != params.len() {
        return Err("Wrong number of macro arguments".into());
    }
    for arg in &mut args {
        if let Some(first) = arg.first_mut() {
            first.token.space = false;
        }
    }
    Ok((args, close))
}

/// Spells `name(operand)` from tokens following a `__has_*` name, returning the tokens it used.
fn query(tokens: &[Token]) -> Option<(String, &[Token])> {
    if !tokens.get(1)?.is("(") {
        return None;
    }
    let close = matching(&tokens[1..])? + 1;
    Some((
        spell_query(&tokens[0].text, &tokens[2..close]),
        &tokens[close + 1..],
    ))
}

fn spell_query(name: &str, operand: &[Token]) -> String {
    format!("{name}({})", spell(operand))
}

/// Index of the parenthesis closing the one at the start of `tokens`.
fn matching(tokens: &[Token]) -> Option<usize> {
    let mut depth = 0usize;
    for (i, token) in tokens.iter().enumerate() {
        if token.is("(") {
            depth += 1;
        } else if token.is(")") {
            depth -= 1;
            if depth == 0 {
                return Some(i);
            }
        }
    }
    None
}

fn spell(tokens: &[Token]) -> String {
    let mut text = String::new();
    for (i, token) in tokens.iter().enumerate() {
        if i > 0 && token.space {
            text.push(' ');
        }
        text.push_str(&token.text);
    }
    text
}

fn stringify(arg: &[Item], hash: &Token) -> Token {
    let mut text = String::from('"');
    for (i, item) in arg.iter().enumerate() {
        if i > 0 && item.token.space {
            text.push(' ');
        }
        if matches!(item.token.kind, Kind::String | Kind::Character) {
            for c in item.token.text.chars() {
                if matches!(c, '"' | '\\') {
                    text.push('\\');
                }
                text.push(c);
            }
        } else {
            text.push_str(&item.token.text);
        }
    }
    text.push('"');
    Token {
        kind: Kind::String,
        text,
        range: hash.range.clone(),
        space: hash.space,
    }
}

fn glue(left: Option<Item>, right: Option<Item>) -> Result<Option<Item>, String> {
    let (left, right) = match (left, right) {
        (Some(left), Some(right)) => (left, right),
        (left, right) => return Ok(left.or(right)),
    };
    let text = format!("{}{}", left.token.text, right.token.text);
    let [token] = <[Token; 1]>::try_from(Lexer::new(&text).tokens())
        .map_err(|_| format!("Pasting does not give a valid token: {text}"))?;
    Ok(Some(Item {
        token: Token {
            range: left.token.range.start..right.token.range.end.max(left.token.range.end),
            space: left.token.space,
            ..token
        },
        hidden: Rc::default(),
    }))
}

fn prepend(input: &mut VecDeque<Item>, items: Vec<Item>) {
    for item in items.into_iter().rev() {
        input.push_front(item);
    }
}

fn number(value: bool, at: &Token) -> Item {
    Item {
        token: Token {
            kind: Kind::Number,
            text: if value { "1" } else { "0" }.into(),
            range: at.range.clone(),
            space: at.space,
        },
        hidden: Rc::default(),
    }
}

/// Names that keep their meaning in conditions instead of naming macros.
pub(super) fn constant(name: &str) -> bool {
    matches!(name, "true" | "false")
        || CPLUSPLUS
            && matches!(
                name,
                "and"
                    | "or"
                    | "not"
                    | "bitand"
                    | "bitor"
                    | "xor"
                    | "compl"
                    | "not_eq"
                    | "and_eq"
                    | "or_eq"
                    | "xor_eq"
            )
}
