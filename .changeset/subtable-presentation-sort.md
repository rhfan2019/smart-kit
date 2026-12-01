---
'@rhfan2019/smart-kit-core': patch
'@rhfan2019/smart-kit': patch
---

Object page sub-tables read in the order of their presentation (D74): a facet `_Nav/@UI.LineItem#Q` uses the `UI.PresentationVariant#Q` of the target type, a facet `_Nav/@UI.PresentationVariant#Q` its `LineItem` visualization and `SortOrder`; the sub-table gets the facet's annotation path as `metaPath` (`annotationPath` of the table content).
