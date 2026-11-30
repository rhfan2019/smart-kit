/** Current section while scrolling, and scrolling to a section (OP-08). */
import { useCallback, useEffect, useRef, useState } from 'react';
import { useDynamicPage } from '../page/DynamicPage';
import { animateScroll, PRELOAD_ATTRIBUTE, scrollParent, viewportTopOf } from './scroll';

/**
 * Longest scroll to a section; shorter distances take less (scroll.ts animateScroll). sap.uxap.ObjectPageLayout takes
 * 600 ms (_iScrollToSectionDuration) with an ease-in-out; smart-kit starts at once and eases out (D68).
 */
const SCROLL_TO_SECTION_MAX_DURATION = 450;

export const SECTION_ELEMENT_ID = (scope: string, id: string) => `sk-section-${scope}-${id.replace(/[^\w-]/g, '_')}`;

export function useSectionScrollSpy(scope: string, ids: string[], enabled = true): { active: string | undefined; scrollTo(id: string): void } {
  const [active, setActive] = useState<string | undefined>(ids[0]);
  const page = useDynamicPage();
  const lock = useRef(0);
  /** After an anchor click: the clicked section stays active until the scroll position changes. */
  const clicked = useRef<{ id: string; position: number } | null>(null);
  const recompute = useRef<() => void>(() => {});
  const pageRef = useRef(page);
  pageRef.current = page;

  useEffect(() => {
    if (!enabled || !ids.length) return;
    const first = document.getElementById(SECTION_ELEMENT_ID(scope, ids[0]!));
    const container = scrollParent(first);
    const onScroll = () => {
      if (Date.now() < lock.current) return;
      const position = container instanceof Window ? window.scrollY : container.scrollTop;
      if (clicked.current) {
        if (Math.abs(position - clicked.current.position) <= 2) return setActive(clicked.current.id);
        clicked.current = null;
      }
      const offset = (pageRef.current?.stickyHeight() ?? 0) + viewportTopOf(container) + 8;
      let current = ids[0];
      for (const id of ids) {
        const el = document.getElementById(SECTION_ELEMENT_ID(scope, id));
        if (el && el.getBoundingClientRect().top <= offset) current = id;
      }
      // At the bottom of the page the last section is active.
      const scrolled = container instanceof Window ? window.scrollY : container.scrollTop;
      const atEnd = scrolled > 0 && (container instanceof Window
        ? window.innerHeight + window.scrollY >= document.documentElement.scrollHeight - 2
        : container.scrollTop + container.clientHeight >= container.scrollHeight - 2);
      setActive(atEnd ? ids[ids.length - 1] : current);
    };
    recompute.current = onScroll;
    container.addEventListener('scroll', onScroll, { passive: true });
    onScroll();
    return () => container.removeEventListener('scroll', onScroll);
  }, [scope, ids.join('|'), enabled]); // eslint-disable-line react-hooks/exhaustive-deps

  const scrollTo = useCallback(
    (id: string) => {
      const go = () => {
        const el = document.getElementById(SECTION_ELEMENT_ID(scope, id));
        if (!el) return;
        lock.current = Number.POSITIVE_INFINITY;
        clicked.current = null;
        setActive(id.split('::sub::')[0]);
        const container = scrollParent(el);
        const position = () => (container instanceof Window ? window.scrollY : container.scrollTop);
        const max = () => (container instanceof Window ? document.documentElement.scrollHeight - window.innerHeight : container.scrollHeight - container.clientHeight);
        // The first section starts the page: back to the top, where the header expands again. Any other section: its
        // top under the sticky area. Measured again in every frame: the header snaps and content loads on the way.
        const target = () => {
          if (id === ids[0]) return 0;
          const section = document.getElementById(SECTION_ELEMENT_ID(scope, id));
          const top = section ? section.getBoundingClientRect().top - viewportTopOf(container) + position() - (pageRef.current?.stickyHeight() ?? 0) : position();
          return Math.max(0, Math.min(max(), top));
        };
        el.focus({ preventScroll: true });
        const reduced = typeof matchMedia !== 'undefined' && matchMedia('(prefers-reduced-motion: reduce)').matches;
        // sap.uxap _preloadSectionsOnBeforeScroll: the target loads during the scroll, so it has its content when the
        // scroll ends; the sections passed on the way do not load (lazy content waits for the end of the scroll). Unlike
        // UI5 (the target and the next two, 50 ms later on a desktop) only the target, at once: rendering the next ones
        // (a large table) delayed the first frame of the scroll (D68); they load when the scroll ends, below the target.
        const section = el.closest<HTMLElement>('[data-sk-section]') ?? el;
        const preload = [section];
        for (const s of preload) s.setAttribute(PRELOAD_ATTRIBUTE, '');
        section.dispatchEvent(new Event('scroll'));
        const scroll = () => animateScroll(container, target, reduced ? 0 : SCROLL_TO_SECTION_MAX_DURATION, (stopped) => {
          for (const s of preload) s.removeAttribute(PRELOAD_ATTRIBUTE);
          lock.current = 0;
          // Keep the chosen section highlighted, also when it cannot reach the top (end of the page).
          if (!stopped) clicked.current = { id: id.split('::sub::')[0]!, position: position() };
          recompute.current();
        });
        // Unlike sap.uxap scrollToSection the header does not snap in advance (a jump to the snap position, then the
        // animation): the header snaps on the way, and the target, read in every frame, follows (D68).
        scroll();
      };
      if (pageRef.current) pageRef.current.collapseThen(go);
      else go();
    },
    [scope, ids.join('|')], // eslint-disable-line react-hooks/exhaustive-deps
  );
  return { active, scrollTo };
}
