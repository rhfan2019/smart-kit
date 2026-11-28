---
'@rhfan2019/smart-kit': minor
---

List report as in FE 1.154 (D63): the header starts expanded and a search on start (initialLoad, the default variant, an inbound navigation) collapses it only on phones and tablets (ListReportController onSearch); the initial focus follows `_focusWhenHeaderExpanded` and is set once. One view (`views.paths` with one path) is no tab bar; a view's table title is `header` or TypeNamePlural (hidden when equal to the tab's text), without the row count when the views show counts or with quick variants. `Table` / `TreeTable` take `showRowCount`; `useFilterState().load` and `applySelectionVariant` return whether the query ran.
The initial focus is silent as FE `_focusSilent`: a filter field (TagsInput, searchable Select) gets the focus without opening its suggestions.
