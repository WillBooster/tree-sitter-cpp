use super::CPLUSPLUS;
use super::lexical::{Kind, Token};
use std::{iter::Peekable, str::Chars};

/// An `intmax_t` or `uintmax_t` value.
#[derive(Clone, Copy)]
struct Value {
    bits: u64,
    unsigned: bool,
}

impl Value {
    const fn signed(value: i64) -> Self {
        Self {
            bits: value as u64,
            unsigned: false,
        }
    }

    const fn truth(value: bool) -> Self {
        Self::signed(value as i64)
    }

    const fn is_true(self) -> bool {
        self.bits != 0
    }
}

/// Evaluates a macro-expanded `#if` condition.
pub(super) fn evaluate(tokens: &[Token]) -> Result<bool, String> {
    let mut parser = Parser {
        tokens,
        index: 0,
        depth: 0,
    };
    let value = parser.comma(true)?;
    if let Some(token) = tokens.get(parser.index) {
        return Err(format!("Unexpected {} in condition", token.text));
    }
    Ok(value.is_true())
}

struct Parser<'a> {
    tokens: &'a [Token],
    index: usize,
    /// Bounds recursion so that deeply nested operands cannot exhaust the stack.
    depth: usize,
}

const MAX_DEPTH: usize = 256;

const BINARY: [&[&str]; 10] = [
    &["||"],
    &["&&"],
    &["|"],
    &["^"],
    &["&"],
    &["==", "!="],
    &["<", ">", "<=", ">="],
    &["<<", ">>"],
    &["+", "-"],
    &["*", "/", "%"],
];

impl Parser<'_> {
    fn comma(&mut self, evaluated: bool) -> Result<Value, String> {
        let mut value = self.conditional(evaluated)?;
        while self.eat(",") {
            value = self.conditional(evaluated)?;
        }
        Ok(value)
    }

    fn conditional(&mut self, evaluated: bool) -> Result<Value, String> {
        self.nested(|parser| parser.conditional_inner(evaluated))
    }

    fn nested(
        &mut self,
        parse: impl FnOnce(&mut Self) -> Result<Value, String>,
    ) -> Result<Value, String> {
        if self.depth >= MAX_DEPTH {
            return Err("Condition is nested too deeply".into());
        }
        self.depth += 1;
        let value = parse(self);
        self.depth -= 1;
        value
    }

    fn conditional_inner(&mut self, evaluated: bool) -> Result<Value, String> {
        let condition = self.binary(0, evaluated)?;
        if !self.eat("?") {
            return Ok(condition);
        }
        let chosen = condition.is_true();
        let then = self.comma(evaluated && chosen)?;
        if !self.eat(":") {
            return Err("Expected : in conditional expression".into());
        }
        let otherwise = self.conditional(evaluated && !chosen)?;
        let mut value = if chosen { then } else { otherwise };
        value.unsigned = then.unsigned || otherwise.unsigned;
        Ok(value)
    }

    fn binary(&mut self, level: usize, evaluated: bool) -> Result<Value, String> {
        let Some(operators) = BINARY.get(level) else {
            return self.unary(evaluated);
        };
        let mut left = self.binary(level + 1, evaluated)?;
        while let Some(op) = operators.iter().copied().find(|op| self.at(op)) {
            self.index += 1;
            let right_evaluated = match op {
                "||" => evaluated && !left.is_true(),
                "&&" => evaluated && left.is_true(),
                _ => evaluated,
            };
            let right = self.binary(level + 1, right_evaluated)?;
            left = apply(op, left, right, right_evaluated)?;
        }
        Ok(left)
    }

    fn unary(&mut self, evaluated: bool) -> Result<Value, String> {
        self.nested(|parser| parser.operand(evaluated))
    }

    fn operand(&mut self, evaluated: bool) -> Result<Value, String> {
        let token = self.tokens.get(self.index).ok_or("Expected an operand")?;
        self.index += 1;
        let operator = operator(token);
        match operator {
            Some("+") => self.unary(evaluated),
            Some("-") => {
                let value = self.unary(evaluated)?;
                Ok(Value {
                    bits: value.bits.wrapping_neg(),
                    ..value
                })
            }
            Some("~") => {
                let value = self.unary(evaluated)?;
                Ok(Value {
                    bits: !value.bits,
                    ..value
                })
            }
            Some("!") => Ok(Value::truth(!self.unary(evaluated)?.is_true())),
            Some("(") => {
                let value = self.comma(evaluated)?;
                if !self.eat(")") {
                    return Err("Expected )".into());
                }
                Ok(value)
            }
            _ => match token.kind {
                Kind::Number => number(&token.text),
                Kind::Character => character(&token.text),
                Kind::Identifier if operator.is_none() => self.identifier(&token.text),
                _ => Err(format!("Unexpected {} in condition", token.text)),
            },
        }
    }

    /// Identifiers left after expansion are `0`, except `true`; a call of one is an error.
    fn identifier(&self, name: &str) -> Result<Value, String> {
        if self.at("(") {
            return Err(format!("Undefined function-like macro {name}"));
        }
        Ok(Value::truth(name == "true"))
    }

    fn at(&self, op: &str) -> bool {
        self.tokens
            .get(self.index)
            .is_some_and(|token| operator(token) == Some(op))
    }

    fn eat(&mut self, op: &str) -> bool {
        let found = self.at(op);
        self.index += usize::from(found);
        found
    }
}

/// C++ alternative tokens. In C, `<iso646.h>` defines them as macros instead.
const ALTERNATIVES: [(&str, &str); 11] = [
    ("and", "&&"),
    ("or", "||"),
    ("not", "!"),
    ("bitand", "&"),
    ("bitor", "|"),
    ("xor", "^"),
    ("compl", "~"),
    ("not_eq", "!="),
    ("and_eq", "&="),
    ("or_eq", "|="),
    ("xor_eq", "^="),
];

fn operator(token: &Token) -> Option<&str> {
    match token.kind {
        Kind::Punctuator => Some(token.text.as_str()),
        Kind::Identifier if CPLUSPLUS => ALTERNATIVES
            .iter()
            .find(|(name, _)| *name == token.text)
            .map(|(_, op)| *op),
        _ => None,
    }
}

fn apply(op: &str, left: Value, right: Value, evaluated: bool) -> Result<Value, String> {
    let unsigned = left.unsigned || right.unsigned;
    if let Some(result) = compare(op, left, right, unsigned) {
        return Ok(Value::truth(result));
    }
    if matches!(op, "<<" | ">>") {
        return Ok(shift(op == "<<", left, right));
    }
    let bits = arithmetic(op, left.bits, right.bits, unsigned, evaluated)?;
    Ok(Value { bits, unsigned })
}

fn compare(op: &str, left: Value, right: Value, unsigned: bool) -> Option<bool> {
    let (a, b) = (left.bits, right.bits);
    let order = if unsigned {
        a.cmp(&b)
    } else {
        (a as i64).cmp(&(b as i64))
    };
    Some(match op {
        "||" => left.is_true() || right.is_true(),
        "&&" => left.is_true() && right.is_true(),
        "==" => a == b,
        "!=" => a != b,
        "<" => order.is_lt(),
        ">" => order.is_gt(),
        "<=" => order.is_le(),
        ">=" => order.is_ge(),
        _ => return None,
    })
}

fn arithmetic(op: &str, a: u64, b: u64, unsigned: bool, evaluated: bool) -> Result<u64, String> {
    Ok(match op {
        "|" => a | b,
        "^" => a ^ b,
        "&" => a & b,
        "+" => a.wrapping_add(b),
        "-" => a.wrapping_sub(b),
        "*" => a.wrapping_mul(b),
        "/" | "%" if b == 0 && evaluated => return Err("Division by zero in condition".into()),
        "/" | "%" if b == 0 => 0,
        "/" if unsigned => a / b,
        "%" if unsigned => a % b,
        "/" => (a as i64).wrapping_div(b as i64) as u64,
        "%" => (a as i64).wrapping_rem(b as i64) as u64,
        _ => return Err(format!("Unexpected {op} in condition")),
    })
}

/// A negative count shifts the other way, and counts beyond the width saturate, as in GCC.
fn shift(left_shift: bool, value: Value, count: Value) -> Value {
    let negative = !count.unsigned && (count.bits as i64) < 0;
    let amount = if negative {
        (count.bits as i64).unsigned_abs()
    } else {
        count.bits
    };
    let bits = if left_shift != negative {
        value
            .bits
            .checked_shl(amount.try_into().unwrap_or(u32::MAX))
            .unwrap_or(0)
    } else if value.unsigned {
        value
            .bits
            .checked_shr(amount.try_into().unwrap_or(u32::MAX))
            .unwrap_or(0)
    } else {
        ((value.bits as i64) >> amount.min(63)) as u64
    };
    Value { bits, ..value }
}

fn number(text: &str) -> Result<Value, String> {
    let invalid = || format!("Invalid integer constant {text}");
    let digits: String = text.chars().filter(|&c| c != '\'').collect();
    let lower = digits.to_ascii_lowercase();
    let (radix, body) = if let Some(rest) = lower.strip_prefix("0x") {
        (16, rest)
    } else if let Some(rest) = lower.strip_prefix("0b") {
        (2, rest)
    } else if lower.starts_with('0') {
        (8, &lower[..])
    } else {
        (10, &lower[..])
    };
    let end = body
        .find(|c: char| !c.is_digit(radix))
        .unwrap_or(body.len());
    let (value, suffix) = body.split_at(end);
    let unsigned_suffix = suffix.contains('u');
    if value.is_empty() || unsigned_suffix && !suffix.starts_with('u') && !suffix.ends_with('u') {
        return Err(invalid());
    }
    let size = suffix.replacen('u', "", 1);
    let valid_size = matches!(size.as_str(), "" | "l" | "ll" | "wb")
        || CPLUSPLUS && matches!(size.as_str(), "z");
    if !valid_size || suffix.matches('u').count() > 1 || !case_consistent(&digits, suffix.len()) {
        return Err(if suffix.starts_with(['.', 'e', 'p', 'f']) {
            format!("Floating constant {text} in condition")
        } else {
            invalid()
        });
    }
    let bits = u64::from_str_radix(value, radix)
        .map_err(|_| format!("Integer constant {text} is too large"))?;
    Ok(Value {
        bits,
        unsigned: unsigned_suffix || bits > i64::MAX as u64,
    })
}

/// `lL` and `Ll` are not valid suffixes.
fn case_consistent(digits: &str, suffix_len: usize) -> bool {
    let suffix = &digits[digits.len() - suffix_len..];
    !suffix.contains("lL")
        && !suffix.contains("Ll")
        && !suffix.contains("wB")
        && !suffix.contains("Wb")
}

/// Values follow GCC on x86-64 Linux: `char` and `wchar_t` are signed.
fn character(text: &str) -> Result<Value, String> {
    let invalid = || format!("Invalid character constant {text}");
    let quote = text.find('\'').ok_or_else(invalid)?;
    let (prefix, rest) = text.split_at(quote);
    let body = rest
        .strip_prefix('\'')
        .and_then(|r| r.strip_suffix('\''))
        .filter(|body| !body.is_empty())
        .ok_or_else(invalid)?;
    let units = units(body, prefix.is_empty() || prefix == "u8").ok_or_else(invalid)?;
    match prefix {
        "" => {
            let value = units
                .iter()
                .fold(0u32, |value, &unit| value << 8 | (unit & 0xff));
            Ok(Value::signed(if units.len() == 1 {
                i64::from(value as u8 as i8)
            } else {
                i64::from(value as i32)
            }))
        }
        "L" => Ok(Value::signed(i64::from(*units.last().unwrap() as i32))),
        "u8" | "u" | "U" if units.len() == 1 => {
            let max = match prefix {
                "u8" => 0xff,
                "u" => 0xffff,
                _ => u32::MAX,
            };
            if units[0] > max {
                return Err(invalid());
            }
            Ok(Value {
                bits: u64::from(units[0]),
                unsigned: true,
            })
        }
        _ => Err(invalid()),
    }
}

/// Code units of a character constant body: bytes for narrow constants, code points otherwise.
fn units(body: &str, narrow: bool) -> Option<Vec<u32>> {
    let mut units = Vec::new();
    let mut chars = body.chars().peekable();
    while let Some(c) = chars.next() {
        let (value, character) = if c == '\\' {
            escape(&mut chars)?
        } else {
            (u32::from(c), true)
        };
        if narrow && character {
            let mut buffer = [0; 4];
            let encoded = char::from_u32(value)?.encode_utf8(&mut buffer);
            units.extend(encoded.bytes().map(u32::from));
        } else {
            units.push(value);
        }
    }
    Some(units)
}

const SIMPLE_ESCAPES: [(char, u32); 12] = [
    ('n', 10),
    ('t', 9),
    ('v', 11),
    ('b', 8),
    ('r', 13),
    ('f', 12),
    ('a', 7),
    ('e', 27),
    ('\\', 92),
    ('\'', 39),
    ('"', 34),
    ('?', 63),
];

/// The value of an escape sequence and whether it names a character rather than a code unit.
fn escape(chars: &mut Peekable<Chars>) -> Option<(u32, bool)> {
    let escape = chars.next()?;
    if let Some(&(_, value)) = SIMPLE_ESCAPES.iter().find(|(c, _)| *c == escape) {
        return Some((value, false));
    }
    let value = match escape {
        '0'..='7' => {
            let mut value = escape.to_digit(8)?;
            for _ in 0..2 {
                let Some(digit) = chars.next_if(|c| c.is_digit(8)) else {
                    break;
                };
                value = value * 8 + digit.to_digit(8)?;
            }
            value
        }
        'x' | 'o' | 'u' | 'U' => numeric(chars, escape)?,
        _ => return None,
    };
    Some((value, matches!(escape, 'u' | 'U')))
}

/// Digits of `\x`, `\o`, `\u` or `\U`, including the braced forms.
fn numeric(chars: &mut Peekable<Chars>, escape: char) -> Option<u32> {
    let radix = if escape == 'o' { 8 } else { 16 };
    let braced = chars.next_if_eq(&'{').is_some();
    let exact = match (escape, braced) {
        ('u', false) => Some(4),
        ('U', false) => Some(8),
        _ => None,
    };
    let mut value = 0u32;
    let mut count = 0;
    while exact.is_none_or(|n| count < n)
        && let Some(digit) = chars.peek().and_then(|c| c.to_digit(radix))
    {
        value = value.checked_mul(radix)?.checked_add(digit)?;
        chars.next();
        count += 1;
    }
    let complete =
        count > 0 && exact.is_none_or(|n| count == n) && (!braced || chars.next() == Some('}'));
    complete.then_some(value)
}
