import { useRef, useState, type FocusEvent } from 'react';

/**
 * Silent focus (FE ListReportController `_focusSilent`: "the silent attribute suppresses typeahead opening"): the focus
 * the page sets by itself (the list report's initial focus) carries `data-sk-silent-focus` and does not open the
 * field's suggestions or list; the user's focus does.
 *
 * The dropdown of a Mantine combobox field (TagsInput, searchable Select: `openOnFocus`) as controlled props that keep it
 * closed when the field gets a silent focus (`data-sk-silent-focus` while it is focused).
 */
export function useSilentDropdown(o: { onFocus?(): void; onDropdownOpen?(): void } = {}) {
  const [opened, setOpened] = useState(false);
  const silent = useRef(false);
  return {
    dropdownOpened: opened,
    onFocus: (e: FocusEvent<HTMLElement>) => {
      if (e.currentTarget.dataset.skSilentFocus !== undefined) {
        // Mantine opens the dropdown right after onFocus, in the same handler
        silent.current = true;
        queueMicrotask(() => { silent.current = false; });
      }
      o.onFocus?.();
    },
    onDropdownOpen: () => {
      o.onDropdownOpen?.();
      if (silent.current) { silent.current = false; return; }
      setOpened(true);
    },
    onDropdownClose: () => setOpened(false),
  };
}
