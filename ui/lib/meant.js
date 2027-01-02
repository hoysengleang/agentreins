// Is a click meant for this page? A website can send its tab to your office while you click away on it, or lay a window over
// the office and close it under your pointer. Your next click then lands on a button you never saw. So a press only counts
// once this page has been in front, or under your moving pointer, for half a second.
const BEEN = 500, BLINK = 100;

export function presence(now = () => performance.now(), focused = () => document.hasFocus()) {
  /** @type {number | null} */
  let front = null; // since when the page is in front
  /** @type {number | null} */
  let over = null; // since when the pointer moves here
  /** @type {number | null} */
  let gone = null; // when it left
  const start = () => { front = focused() ? now() : null; over = null; };
  const back = () => { if (gone !== null && now() - gone > BLINK) over = null; gone = null; };
  start();
  return {
    /** The page is there, for the first time or again. */
    start,
    /** It came to the front. Maybe by this very click, so the pointer's time still counts. */
    front() { front = now(); },
    /** Another window came to the front. */
    behind() { front = over = null; },
    /** The pointer moves here. */
    over() { back(); over ??= now(); },
    /** The pointer left. On X11, Firefox also says so for a moment when your click brings its window to the front. */
    left() { gone ??= now(); },
    /** Does this press count? If not, the half second starts again: clicking fast never gets through. */
    press() {
      back();
      const at = now(), counts = [front, over].some((since) => since !== null && at - since >= BEEN);
      if (!counts) front = over = at;
      return counts;
    },
  };
}
