// Boots every page at the same instant and lets it tick, so a screenshot taken tomorrow says the same thing.
import { opt } from "./query.js";
export const REAL = Date;
if (opt.now !== "real") {
  const shift = new REAL(opt.now).getTime() - REAL.now();
  class HarnessDate extends REAL {
    constructor(...a) { if (a.length) super(...a); else super(REAL.now() + shift); }
    static now() { return REAL.now() + shift; }
  }
  globalThis.Date = HarnessDate;
}
