import { expect, test } from "@playwright/test"

test("the actual token overlay draws distinct status icons and numeric counters", async ({
  page,
}) => {
  await page.setViewportSize({ width: 1000, height: 360 })
  await page.goto("/?embedded=0")
  await page.evaluate(async () => {
    const badgesSource = "/src/conditionBadges.ts"
    const definitionsSource = "/src/conditions.ts"
    const { conditionBadges } = await import(badgesSource)
    const { CONDITIONS } = await import(definitionsSource)
    const svgNS = "http://www.w3.org/2000/svg"
    const svg = document.createElementNS(svgNS, "svg")
    svg.setAttribute("viewBox", "0 0 1000 360")
    svg.setAttribute("width", "1000")
    svg.setAttribute("height", "360")
    svg.style.background = "#26343a"
    document.body.replaceChildren(svg)
    const letters: Record<number, string> = { 0: "M", 1: "L", 2: "Q", 4: "C", 5: "Z" }
    for (let group = 0; group < 4; group++) {
      const x = 95 + group * 235
      const y = 155
      const circle = document.createElementNS(svgNS, "circle")
      circle.setAttribute("cx", String(x))
      circle.setAttribute("cy", String(y))
      circle.setAttribute("r", "75")
      circle.setAttribute("fill", "#526663")
      circle.setAttribute("stroke", "#b0c1ae")
      circle.setAttribute("stroke-width", "3")
      svg.append(circle)
      const effects = CONDITIONS.slice(group * 4, group * 4 + 4).map(
        (definition: { id: string }, index: number) => ({
          id: `${group}-${index}`,
          condition: definition.id,
          source: "",
          duration: null,
          remaining: null,
          timing: "round",
          ...(definition.id === "exhaustion" ? { level: 3 } : {}),
        }),
      )
      if (group === 2) effects.push({ ...effects[2], id: "second-source" })
      const box = {
        min: { x: x - 75, y: y - 75 },
        max: { x: x + 75, y: y + 75 },
        center: { x, y },
        width: 150,
        height: 150,
      }
      const items = conditionBadges(
        box,
        effects,
        (kind: string, position: { x: number; y: number }) => ({ name: kind, position }),
      )
      for (const item of items) {
        if (item.type === "PATH") {
          const path = document.createElementNS(svgNS, "path")
          path.dataset.overlay = item.name
          path.setAttribute(
            "d",
            item.commands
              .map(
                ([command, ...values]: number[]) => letters[command] + values.join(" "),
              )
              .join(" "),
          )
          path.setAttribute(
            "transform",
            `translate(${item.position.x} ${item.position.y}) scale(${item.scale.x} ${item.scale.y})`,
          )
          path.setAttribute("fill", item.style.fillColor)
          path.setAttribute("fill-opacity", String(item.style.fillOpacity))
          path.setAttribute("stroke", item.style.strokeColor)
          path.setAttribute("stroke-opacity", String(item.style.strokeOpacity))
          path.setAttribute("stroke-width", String(item.style.strokeWidth))
          svg.append(path)
        } else if (item.type === "TEXT") {
          const text = document.createElementNS(svgNS, "text")
          text.dataset.overlay = item.name
          text.setAttribute(
            "x",
            String(item.position.x + (item.text.width * item.scale.x) / 2),
          )
          text.setAttribute(
            "y",
            String(item.position.y + (item.text.height * item.scale.y) / 2),
          )
          text.setAttribute("text-anchor", "middle")
          text.setAttribute("dominant-baseline", "central")
          text.setAttribute("fill", item.text.style.fillColor)
          text.setAttribute("font-size", String(item.text.style.fontSize * item.scale.x))
          text.setAttribute("font-weight", "800")
          text.textContent = item.text.plainText
          svg.append(text)
        }
      }
    }
  })
  const icons = page.locator('path[data-overlay^="condition-icon-"]')
  await expect(icons).toHaveCount(16)
  expect(
    await icons.evaluateAll(paths =>
      paths.every(path => (path as SVGPathElement).getTotalLength() > 5),
    ),
  ).toBe(true)
  await expect(page.locator('[data-overlay="condition-count-exhaustion"]')).toHaveText(
    "3",
  )
  await expect(page.locator('[data-overlay="condition-count-poisoned"]')).toHaveText("2")
  await expect(page.locator('[data-overlay^="condition-label-"]')).toHaveCount(0)
  await page.screenshot({ path: "test-results/condition-icons-on-tokens.png" })
})
