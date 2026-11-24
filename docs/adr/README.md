# 架构决策记录（ADR）

每篇一个决策，格式：背景 → 决定 → 理由 → 代价 → 状态。推翻某个决策时，不删旧文，把状态改成"已被 ADR-xxx 取代"。

| 编号 | 决策 | 状态 |
| --- | --- | --- |
| [001](001-base-controls.md) | 基础控件用 Mantine | 采纳 |
| [002](002-table-kernel.md) | 表格内核用 AG Grid Community；一期只做网格表格和自动高度两种模式 | 采纳 |
| [003](003-data-fetching.md) | 数据请求用 TanStack Query | 采纳 |
| [004](004-build.md) | Vite library 模式构建 | 采纳 |
| [005](005-testing.md) | 测试栈 | 采纳 |
| [006](006-docs-storybook.md) | 文档与示例用 Storybook | 采纳 |
| [007](007-package-manager.md) | npm workspaces | 采纳 |
| [008](008-csdl-parser.md) | CSDL 与注解解析用 `@sap-ux/*` | 采纳 |
| [009](009-mock-server.md) | 测试服务用 ASP.NET Core OData | 已被 ADR-017 取代 |
| [010](010-routing.md) | 库不依赖路由；示例用 React Router | 采纳 |
| [011](011-component-naming.md) | 组件沿用 Smart* 名字 | 被 ADR-033 取代 |
| [012](012-package-naming.md) | 包名与改名脚本 | 采纳 |
| [013](013-trademark-check.md) | 商标词检查 | 采纳 |
| [014](014-variant-storage.md) | 变体存服务端实体集 | 采纳 |
| [015](015-no-batch-phase1.md) | 一期不用 `$batch` | 采纳 |
| [016](016-export.md) | 导出用 write-excel-file | 采纳 |
| [017](017-mock-server-fe-mockserver.md) | 测试服务改用 `@sap-ux/fe-mockserver-core`（纯 Node） | 采纳 |
| [018](018-edit-strategies.md) | 编辑策略：直接保存与草稿都实现 `EditStrategy` | 采纳 |
| [019](019-draft-test-service.md) | 草稿测试服务 `/odata/purchasing-draft/`（引擎原生草稿） | 采纳 |
| [020](020-responsive-table.md) | 响应式表格自己用 HTML 表格实现 | 采纳 |
| [021](021-charts.md) | 图表和微图表用 SVG 自己实现，数据用 `$apply` | 采纳 |
| [022](022-flexible-column-layout.md) | 弹性分栏由宿主路由驱动 | 采纳 |
| [023](023-messages.md) | 消息模型 | 采纳 |
| [024](024-actions.md) | 动作 | 采纳 |
| [025](025-micro-chart-series.md) | 导航集合上的微型图表用 `$expand` 带 `$orderby`、`$top` 一起读 | 采纳 |
| [026](026-bundling-and-subpaths.md) | 打包规则：用多少付多少；React 包按领域分子路径 | 采纳（P4、P6、P8 待做） |
| [027](027-odata-server-package.md) | 自写 OData V4 服务：`smart-kit-server`、`smart-kit-cli` 两个新包 | 采纳，未实施 |
| [028](028-cards.md) | 卡片：与 SAPUI5 同名（`Card`、`Header`、`*Content`），注解驱动，外观对齐集成卡片，不做 manifest | 采纳 |
| [029](029-npm-publishing.md) | npm 发布：导出条件 `smart-kit-source`、Changesets 四包同步版本、可信发布、打包验证 | 采纳 |
| [030](030-docs-for-coding-agents.md) | 给 AI 编程工具的文档：随包发布 `docs/` 和 Skill，`smart-kit agents` 写 `AGENTS.md` 索引 | 采纳 |
| [031](031-grouping-and-totals.md) | 列表的分组、组小计和总计由服务端 `$apply` 计算；网格表格只有总计 | 采纳 |
| [032](032-ui5-naming-for-controls.md) | 通用控件：控件名、属性、枚举、事件和方法沿用 SAPUI5；实例方法用 ref | 采纳 |
| [033](033-ui5-iron-rule.md) | 铁律：组件、命名空间（只换前缀）、API 和注解语义与 SAPUI5 1.154 一致；注解积木对齐 sap.fe.macros，模板对齐 sap.fe.templates；偏差必须登记，开发后必须核对 | 采纳 |
| [034](034-unmanaged-save-and-batch.md) | 非托管保存（应用自己存、服务管协议）、宿主的事务 `unitOfWork`、JSON 格式的 `$batch`、逐请求授权 `authorize` | 采纳 |
| [035](035-drafts-after-rap.md) | smart-kit-server 的草稿按 SAP RAP 做（每个实体一张草稿表、操作码、锁和总 ETag、Edit / Activate / Discard / Resume / Prepare）；客户端的 Common.SideEffects 按 sap.fe.core 做 | 采纳 |
