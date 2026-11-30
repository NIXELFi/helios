// Plain: settle, shoot, report what the stub could not answer. WAIT=ms to settle longer.
export default async (page, shot) => {
  await page.waitForFunction(() => document.querySelector("#root")?.childElementCount > 0, null, { timeout: 20000 });
  await page.waitForTimeout(Number(process.env.WAIT ?? 2500)); await shot();
  console.log("MISSES", JSON.stringify(await page.evaluate(() => [...(window.__misses ?? [])])));
};
