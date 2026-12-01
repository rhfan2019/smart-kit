---
'@rhfan2019/smart-kit-core': minor
'@rhfan2019/smart-kit': patch
'@rhfan2019/smart-kit-server': patch
---

Filter fields through a collection navigation, as Fiori elements 1.154 (D73): `UI.SelectionFields` `_ProcessUses/ProcessCode` filters with `_ProcessUses/any(L1:L1/ProcessCode eq 'P2P' or L1/ProcessCode eq 'P2M')` (includes) and `_ProcessUses/all(L1:not (…))` (excludes); core `conditionPath`, `lambdaPath`, `matchesAny`; `MemoryProvider` filters by "any target row"; "Adapt Filters" offers SelectionFields through navigations; `setSelectionVariant` reads FE's `nav*/prop` names. Server tests for the lambdas FE writes.
