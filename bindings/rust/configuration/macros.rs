use super::CPLUSPLUS;
use super::lexical::{Kind, Lexer, Token};
use std::collections::{HashMap, HashSet, VecDeque};
use std::rc::Rc;

/// Bounds the work of one condition so that recursive or nested definitions cannot exhaust memory or the stack.
/// Every token that expansion copies, pastes, stringizes or rescans is charged before the next one is built,
/// by its bytes plus one plus the number of names hidden from it.
const MAX_BYTES: usize = 1 << 20;
const TOO_LARGE: &str = "Macro expansion is too large";
/// Operators that `defined` and `#ifdef` treat as defined macros, as the standard specifies.
const OPERATORS: [&str; 3] = [
    "__has_include",
    "__has_embed",
    if CPLUSPLUS {
        "__has_cpp_attribute"
    } else {
        "__has_c_attribute"
    },
];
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

pub(super) struct Macros {
    answers: HashMap<String, u64>,
    operators: HashSet<String>,
    supplied: HashMap<String, Rc<Macro>>,
    /// `None` records a local `#undef`.
    local: HashMap<String, Option<Rc<Macro>>>,
    pub tested: HashSet<String>,
    pub external: HashSet<String>,
}

#[derive(Clone)]
struct Item {
    token: Token,
    hidden: Names,
}

/// A hide set. Names are shared so that copying a set does not copy their text.
type Names = Rc<Vec<Rc<str>>>;

impl Macros {
    pub(super) fn supplied(symbols: &[&str]) -> Result<Self, String> {
        let mut macros = Self {
            answers: HashMap::new(),
            operators: HashSet::new(),
            supplied: HashMap::new(),
            local: HashMap::new(),
            tested: HashSet::new(),
            external: HashSet::new(),
        };
        for symbol in symbols {
            if let Some(answer) = symbol.strip_prefix('?') {
                let (name, key, value) = parse_answer(answer)
                    .ok_or_else(|| format!("Invalid query answer: {symbol}"))?;
                macros.operators.insert(name);
                macros.answers.insert(key, value);
                continue;
            }
            let invalid = || format!("Invalid symbol definition: {symbol}");
            let (head, value) = symbol.split_once('=').unwrap_or((symbol, "1"));
            let head = Lexer::new(head).tokens();
            let value = Lexer::new(value).tokens();
            let name = match head.first() {
                Some(name) if name.kind == Kind::Identifier => name.text.clone(),
                _ => return Err(invalid()),
            };
            let mut definition = parse(&head).ok_or_else(invalid)?;
            if !definition.body.is_empty() {
                return Err(invalid());
            }
            definition.body = value;
            macros.supplied.insert(name, Rc::new(definition));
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
        self.lookup(name, false).is_some()
            || OPERATORS.contains(&name)
            || (!self.local.contains_key(name) && self.operators.contains(name))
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
        let mut budget = MAX_BYTES;
        Ok(self
            .rescan(input, &mut budget, 0)?
            .into_iter()
            .map(|item| item.token)
            .collect())
    }

    fn lookup(&mut self, name: &str, query: bool) -> Option<Rc<Macro>> {
        self.tested.insert(name.to_owned());
        if let Some(local) = self.local.get(name) {
            return local.clone();
        }
        let supplied = self.supplied.get(name);
        if !query || supplied.is_some() {
            self.external.insert(name.to_owned());
        }
        supplied.cloned()
    }

    fn rescan(
        &mut self,
        mut input: VecDeque<Item>,
        budget: &mut usize,
        depth: usize,
    ) -> Result<Vec<Item>, String> {
        charge(budget, &input)?;
        let mut output = Vec::new();
        while let Some(item) = input.pop_front() {
            let token = &item.token;
            if token.kind != Kind::Identifier
                || item.hidden.iter().any(|name| **name == *token.text)
                || constant(&token.text)
            {
                output.push(item);
                continue;
            }
            if token.text == "defined" {
                // A macro argument may land in a query parameter where defined is a literal token.
                if depth != 0 {
                    output.push(item);
                    continue;
                }
                let value = self.defined_operator(&mut input)?;
                output.push(number(u64::from(value), token));
                continue;
            }
            let invoked = input.front().is_some_and(|next| next.token.is("("));
            let query = invoked && token.text.starts_with("__has_");
            match self.lookup(&token.text, query) {
                Some(definition) if invoked || definition.params.is_none() => {
                    let body = self.replace(&item, &definition, &mut input, budget, depth)?;
                    prepend(&mut input, body);
                }
                None if query => {
                    output.push(self.query(token, &mut input, budget, depth)?);
                }
                _ => output.push(item),
            }
        }
        Ok(output)
    }

    fn query(
        &mut self,
        name: &Token,
        input: &mut VecDeque<Item>,
        budget: &mut usize,
        depth: usize,
    ) -> Result<Item, String> {
        if depth >= MAX_DEPTH {
            return Err("Query expansion is nested too deeply".into());
        }
        let close =
            matching(input.iter().map(|item| &item.token)).ok_or("Unterminated __has_ operand")?;
        input.pop_front();
        let mut operand: VecDeque<_> = input.drain(..close - 1).collect();
        input.pop_front();
        let mut tokens = Vec::new();
        // An alias can expose a literal header only after lexing the condition.
        if matches!(
            name.text.as_str(),
            "__has_include" | "__has_include_next" | "__has_embed"
        ) && operand
            .front()
            .is_some_and(|item| item.hidden.is_empty() && item.token.is("<"))
            && let Some(end) = operand.iter().position(|item| item.token.is(">"))
        {
            tokens.extend(operand.drain(..=end).map(|item| item.token));
        }
        let expanded = self.rescan(operand, budget, depth + 1)?;
        tokens.extend(expanded.into_iter().map(|item| item.token));
        let key = query_key(&name.text, &tokens).ok_or("Invalid __has_ operand")?;
        if self.local.contains_key(&name.text) && !OPERATORS.contains(&name.text.as_str()) {
            return Ok(number(0, name));
        }
        let value = self.answers.get(&key).copied().unwrap_or(0);
        self.external.insert(key);
        Ok(number(value, name))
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
        hidden.push(item.token.text.as_str().into());
        self.substitute(
            definition,
            &definition.body,
            &args,
            Rc::new(hidden),
            budget,
            depth,
        )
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

    /// Substitutes `args` into `body`, the replacement list of `definition` or a `__VA_OPT__` in it.
    fn substitute(
        &mut self,
        definition: &Macro,
        body: &[Token],
        args: &[Vec<Item>],
        hidden: Names,
        budget: &mut usize,
        depth: usize,
    ) -> Result<Vec<Item>, String> {
        if depth > MAX_DEPTH {
            return Err("Macro expansion is nested too deeply".into());
        }
        // Each body token is matched against every parameter.
        let params = definition.params.as_ref().map_or(0, Vec::len);
        *budget = budget
            .checked_sub(body.len().saturating_mul(params + 1))
            .ok_or(TOO_LARGE)?;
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
            let (mut segment, last) =
                self.segment(definition, &body[i..], args, paste, budget, depth)?;
            if segment.is_empty() {
                segment.push(None);
            }
            if std::mem::take(&mut paste) {
                let left = output.pop().flatten();
                let right = segment.remove(0);
                segment.insert(0, glue(left, right)?);
            }
            charge(budget, segment.iter().flatten())?;
            output.extend(segment);
            i += last + 1;
        }
        *budget = budget
            .checked_sub(output.len().saturating_mul(hidden.len()))
            .ok_or(TOO_LARGE)?;
        Ok(output
            .into_iter()
            .flatten()
            .map(|item| Item {
                hidden: union(&item.hidden, &hidden),
                ..item
            })
            .collect())
    }

    /// Replaces the first token of `rest`, returning the index of the last token it used.
    fn segment(
        &mut self,
        definition: &Macro,
        rest: &[Token],
        args: &[Vec<Item>],
        pasted_before: bool,
        budget: &mut usize,
        depth: usize,
    ) -> Result<(Vec<Option<Item>>, usize), String> {
        let token = &rest[0];
        let next = rest.get(1);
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
            charge(budget, &args[index])?;
            return Ok((vec![item(stringify(&args[index], token))], 1));
        }
        if definition.variadic && token.is("__VA_OPT__") && next.is_some_and(|t| t.is("(")) {
            let close = matching(&rest[1..]).ok_or("Unterminated __VA_OPT__")? + 1;
            // The variable arguments count as empty when they expand to no tokens.
            let variable = args.last().map_or(&[][..], Vec::as_slice);
            if self
                .rescan(variable.iter().cloned().collect(), budget, depth + 1)?
                .is_empty()
            {
                return Ok((Vec::new(), close));
            }
            let inner = &rest[2..close];
            let items =
                self.substitute(definition, inner, args, Rc::default(), budget, depth + 1)?;
            return Ok((items.into_iter().map(Some).collect(), close));
        }
        let Some(index) = definition.param(token) else {
            return Ok((vec![item(token.clone())], 0));
        };
        let arg = &args[index];
        let items = if pasted_before || next.is_some_and(Token::is_paste) {
            charge(budget, arg)?;
            arg.clone()
        } else {
            self.rescan(arg.iter().cloned().collect(), budget, depth + 1)?
        };
        Ok((items.into_iter().map(Some).collect(), 0))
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

/// Index of the parenthesis closing the one at the start of `tokens`.
fn matching<'a>(tokens: impl IntoIterator<Item = &'a Token>) -> Option<usize> {
    let mut depth = 0usize;
    for (i, token) in tokens.into_iter().enumerate() {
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

fn union(left: &[Rc<str>], right: &[Rc<str>]) -> Names {
    let mut names = left.to_vec();
    names.extend(right.iter().filter(|name| !left.contains(name)).cloned());
    Rc::new(names)
}

fn prepend(input: &mut VecDeque<Item>, items: Vec<Item>) {
    for item in items.into_iter().rev() {
        input.push_front(item);
    }
}

fn charge<'a>(budget: &mut usize, items: impl IntoIterator<Item = &'a Item>) -> Result<(), String> {
    let size: usize = items
        .into_iter()
        .map(|item| item.token.text.len() + 1 + item.hidden.len())
        .sum();
    *budget = budget.checked_sub(size).ok_or(TOO_LARGE)?;
    Ok(())
}

fn parse_answer(answer: &str) -> Option<(String, String, u64)> {
    // Lex one directive line so a later line cannot close a broken literal or header.
    let directive = format!("#{answer}");
    let line = Lexer::new(&directive).line()?;
    if line.content.end != directive.len() {
        return None;
    }
    let tokens = line.directive?;
    let [name, open, ..] = tokens.as_slice() else {
        return None;
    };
    if name.kind != Kind::Identifier
        || !name.text.starts_with("__has_")
        || name.text == "__has_"
        || !open.is("(")
    {
        return None;
    }
    let close = 1 + matching(&tokens[1..])?;
    let suffix = directive[tokens[close].range.end..].trim();
    let value = if suffix.is_empty() {
        1
    } else {
        let digits = suffix.strip_prefix('=')?.trim();
        if !digits.bytes().all(|b| b.is_ascii_digit()) {
            return None;
        }
        digits.parse().ok()?
    };
    Some((
        name.text.clone(),
        query_key(&name.text, &tokens[2..close])?,
        value,
    ))
}

fn query_key(name: &str, tokens: &[Token]) -> Option<String> {
    let operand = query_operand(name, tokens)?;
    Some(format!("?{name}({operand})"))
}

fn query_operand(name: &str, tokens: &[Token]) -> Option<String> {
    let (mut key, rest) = match name {
        "__has_include" | "__has_include_next" => {
            let (header, rest) = query_header(tokens)?;
            return rest.is_empty().then_some(header);
        }
        "__has_embed" => query_header(tokens)?,
        "__has_c_attribute" | "__has_cpp_attribute" => {
            if !after_qualified_name(tokens)?.is_empty() {
                return None;
            }
            (String::new(), tokens)
        }
        _ if tokens.is_empty() => return None,
        _ => (String::new(), tokens),
    };
    let mut depth = 0usize;
    for token in rest {
        if token.is("(") {
            depth += 1;
        }
        if token.is(")") {
            depth = depth.checked_sub(1)?;
        }
        if token.is(",") && depth == 0 {
            return None;
        }
        if !key.is_empty() {
            key.push(' ');
        }
        key.push_str(&token.text);
    }
    (depth == 0).then_some(key)
}

fn after_qualified_name(tokens: &[Token]) -> Option<&[Token]> {
    let (first, rest) = tokens.split_first()?;
    if first.kind != Kind::Identifier {
        return None;
    }
    if !rest.first().is_some_and(|t| t.is("::")) {
        return Some(rest);
    }
    (rest.get(1)?.kind == Kind::Identifier).then(|| &rest[2..])
}

fn query_header(tokens: &[Token]) -> Option<(String, &[Token])> {
    let first = tokens.first()?;
    let quoted =
        first.kind == Kind::String && first.text.starts_with('"') && first.text.ends_with('"');
    if (first.kind == Kind::Header || quoted) && first.text.len() > 2 {
        return Some((first.text.clone(), &tokens[1..]));
    }
    // Macro expansion can produce an angle header as separate preprocessing tokens.
    if !first.is("<") {
        return None;
    }
    let end = tokens.iter().position(|t| t.is(">"))?;
    if end == 1 {
        return None;
    }
    let mut header = String::from("<");
    for token in &tokens[1..=end] {
        if token.space {
            header.push(' ');
        }
        header.push_str(&token.text);
    }
    Some((header, &tokens[end + 1..]))
}

fn number(value: u64, at: &Token) -> Item {
    Item {
        token: Token {
            kind: Kind::Number,
            text: value.to_string(),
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
