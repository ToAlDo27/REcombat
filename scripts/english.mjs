import ts from "typescript"
import { readFileSync } from "node:fs"

// Only source literals, never comments, regexes, user data or rendered DOM.
// Preserve JSX boundaries, interpolation expressions and surrounding whitespace.
const russian = /[а-яё]/iu
const normalize = text => text.trim().replace(/\s+/gu, " ")

export function localize(code, id, translate) {
  const source = ts.createSourceFile(id, code, ts.ScriptTarget.Latest, true)
  const edits = []
  function rewrite(start, end, text) {
    if (!russian.test(text)) return
    const result = translate(normalize(text), id)
    if (result !== undefined)
      edits.push([start, end, text.replace(/\S(?:[\s\S]*\S)?/u, () => result)])
  }
  function visit(node) {
    if (ts.isJsxText(node)) {
      rewrite(node.pos, node.end, code.slice(node.pos, node.end))
    } else if (ts.isStringLiteralLike(node)) {
      const start = node.getStart(source) + 1
      rewrite(start, node.end - 1, code.slice(start, node.end - 1))
    } else if (ts.isTemplateExpression(node)) {
      const parts = [node.head, ...node.templateSpans.map(span => span.literal)]
      const segments = parts.map(p => {
        const a = p.getStart(source) + 1
        const b = p.end - (ts.isTemplateTail(p) ? 1 : 2)
        return [a, b, code.slice(a, b)]
      })
      const key = segments.map((s, i) => (i ? "{" + (i - 1) + "}" : "") + s[2]).join("")
      if (russian.test(key)) {
        const output = translate(normalize(key), id)
        if (output !== undefined) {
          const values = key.replace(/\S(?:[\s\S]*\S)?/u, () => output).split(/\{\d+\}/u)
          if (
            values.length !== parts.length ||
            values
              .map((v, i) => (i ? "{" + (i - 1) + "}" : "") + v)
              .join("")
              .trim() !== output
          )
            throw Error("Keep the placeholders in order: " + key)
          segments.forEach(([a, b], i) => edits.push([a, b, values[i]]))
        }
      }
    }
    ts.forEachChild(node, visit)
  }
  visit(source)
  let result = code
  for (const [a, b, out] of edits.sort((x, y) => y[0] - x[0]))
    result = result.slice(0, a) + out + result.slice(b)
  return result
}

export function englishUI() {
  const messages = JSON.parse(readFileSync("src/locales/en.json", "utf8"))

  const translate = (key, id) => {
    const value = messages[key]
    if (!value || russian.test(value))
      throw Error("Missing English text in " + id + ": " + key)
    return value
  }
  return {
    name: "recombat-english",
    enforce: "pre",
    transform(code, id) {
      if (
        !id.includes("/node_modules/") &&
        /\/src\/[^/]+\.tsx?$/u.test(id) &&
        russian.test(code)
      ) {
        return localize(code, id, translate)
      }
    },
    transformIndexHtml(html) {
      return html
        .replace('lang="ru"', 'lang="en"')
        .replace(/>([^<>]+)</gu, (s, t) =>
          russian.test(t) ? ">" + translate(normalize(t), "HTML") + "<" : s,
        )
    },
  }
}
