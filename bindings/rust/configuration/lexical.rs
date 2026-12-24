use std::ops::Range;

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub(super) enum Kind {
    Identifier,
    Number,
    Character,
    String,
    Header,
    Punctuator,
    Other,
}

#[derive(Clone, Debug)]
pub(super) struct Token {
    pub kind: Kind,
    /// Spelling without line splices.
    pub text: String,
    pub range: Range<usize>,
    /// Whether white space or a comment precedes the token on its logical line.
    pub space: bool,
}

impl Token {
    pub(super) fn is(&self, text: &str) -> bool {
        self.kind != Kind::String && self.kind != Kind::Character && self.text == text
    }

    pub(super) fn is_hash(&self) -> bool {
        self.kind == Kind::Punctuator && matches!(self.text.as_str(), "#" | "%:")
    }

    pub(super) fn is_paste(&self) -> bool {
        self.kind == Kind::Punctuator && matches!(self.text.as_str(), "##" | "%:%:")
    }
}

pub(super) struct Line {
    /// From the end of the previous line terminator to the start of this one.
    pub content: Range<usize>,
    /// After the line terminator.
    pub next: usize,
    /// Tokens after `#` or `%:` when the line is a directive.
    pub directive: Option<Vec<Token>>,
}

/// Splits source into logical lines. Comments and raw string literals can span physical lines.
pub(super) struct Lexer<'a> {
    bytes: &'a [u8],
    pos: usize,
}

const PUNCTUATORS: [&str; 33] = [
    "%:%:", "...", "<<=", ">>=", "->*", "<=>", "##", "%:", "<:", ":>", "<%", "%>", "::", ".*",
    "->", "++", "--", "<<", ">>", "<=", ">=", "==", "!=", "&&", "||", "*=", "/=", "%=", "+=", "-=",
    "&=", "^=", "|=",
];

impl<'a> Lexer<'a> {
    pub(super) fn new(text: &'a str) -> Self {
        Self {
            bytes: text.as_bytes(),
            pos: 0,
        }
    }

    pub(super) fn line(&mut self) -> Option<Line> {
        if self.pos >= self.bytes.len() {
            return None;
        }
        let start = self.pos;
        let mut directive: Option<Vec<Token>> = None;
        let mut first = true;
        loop {
            let space = self.skip_space();
            if self.pos >= self.bytes.len() {
                return Some(Line {
                    content: start..self.pos,
                    next: self.pos,
                    directive,
                });
            }
            if let Some(width) = newline(self.bytes, self.pos) {
                let end = self.pos;
                self.pos += width;
                return Some(Line {
                    content: start..end,
                    next: self.pos,
                    directive,
                });
            }
            let header = directive.as_deref().is_some_and(header_follows);
            let (kind, range) = self.token(header);
            if let Some(tokens) = &mut directive {
                tokens.push(self.spell(kind, range, space));
            } else if first && kind == Kind::Punctuator && self.spell(kind, range, space).is_hash()
            {
                directive = Some(Vec::new());
            }
            first = false;
        }
    }

    /// Tokens of text outside a source file, such as a command-line definition.
    pub(super) fn tokens(mut self) -> Vec<Token> {
        let mut tokens = Vec::new();
        loop {
            let space = self.skip_space();
            if self.pos >= self.bytes.len() {
                return tokens;
            }
            if let Some(width) = newline(self.bytes, self.pos) {
                self.pos += width;
                continue;
            }
            let (kind, range) = self.token(false);
            tokens.push(self.spell(kind, range, space));
        }
    }

    fn spell(&self, kind: Kind, range: Range<usize>, space: bool) -> Token {
        let mut text = Vec::with_capacity(range.len());
        let mut i = range.start;
        while let Some((b, next)) = self.read(i).filter(|&(_, n)| n <= range.end) {
            text.push(b);
            i = next;
        }
        Token {
            kind,
            text: String::from_utf8_lossy(&text).into_owned(),
            range,
            space,
        }
    }

    /// Skips white space and comments on the logical line, returning whether any was skipped.
    fn skip_space(&mut self) -> bool {
        let mut skipped = false;
        loop {
            self.pos = self.skip(self.pos);
            let Some(&b) = self.bytes.get(self.pos) else {
                return skipped;
            };
            self.pos = match b {
                b' ' | b'\t' | b'\x0b' | b'\x0c' | 0 => self.pos + 1,
                // Compilers skip a byte order mark at the start of a file.
                0xef if self.pos == 0 && self.bytes.starts_with(b"\xef\xbb\xbf") => 3,
                b'/' => match self.read(self.pos + 1) {
                    Some((b'/', after)) => self.line_comment_end(after),
                    Some((b'*', after)) => self.block_comment_end(after),
                    _ => return skipped,
                },
                _ => return skipped,
            };
            skipped = true;
        }
    }

    fn line_comment_end(&self, mut i: usize) -> usize {
        loop {
            i = self.skip(i);
            if i >= self.bytes.len() || newline(self.bytes, i).is_some() {
                return i;
            }
            i += 1;
        }
    }

    fn block_comment_end(&self, mut i: usize) -> usize {
        while let Some((b, next)) = self.read(i) {
            if b == b'*' && matches!(self.read(next), Some((b'/', _))) {
                return self.read(next).unwrap().1;
            }
            i = next;
        }
        self.bytes.len()
    }

    fn token(&mut self, header: bool) -> (Kind, Range<usize>) {
        let start = self.skip(self.pos);
        let (b, next) = self.read(start).unwrap();
        let (kind, end) = match b {
            b'<' if header => match self.header_end(next) {
                Some(end) => (Kind::Header, end),
                None => self.punctuator(start),
            },
            b'0'..=b'9' => (Kind::Number, self.number_end(next)),
            b'.' if matches!(self.read(next), Some((b'0'..=b'9', _))) => {
                (Kind::Number, self.number_end(next))
            }
            b'\'' => (Kind::Character, self.quoted_end(next, b'\'')),
            b'"' => (Kind::String, self.quoted_end(next, b'"')),
            _ if identifier_start(b) || self.universal(start).is_some() => self.word(start),
            _ if b.is_ascii_punctuation() => self.punctuator(start),
            _ => (Kind::Other, next),
        };
        self.pos = end;
        (kind, start..end)
    }

    // code-gauge-allow functionNcss -- one scan of the name followed by one table of literal prefixes
    fn word(&self, start: usize) -> (Kind, usize) {
        // Only a prefix of up to three bytes can introduce a literal.
        let mut prefix = [0; 3];
        let mut len = 0;
        let mut i = start;
        loop {
            let (b, next) = match self.universal(i) {
                Some(next) => (b'\\', next),
                None => match self.read(i) {
                    Some((b, next)) if identifier_start(b) || b.is_ascii_digit() => (b, next),
                    _ => break,
                },
            };
            if let Some(slot) = prefix.get_mut(len) {
                *slot = b;
            }
            len += 1;
            i = next;
        }
        let prefix = if len <= prefix.len() {
            &prefix[..len]
        } else {
            &[]
        };
        match (self.read(i), prefix) {
            (Some((b'"', next)), b"R" | b"u8R" | b"uR" | b"UR" | b"LR") => {
                if let Some(end) = self.raw_string_end(next) {
                    return (Kind::String, end);
                }
                (Kind::String, self.quoted_end(next, b'"'))
            }
            (Some((b'"', next)), b"u8" | b"u" | b"U" | b"L") => {
                (Kind::String, self.quoted_end(next, b'"'))
            }
            (Some((b'\'', next)), b"u8" | b"u" | b"U" | b"L") => {
                (Kind::Character, self.quoted_end(next, b'\''))
            }
            _ => (Kind::Identifier, i),
        }
    }

    fn universal(&self, i: usize) -> Option<usize> {
        let (b'\\', next) = self.read(i)? else {
            return None;
        };
        let (b'u' | b'U', after) = self.read(next)? else {
            return None;
        };
        Some(after)
    }

    fn number_end(&self, mut i: usize) -> usize {
        while let Some((b, next)) = self.read(i) {
            match b {
                b'e' | b'E' | b'p' | b'P' if matches!(self.read(next), Some((b'+' | b'-', _))) => {
                    i = self.read(next).unwrap().1;
                }
                b'\'' if matches!(self.read(next), Some((c, _)) if identifier_start(c) || c.is_ascii_digit()) =>
                {
                    i = next;
                }
                b'.' => i = next,
                _ if identifier_start(b) || b.is_ascii_digit() => i = next,
                _ => break,
            }
        }
        i
    }

    /// Unterminated literals end at the line terminator, as in skipped groups.
    fn quoted_end(&self, mut i: usize, delimiter: u8) -> usize {
        loop {
            i = self.skip(i);
            if i >= self.bytes.len() || newline(self.bytes, i).is_some() {
                return i;
            }
            let (b, next) = self.read(i).unwrap();
            if b == delimiter {
                return next;
            }
            i = if b == b'\\' {
                let after = self.skip(next);
                if after >= self.bytes.len() || newline(self.bytes, after).is_some() {
                    after
                } else {
                    after + 1
                }
            } else {
                next
            };
        }
    }

    /// Line splices are not processed in raw string literals.
    fn raw_string_end(&self, open: usize) -> Option<usize> {
        let delimiter_len = self.bytes[open..]
            .iter()
            .take(17)
            .position(|&b| b == b'(')?;
        let delimiter = &self.bytes[open..open + delimiter_len];
        if delimiter.iter().any(|b| {
            matches!(
                b,
                b' ' | b')' | b'\\' | b'\t' | b'\x0b' | b'\x0c' | b'\r' | b'\n'
            )
        }) {
            return None;
        }
        let body = open + delimiter_len + 1;
        let end = self.bytes[body..]
            .windows(delimiter_len + 2)
            .position(|w| {
                w[0] == b')' && &w[1..=delimiter_len] == delimiter && w[delimiter_len + 1] == b'"'
            })
            .map_or(self.bytes.len(), |i| body + i + delimiter_len + 2);
        Some(end)
    }

    fn header_end(&self, mut i: usize) -> Option<usize> {
        loop {
            i = self.skip(i);
            if i >= self.bytes.len() || newline(self.bytes, i).is_some() {
                return None;
            }
            let (b, next) = self.read(i)?;
            if b == b'>' {
                return Some(next);
            }
            i = next;
        }
    }

    fn punctuator(&self, start: usize) -> (Kind, usize) {
        let mut text = Vec::new();
        let mut ends = Vec::new();
        let mut i = start;
        while text.len() < 4 {
            let Some((b, next)) = self.read(i) else { break };
            text.push(b);
            ends.push(next);
            i = next;
        }
        let width = PUNCTUATORS
            .iter()
            .find(|p| text.starts_with(p.as_bytes()))
            .map_or(1, |p| p.len());
        (Kind::Punctuator, ends[width - 1])
    }

    /// The byte at `i` after any line splices, and the index following it.
    fn read(&self, i: usize) -> Option<(u8, usize)> {
        let i = self.skip(i);
        self.bytes.get(i).map(|&b| (b, i + 1))
    }

    fn skip(&self, mut i: usize) -> usize {
        while self.bytes.get(i) == Some(&b'\\') {
            let width = match self.bytes.get(i + 1..i + 3) {
                Some(b"\r\n" | b"\n\r") => 2,
                _ if matches!(self.bytes.get(i + 1), Some(b'\r' | b'\n')) => 1,
                _ => return i,
            };
            i += 1 + width;
        }
        i
    }
}

fn header_follows(tokens: &[Token]) -> bool {
    match tokens {
        [name] => matches!(
            name.text.as_str(),
            "include" | "include_next" | "import" | "embed"
        ),
        [name, ..] if name.is("define") => false,
        [.., operator, open] => {
            open.is("(")
                && matches!(
                    operator.text.as_str(),
                    "__has_include" | "__has_include_next" | "__has_embed"
                )
        }
        _ => false,
    }
}

fn identifier_start(b: u8) -> bool {
    b.is_ascii_alphabetic() || b == b'_' || b == b'$' || b >= 0x80
}

/// Line terminators are LF, CR LF and CR.
fn newline(bytes: &[u8], i: usize) -> Option<usize> {
    match bytes.get(i)? {
        b'\r' if bytes.get(i + 1) == Some(&b'\n') => Some(2),
        b'\r' | b'\n' => Some(1),
        _ => None,
    }
}
