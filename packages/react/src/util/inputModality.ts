let installed = false;

/**
 * Marks the document with the kind of the last user input: `data-sk-input="keyboard"` after a key press,
 * `"pointer"` after a mouse, pen or touch press, none before any input. The table styles show the focus ring of a
 * cell only after keyboard input, so the initial focus of a list report (FE `_setInitialFocus` › `focusRow(0)`) and
 * clicks do not draw one, while keyboard navigation does (the role of `:focus-visible`, which browsers also match
 * for a focus set by a script before any input). Installed once, on the first table.
 */
export function trackInputModality(): void {
  if (installed || typeof document === 'undefined') return;
  installed = true;
  const root = document.documentElement;
  document.addEventListener('keydown', () => { root.dataset.skInput = 'keyboard'; }, true);
  document.addEventListener('pointerdown', () => { root.dataset.skInput = 'pointer'; }, true);
}

/**
 * Focuses an element for the user, not by the user (an initial focus: FlexibleColumnLayout autoFocus, the list
 * report's and the object page's initial focus, FE onPageReady): marked with `data-sk-auto-focus` until it loses the
 * focus, so that it shows no focus ring before keyboard input (styles.css), also where a browser matches
 * `:focus-visible` for a focus set by a script.
 */
export function focusInitially(el: HTMLElement, options?: FocusOptions): void {
  trackInputModality();
  el.dataset.skAutoFocus = '';
  el.addEventListener('blur', () => { delete el.dataset.skAutoFocus; }, { once: true });
  el.focus(options);
}
