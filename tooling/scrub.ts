/**
 * Takes credentials out of a text before it is recorded, and says whether a text holds one.
 *
 * It knows a credential in two ways: by the name of the field, header, option or form key
 * that carries it, and by the shape that Atoi and the vendors below give their tokens. It
 * cannot know a bare password in a sentence, or a token of a shape it has never seen. So
 * a receipt is still read by a person before it is committed.
 */
const REDACTED = "<redacted>";

const HEADERS = "(?:proxy-)?authorization|(?:set-)?cookie|x-api-key";
const FIELDS = "(?:code|pkce)[_-]?verifier|(?:refresh|access|id|session|auth|bearer|service)[_-]?token|(?:device|user|auth|authorization)[_-]?code|client[_-]?(?:secret|assertion)|(?:api|private|secret)[_-]?key|passphrase";
/** Common words in source code, so an assignment with spaces around the sign is no credential. As a key they count. */
const COMMON_FIELDS = "code|token|secret|password|passwd";
const sensitiveField = new RegExp(`^(?:${HEADERS}|${FIELDS}|${COMMON_FIELDS})$`, "i");
const sensitiveHeader = new RegExp(`^(?:${HEADERS})$`, "i");
const headerLine = new RegExp(`\\b(${HEADERS})([ \\t]*:[ \\t]*)([^\\r\\n]*)`, "gi");
/** Also finds a JSON field when an odd quote earlier in the text hides it from the JSON reader. */
const assignment = new RegExp(
  `((?:\\b(?:${HEADERS}|${FIELDS})\\s*=|\\b(?:${COMMON_FIELDS})=|["'](?:${HEADERS}|${FIELDS}|${COMMON_FIELDS})["']\\s*:)\\s*)("(?:\\\\[\\s\\S]|[^"\\\\])*(?:"|$)|'(?:\\\\[\\s\\S]|[^'\\\\])*(?:'|$)|[^\\s&,;}\\]<>"']+)`,
  "gi",
);

/** Each pattern finds a token by its shape. What the replacement keeps says whose it was. */
const SHAPES: [RegExp, string][] = [
  [/atoi_(service|host|oauth|refresh|code)_[a-z0-9._~+-]+/gi, "atoi_$1_<redacted>"],
  [/\batoi_([a-z]+)_(?=[\w.~+-]*\d)[\w.~+-]{16,}/gi, "atoi_$1_<redacted>"],
  [/\b(gh[pousr]_|github_pat_)\w{20,}/g, "$1<redacted>"],
  [/\b(sk-|[rs]k_(?:live|test)_|whsec_)[\w-]{16,}/g, "$1<redacted>"],
  [/\b(xox[a-z]-|xapp-)[\w-]{10,}/g, "$1<redacted>"],
  [/\b(AKIA|ASIA)[0-9A-Z]{16}\b/g, "$1<redacted>"],
  [/\b(AIza|ya29\.)[\w-]{20,}/g, "$1<redacted>"],
  [/\b(npm_)[A-Za-z0-9]{30,}/g, "$1<redacted>"],
  [/\beyJ[\w-]{8,}\.[\w-]{8,}(?:\.[\w-]*)?/g, "<redacted>"],
  [/(-----BEGIN [A-Z ]*PRIVATE KEY-----)[\s\S]*?(-----END [A-Z ]*PRIVATE KEY-----|$)/g, "$1<redacted>$2"],
  [/\b([a-z][a-z0-9+.-]*:\/\/[^\s/:@"'<>]*:)[^\s/@"'<>]+@/gi, "$1<redacted>@"],
  [/\b(Bearer\s+)(?=[\w.~+/-]*\d)[\w.~+/-]{16,}=*(?![\w."=])/gi, "$1<redacted>"],
];

/** An error's `code` is evidence: a number such as -32000, or words such as invalid_grant. */
const isErrorCode = (value: unknown) =>
  (typeof value === "number" && Math.abs(value) < 100_000) || (typeof value === "string" && /^(?:-?\d{1,5}|[a-z]+(?:_[a-z]+)+)$/.test(value));

function protectedValue(value: unknown, field = "") {
  if (field.toLowerCase() === "code" && isErrorCode(value)) return true;
  return value === null || value === "" || (typeof value === "string" && /^(?:Bearer\s+)?(?:[A-Za-z_.0-9-]{1,24})?<redacted>$/i.test(value.trim()));
}

function scrubValue(value: unknown, scrubText: (text: string) => string): unknown {
  if (typeof value === "string") return scrubText(value);
  if (Array.isArray(value)) {
    if (value.length === 2 && typeof value[0] === "string" && sensitiveHeader.test(value[0])) {
      return [value[0], protectedValue(value[1]) ? value[1] : REDACTED];
    }
    return value.map((item, index) => {
      const previous = value[index - 1];
      return typeof previous === "string" && previous.startsWith("--") && sensitiveField.test(previous.slice(2)) && !protectedValue(item)
        ? REDACTED
        : scrubValue(item, scrubText);
    });
  }
  if (value && typeof value === "object") {
    return Object.fromEntries(Object.entries(value).map(([key, item]) => [
      scrubText(key),
      sensitiveField.test(key) && !protectedValue(item, key) ? REDACTED : scrubValue(item, scrubText),
    ]));
  }
  return value;
}

function redactLiteral(literal: string, field: string) {
  let value: unknown = literal;
  try { value = JSON.parse(literal); } catch {}
  if (protectedValue(value, field)) return literal;
  return literal.startsWith('"') ? JSON.stringify(REDACTED) : literal.startsWith("'") ? `'${REDACTED}'` : REDACTED;
}

function valueEnd(text: string, start: number): number {
  const first = text[start];
  if (first !== '"' && first !== "'" && first !== "{" && first !== "[") {
    const end = text.slice(start).search(/[,}\]\r\n]/);
    return end < 0 ? text.length : start + end;
  }
  const stack: string[] = [];
  let quote = "";
  for (let index = start; index < text.length; index += 1) {
    const char = text[index];
    if (quote) {
      if (char === "\\") index += 1;
      else if (char === quote) {
        quote = "";
        if (stack.length === 0) return index + 1;
      }
    } else if (char === '"' || char === "'") quote = char;
    else if (char === "{" || char === "[") stack.push(char === "{" ? "}" : "]");
    else if (char === "}" || char === "]") {
      if (stack.pop() !== char) return text.length;
      if (stack.length === 0) return index + 1;
    }
  }
  return text.length;
}

function scrubJsonStrings(text: string, depth: number): string {
  let output = "";
  let cursor = 0;
  for (const match of text.matchAll(/"(?:\\[\s\S]|[^"\\])*"/g)) {
    if (match.index < cursor) continue;
    let value: string;
    try { value = JSON.parse(match[0]); } catch { continue; }
    const after = match.index + match[0].length;
    const separator = text.slice(after).match(/^\s*:\s*/)?.[0];
    if (sensitiveField.test(value) && separator) {
      const start = after + separator.length;
      const end = valueEnd(text, start);
      const literal = text.slice(start, end);
      let field: unknown = literal;
      try { field = JSON.parse(literal); } catch {}
      output += text.slice(cursor, start) + (protectedValue(field, value) ? literal : JSON.stringify(REDACTED));
      cursor = end;
    } else {
      if (separator) {
        const start = after + separator.length;
        if (text[start] === "{" || text[start] === "[") {
          const end = valueEnd(text, start);
          const literal = text.slice(start, end);
          try {
            const field: unknown = JSON.parse(literal);
            const safe = scrubValue(field, (item) => scrubText(item, depth + 1));
            output += text.slice(cursor, start) + (JSON.stringify(field) === JSON.stringify(safe) ? literal : JSON.stringify(safe));
            cursor = end;
            continue;
          } catch {}
        }
      }
      const safe = scrubText(value, depth + 1);
      output += text.slice(cursor, match.index) + (safe === value ? match[0] : JSON.stringify(safe));
      cursor = after;
    }
  }
  return output + text.slice(cursor);
}

function scrubText(text: string, depth: number): string {
  if (depth > 32) return REDACTED;
  try {
    const value: unknown = JSON.parse(text);
    const safe = scrubValue(value, (item) => scrubText(item, depth + 1));
    return JSON.stringify(value) === JSON.stringify(safe) ? text : JSON.stringify(safe);
  } catch {}

  const named = scrubJsonStrings(text, depth)
    .replace(headerLine, (match, key: string, separator: string, value: string) =>
      protectedValue(value) ? match : `${key}${separator}${REDACTED}`,
    )
    .replace(/(^|[?&#;\s"'`])([\w%+-]+)=([^&\s"'`<>#]*)/g, (match, boundary: string, key: string, value: string) => {
      let field: string;
      try { field = decodeURIComponent(key.replaceAll("+", " ")); } catch { return match; }
      if (sensitiveField.test(field)) {
        try {
          if (protectedValue(decodeURIComponent(value.replaceAll("+", " ")), field)) return match;
        } catch {}
        return `${boundary}${key}=${encodeURIComponent(REDACTED)}`;
      }
      try {
        const decoded = decodeURIComponent(value.replaceAll("+", " "));
        if (decoded === value) return match;
        const safe = scrubText(decoded, depth + 1);
        if (safe !== decoded) return `${boundary}${key}=${encodeURIComponent(safe)}`;
      } catch {}
      return match;
    })
    .replace(assignment, (match, key: string, value: string) => {
      const field = key.replace(/[\s=:"']/g, "");
      try {
        if (protectedValue(decodeURIComponent(value), field)) return match;
      } catch {}
      return `${key}${redactLiteral(value, field)}`;
    });
  return SHAPES.reduce((safe, [shape, replacement]) => safe.replace(shape, replacement), named);
}

export function scrubCredentials(text: string): string {
  return scrubText(text, 0);
}

export function containsCredentials(text: string): boolean {
  return scrubCredentials(text) !== text;
}

export function serializeProof(value: unknown, scrub = scrubCredentials): string {
  return `${JSON.stringify(scrubValue(value, scrub), null, 2)}\n`;
}
