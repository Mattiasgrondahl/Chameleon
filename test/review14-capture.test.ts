// A browser on a busy computer now and then never answers a request for a screenshot. It is asked once more.
import assert from "node:assert/strict";
import { test } from "node:test";
import { askedAgain, screenshotForCapture } from "../src/capture.js";

const png = Buffer.from("the page");
function page(answers: (Buffer | Error)[], closed = false) {
  const calls: { timeout?: number }[] = [];
  return {
    calls,
    screenshot: async (options?: { timeout?: number }) => {
      const answer = answers[calls.push(options ?? {}) - 1];
      if (answer instanceof Error) throw answer;
      return answer;
    },
    isClosed: () => closed,
    waitForTimeout: async () => {},
  };
}
const late = new Error("page.screenshot: Timeout 20000ms exceeded.\nCall log:\n  - taking page screenshot");

test("no answer in time: one more request, with the usual limit", async () => {
  const p = page([late, png]);
  assert.equal(await screenshotForCapture(askedAgain(p), true, []), png);
  assert.deepEqual(p.calls.map((c) => c.timeout), [20_000, undefined]);
});

test("a second time without an answer is an error", async () => {
  const p = page([late, new Error("page.screenshot: Timeout 30000ms exceeded.")]);
  await assert.rejects(screenshotForCapture(askedAgain(p), false, []), /30000ms/);
  assert.equal(p.calls.length, 2);
});

test("other errors, and a page that was closed, are not asked again", async () => {
  for (const [error, closed] of [[new Error("page.screenshot: Target crashed"), false], [late, true]] as const) {
    const p = page([error, png], closed);
    await assert.rejects(screenshotForCapture(askedAgain(p), false, []), (e) => e === error);
    assert.equal(p.calls.length, 1);
  }
});
