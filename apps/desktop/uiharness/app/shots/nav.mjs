// Drive the page without writing a script:  NAV='click=Table;wait=500;key=Meta+K;type=upright;shot=search;eval=__harness.offline();shot=offline'
// verbs: click (exact text) | css (selector) | dbl | hover | key | type | wait | eval | shot | list. Values may contain '='.
export default async (page, shot) => {
  await page.waitForFunction(() => document.querySelector("#root")?.childElementCount > 0, null, { timeout: 20000 }); await page.waitForTimeout(Number(process.env.WAIT ?? 2500));
  const t = (x) => page.getByText(x, { exact: true }).first(), run = async (v, f) => { try { await f(); } catch (e) { console.log("STEPFAIL", v, e.message.split("\n")[0]); } };
  for (const step of (process.env.NAV ?? "shot=").split(";").filter(Boolean)) { const i = step.indexOf("="), v = step.slice(0, i < 0 ? undefined : i), a = i < 0 ? "" : step.slice(i + 1); await run(step, async () => {
    if (v === "click") await t(a).click({ timeout: 3000 }); else if (v === "dbl") await t(a).dblclick({ timeout: 3000 }); else if (v === "css") await page.locator(a).first().click({ timeout: 3000 }); else if (v === "hover") await t(a).hover({ timeout: 3000 });
    else if (v === "key") await page.keyboard.press(a); else if (v === "type") await page.keyboard.type(a); else if (v === "wait") await page.waitForTimeout(+a); else if (v === "eval") console.log("EVAL", JSON.stringify(await page.evaluate(a))); else if (v === "shot") await shot(a);
    else if (v === "list") console.log("CONTROLS", JSON.stringify(await page.evaluate(() => [...document.querySelectorAll("button,a,[role=tab],[role=menuitem]")].map((x) => (x.innerText.trim() || x.getAttribute("aria-label") || "").slice(0, 40)).filter(Boolean).slice(0, 120)))); }); if (v !== "shot" && v !== "wait") await page.waitForTimeout(300); }
  console.log("MISSES", JSON.stringify(await page.evaluate(() => [...(window.__misses ?? [])])));
};
