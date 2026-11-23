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
