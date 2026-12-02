---
'@rhfan2019/smart-kit': patch
---

The Chinese calendar locale is imported as `dayjs/locale/zh-cn.js`: importing smart-kit in Node (ESM, no bundler) failed with ERR_MODULE_NOT_FOUND, dayjs has no "exports" map.
