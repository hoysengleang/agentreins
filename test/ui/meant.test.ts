import { test } from "node:test";
import assert from "node:assert/strict";
import { presence } from "../../ui/lib/meant.js";

/** A page with a clock of its own, that was opened in front or behind another window. */
function page(inFront = true) {
  let at = 1000;
  const p = presence(() => at, () => inFront);
  return { ...p, wait: (ms: number) => { at += ms; } };
}

test("who clicks away on a website that turns into the office doesn't press its buttons", () => {
  const p = page();
  for (let i = 0; i < 40; i++) { p.over(); assert.equal(p.press(), false, `click ${i}`); p.wait(110); } // moving along doesn't help
  p.wait(400);
  assert.equal(p.press(), true, "after a look at the page it counts");
  assert.equal(p.press(), true);
});

test("coming back to the page is like opening it", () => {
  const p = page();
  p.over(); p.wait(60000);
  p.start(); p.over(); p.wait(300);
  assert.equal(p.press(), false);
});

test("a click doesn't count when a window over the office just closed under the pointer", () => {
  for (const inFront of [true, false]) { // you had the office open, or that website opened it behind its window
    const p = page(inFront);
    if (inFront) { p.over(); p.left(); p.behind(); }
    p.wait(5000);
    p.over(); p.wait(150); p.over(); p.front();
    assert.equal(p.press(), false);
    p.wait(499);
    assert.equal(p.press(), false);
    p.wait(500);
    assert.equal(p.press(), true);
  }
});

test("a click that brings the office to the front counts, if the pointer was there for a moment", () => {
  const p = page();
  p.behind(); p.wait(60000);
  p.over(); p.wait(250); p.over(); p.wait(250); p.left(); p.wait(3); p.front(); p.wait(5); // X11 and Firefox: gone for a moment, by the click itself
  assert.equal(p.press(), true);
  p.left(); p.behind(); p.wait(60000);
  p.over(); p.wait(100); p.left(); p.wait(3); p.front(); p.wait(5);
  assert.equal(p.press(), false);
});

test("the time of a pointer that went away and came back starts again", () => {
  const p = page(false);
  p.over(); p.wait(3000); p.left(); p.wait(400);
  assert.equal(p.press(), false);
  const q = page(false);
  q.over(); q.wait(3000); q.left(); q.wait(400); q.over(); q.wait(300);
  assert.equal(q.press(), false);
});

test("a finger has no pointer that moves, and its second tap counts", () => {
  const p = page(false);
  p.wait(60000);
  assert.equal(p.press(), false);
  p.left(); p.wait(600); // it's lifted after each tap
  assert.equal(p.press(), true);
});
