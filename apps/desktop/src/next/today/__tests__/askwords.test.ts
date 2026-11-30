import { expect, it } from "vitest";
import { errorText } from "../../kit";
import { MAYBE_SENT } from "../../projects/actions";

// Today prints a refused ask through errorText, and the maybe sent words must survive it.
it("keeps the maybe sent words on an ask that got no answer", () => {
  expect(errorText(MAYBE_SENT)).toContain("may or may not have gone");
});
