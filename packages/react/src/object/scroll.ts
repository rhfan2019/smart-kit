/** Scroll helpers: the nearest ancestor that can scroll (overflow auto/scroll), or the window. */
export function scrollParent(el: Element | null): HTMLElement | Window {
  let cur = el?.parentElement ?? null;
  while (cur) {
    const s = getComputedStyle(cur);
    if (/(auto|scroll|overlay)/.test(s.overflowY)) return cur;
    cur = cur.parentElement;
  }
  return window;
}

export function scrollTopOf(target: HTMLElement | Window): number {
  return target instanceof Window ? target.scrollY : target.scrollTop;
}

/**
 * A growing table's scroll-to-load trigger waits: while a scroll to a section passes by (as lazy content, sap.uxap
 * LazyLoading suppress), or when it lies under the sticky area of its dynamic page (title, pinned header, anchor bar),
 * in the viewport but not to be seen. Content loaded above what is shown would push it down.
 */
export function growingWaits(el: Element): boolean {
  if (el.closest('[data-sk-programmatic-scroll]')) return true;
  return el.getBoundingClientRect().bottom <= stickyBottomOf(el);
}

/**
 * Bottom (viewport y) of what covers the top of the page `el` is on: its sticky title area and anchor bar; at least the
 * top of the window. Content whose bottom is above it is not shown.
 */
export function stickyBottomOf(el: Element): number {
  let bottom = 0;
  const page = el.closest('.sk-dynamic-page');
  if (!page) return bottom;
  for (const s of page.querySelectorAll(':scope > .sk-dynamic-page__sticky, :scope > .sk-dynamic-page__navigation')) bottom = Math.max(bottom, s.getBoundingClientRect().bottom);
  return bottom;
}

export function viewportTopOf(target: HTMLElement | Window): number {
  return target instanceof Window ? 0 : target.getBoundingClientRect().top;
}

/** The scroll container is being scrolled by animateScroll: lazy content waits (ObjectPageLayout Lazy). */
export const PROGRAMMATIC_SCROLL = 'data-sk-programmatic-scroll';

/** Shortest scroll to a section (ms), and one frame (ms). */
const MIN_DURATION = 250;
const FRAME = 1000 / 60;

/** ms after the scroll during which the position follows a target moved by the layout. */
const FOLLOW = 1000;

/** A section to load now, also during a scroll to a section (sap.uxap _preloadSectionsOnBeforeScroll). */
export const PRELOAD_ATTRIBUTE = 'data-sk-preload';

/**
 * Scrolls `container` to `target()` (D68): it moves in the frame of the call already, eases out (cubic) and takes
 * 250 ms up to `maxDuration` by distance (about 200 ms + 1 ms per 8 px). sap.ui.core.delegate.ScrollEnablement, which
 * sap.uxap.ObjectPageLayout scrollToSection uses, animates 600 ms with an ease-in-out (jQuery swing): it hardly moves
 * in its first 100 ms, which reads as a delayed reaction. The target is read in every frame, so a target that moves is
 * followed without a second scroll; the position never moves back. Lazy content in the container waits until the end
 * (sap.uxap LazyLoading suppress / resume). At the end the position is corrected once if the target moved
 * (sap.uxap _correctScrollPositionIfNeeded). User input (wheel, touch, keys, pointer) stops it; then `done(true)`.
 * `maxDuration` 0: at once.
 */
export function animateScroll(container: HTMLElement | Window, target: () => number, maxDuration: number, done: (stopped: boolean) => void): void {
  const host = container instanceof Window ? document.documentElement : container;
  const get = () => scrollTopOf(container);
  const set = (top: number) => container.scrollTo({ top, behavior: 'instant' });
  const from = get();
  const duration = maxDuration <= 0 ? 0 : Math.min(maxDuration, Math.max(MIN_DURATION, 200 + Math.abs(target() - from) / 8));
  let last = from;
  let stopped = false;
  let frame = 0;
  const events = ['wheel', 'touchstart', 'keydown', 'pointerdown'] as const;
  const stop = () => { stopped = true; };
  const release = () => { for (const e of events) container.removeEventListener(e, stop); };
  const finish = () => {
    cancelAnimationFrame(frame);
    host.removeAttribute(PROGRAMMATIC_SCROLL);
    // lazy content that waited checks again
    host.dispatchEvent(new Event('scroll'));
    done(stopped);
  };
  // For a while after the end, the position follows the target when the layout moves it (content above that arrives
  // late, the header snapping): only a moving target counts, so a scroll by someone else is left alone.
  const follow = (end: number, previous: number) => {
    const step = (now: number) => {
      if (stopped || now - end > FOLLOW) return release();
      const to = target();
      if (Math.abs(to - previous) > 1) set(to);
      previous = to;
      frame = requestAnimationFrame(step);
    };
    frame = requestAnimationFrame(step);
  };
  const correct = (now: number) => {
    if (stopped) { release(); return finish(); }
    const to = target();
    if (Math.abs(to - get()) > 1) set(to);
    finish();
    follow(now, to);
  };
  for (const e of events) container.addEventListener(e, stop, { passive: true });
  host.setAttribute(PROGRAMMATIC_SCROLL, '');
  if (duration <= 0) { set(target()); frame = requestAnimationFrame(correct); return; }
  // Progress by frames: the first frame (right after the click) moves by one frame's progress, a long frame by two
  // at most, so no frame jumps far. The step of a frame is its share of the easing applied to what is left of the
  // way to the target as read now: a target that moves is followed smoothly, without a frame that stands still.
  let progress = 0;
  let eased = 0;
  let previous: number | undefined;
  const step = (now: number) => {
    if (stopped) return finish();
    const dt = previous === undefined ? FRAME : Math.min(now - previous, 2 * FRAME);
    previous = now;
    progress = Math.min(1, progress + dt / duration);
    const next = 1 - (1 - progress) ** 3;
    const share = eased >= 1 ? 1 : (next - eased) / (1 - eased);
    eased = next;
    const to = target();
    set(progress >= 1 ? to : last + (to - last) * share);
    last = get();
    frame = requestAnimationFrame(progress < 1 ? step : correct);
  };
  frame = requestAnimationFrame(step);
}
