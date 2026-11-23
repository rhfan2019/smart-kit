---
"@rhfan2019/smart-kit": minor
"@rhfan2019/smart-kit-core": minor
"@rhfan2019/smart-kit-server": minor
"@rhfan2019/smart-kit-cli": minor
---

Fixes from web-app-template's backlog (D53). smart-kit-core: `UI.Hidden` as a dynamic expression (`$Eq`, `$Ne`, `$Gt`…, `$Not`, `$And`, `$Or`, `$If`, `$Null`) is evaluated per row (`hiddenExpression`, `isHiddenFor`, `ExpressionModel`) and its paths are selected; a direct save without changes sends no request. smart-kit: a chosen value help suggestion is committed once and keeps its text; smart-kit's queries are not retried on the host's QueryClient, so a failed list shows its error at once; inline row actions hidden by `UI.Hidden`; empty read-only form values show "–"; Share hidden in create mode; empty sub-tables say "There are no entries yet" inside the table; dates right-aligned and column headers aligned like their cells; the initial row focus shows its ring only after keyboard input.
