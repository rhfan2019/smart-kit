# 36 草稿与 SideEffects：官方资料证据链与测试完整性证据链（D61、D62）

> 范围：smart-kit-server 的草稿（仿 SAP RAP，ADR-035）、客户端的草稿流程与 `Common.SideEffects`（仿 sap.fe.core 1.154），以及示例“采购订单（草稿）”（PostgreSQL 上的 `/odata/purchasing-draft/`，订单抬头和行项目各一张草稿表）。
> 资料读取日期 2026-11-24。官方网页内容一律是转述，不是原文；需要核对原文请打开链接。

## 1. 资料来源与读取方式

| 类别 | 来源 | 读取方式 |
| --- | --- | --- |
| SAP RAP 官方文档 | help.sap.com，产品 `abap-cloud`，交付物 `abap-rap`（RAP 开发指南）和 `abap-keyword`（ABAP 关键字文档）；ABAP Platform 和 S/4HANA 的相关页 | help.sap.com 的页面是前端渲染的，用它自己的内容接口 `/http.svc/deliverableMetadata`、`/http.svc/pagecontent` 读取正文；链接是该交付物官方的可读地址 |
| SAP 系统里的 RAP 对象 | 用户的 SAP 系统，abap-adt 只读 | `SYCH_BDL_DRAFT_ADMIN_INC`、域 `SYCH_BDL_DRAFT_OPERATION_CODE` 的取值（DD07T）、表 `SDRAFT_ADMIN` 及其 include、`/DMO/I_TRAVEL_D` 行为定义、草稿表 `/DMO/D_TRAVEL_D` |
| SAPUI5 / Fiori elements 文档 | ui5.sap.com 主题页（`/docs/topics/<id>.html`）、它的 GitHub 镜像 `SAP-docs/sapui5`、Fiori 设计指南 v1-154 版 | 直接读取（设计指南的无版本地址 403，用了 v1-154 版） |
| SAPUI5 1.154 源码 | `ui5.sap.com/1.154.0/resources/...`（本地缓存 `.cache/ui5/1.154.0/src`） | `sap/fe/core/controllerextensions/SideEffects.ts`、`services/SideEffectsServiceFactory.ts`、`controllerextensions/editFlow/draft.ts`、`sap/fe/macros/Field`（preload）、`sap/fe/macros/filterBar/DraftEditState`、`sap/ui/model/odata/v4/Context-dbg.js` |
| SAP 词汇表 | `github.com/SAP/odata-vocabularies` 的 Common 词汇（SAP 官方） | 直接读取 |

## 2. 官方资料证据链

每行：资料说了什么（转述）→ smart-kit 怎么落实 → 由哪条测试证明。测试编号见第 3 节。

### 2.1 草稿的数据模型和存储（RAP）

| # | 资料 | 要点（转述） | 落实 | 测试 |
| --- | --- | --- | --- | --- |
| R1 | help.sap.com/docs/abap-cloud/abap-rap/draft（Basic Principles） | 草稿是正式数据的可寻址副本，放在影子表里，激活前不影响业务；每条正式数据最多一份草稿，主键相同 | 草稿表与正式表同键；读写分开 | DR-01、DR-02 |
| R2 | …/abap-rap/draft-runtime | 三种状态：新草稿（无正式数据）、正式、编辑草稿；OData 里用键 IsActiveEntity 区分 | `$metadata` 由服务补 IsActiveEntity 键、HasActiveEntity、HasDraftEntity | DR-01 |
| R3 | …/abap-rap/draft-database-table；关键字文档 ABENBDL_DRAFT_TABLE；SAP 系统 `SYCH_BDL_DRAFT_ADMIN_INC`、`/DMO/D_TRAVEL_D` | 每个实体一张草稿表：正式表的字段同名同类型，加管理 include（创建时间、最后修改时间、管理数据 UUID、操作码、HasActiveEntity、字段变更） | `draftTablesSql()`：`like` 正式表，非键列可空，加 include 的五列（不做 draftfieldchanges） | DR-01、DR-13（直接查草稿表） |
| R4 | 关键字文档 ABENBDL_DRAFT_HANDLING；…/abap-rap/draft-business-object | `with draft` 对整个 BO 生效，不能单个实体启用；组合树里的实体都要有草稿表 | 选项按根和组合声明；节点没有 `draftTable` 时启动报错；示例订单和行项目各一张草稿表 | 启动校验（`draftSets`）、DR-04、DR-13 |
| R5 | …/abap-rap/draft-enabled-associations | 组合树内的关联自动草稿化：草稿到草稿、正式到正式；在草稿根下按关联新建得到草稿子行 | 组合导航自动加 IsActiveEntity 相等条件；在草稿下 POST 得到草稿子行；在正式数据下 POST 被拒 | DR-04、DR-09、DR-11 |
| R6 | SAP 系统域 `SYCH_BDL_DRAFT_OPERATION_CODE`（DD07T 英文文本） | 操作码 N 未变、U 已改、C 新建、D 已删、R 删后重建、L 重建后又删（官方文档没有列出取值，以系统为准） | 草稿表 `draftentityoperationcode` 按此维护；删除的节点标 D 留到激活 | DR-06、DR-13、DR-14 |
| R7 | 关键字文档 ABENBDL_DRAFT_TABLE（例子） | 直接用 SQL 删草稿表会留下框架的元数据，只能通过框架操作 | 草稿只经服务的请求和钩子 `e.change` 修改 | — （约定） |
| R8 | SAP 系统表 `SDRAFT_ADMIN`（include `SDRAFT_ADMIN_DATA`、`SDRAFT_ADMIN_LIFECYCLE_DATA`） | 管理数据：创建人和时间、最后修改人和时间、正式文档的 ETag、在处理人、处理开始时间 | 管理数据表同名字段；`DraftAdministrativeData` 实体集由它读出 | DR-02、DR-07 |

### 2.2 可见性（用户的要求：自己只能看到自己的草稿）

| # | 资料 | 要点（转述） | 落实 | 测试 |
| --- | --- | --- | --- | --- |
| V1 | …/abap-rap/exclusive-draft | 独占草稿只有所有者能改、激活、恢复、丢弃；他人看到的是被锁定的正式数据 | 读草稿实体集 = 正式表 ∪ 本人草稿（`created_by` = 当前用户）；他人按键读草稿 404 | DR-02、DR-09、E2E-DR-01 |
| V2 | Fiori 设计指南 v1-154 Draft Handling（Create and Edit、Which Information Is Shown） | 新建的草稿只属于一个用户，别人看不到；列表里自己的编辑草稿替代正式版本，别人仍看最后保存的版本 | 同上；列表的“全部”条件在服务端按此求值 | DR-09、DR-10、E2E-DR-01 |
| V3 | ui5.sap.com 主题 668ea184（Editing Status）；1.154 源码 `DraftEditState` | 编辑状态六个取值和它们的 `$filter`：全部、全部（隐藏草稿）、未更改、自己的草稿、被他人锁定、他人未保存的更改 | 客户端 `editStateFilter` 与 FE 相同；服务端支持 `SiblingEntity/IsActiveEntity`、`DraftAdministrativeData/InProcessByUser` | DR-10（用客户端的过滤字符串打服务端） |
| V4 | …/abap-rap/draft-query-views | 正式视图的访问控制不作用于草稿，需要草稿查询视图 | 数据范围 `scope` 对并集的两部分都生效（比 RAP 默认更严） | DR-09（范围条件同样作用于草稿行，读取路径相同） |
| V5 | 本人草稿的读取覆盖面 | 资料没有逐项写，按 RAP 语义推出：列表、按键、`$count`、`$expand`、聚合都读同一份数据；草稿外进来的导航只看正式数据 | 并集是实体集的 FROM，所有读取路径共用 | DR-09 |

### 2.3 草稿动作和锁

| # | 资料 | 要点（转述） | 落实 | 测试 |
| --- | --- | --- | --- | --- |
| A1 | …/abap-rap/draft-actions；关键字文档 ABENBDL_DRAFT_ACTION | 动作 Edit、Activate、Discard、Resume、Prepare，名字保留，只在锁主（根）上 | 动作同名，绑定在根；Prepare 也绑定节点；`Common.DraftRoot` 写出 DiscardAction、ResumeAction | DR-01 |
| A2 | …/abap-rap/creating-draft-data（Edit Action）；Common 词汇 Template_EditAction | Edit 把正式数据复制进草稿表并加独占锁；PreserveChanges 为真时只要已有草稿就拒绝，为假时覆盖；Fiori 总是发真 | Edit 复制根和组合（操作码 N）；PreserveChanges 真且已有草稿：本人草稿 409 DraftExists，他人锁着 409 DraftLocked，他人锁过期 409 DraftUnsavedChanges；假：覆盖（他人锁着仍拒绝） | DR-02、DR-07 |
| A3 | 源码 `editFlow/draft.ts` createDraftFromActiveDocument | 409/423 时：有本人草稿就编辑它；他人锁着报“被锁定”；他人未保存的更改先确认，再以 PreserveChanges=false 编辑 | 客户端 `DraftEditStrategy.begin` 同样处理；对象页弹出 FE 的确认对话框（文本取自 FE 消息包） | 单元 draft-edit、E2E-DR-04 |
| A4 | …/abap-rap/creating-active-data（Activate）；…/draft-action-activate-optimized | Activate 先 Prepare，再把草稿落到正式数据（编辑草稿是更新，新草稿是新建），然后丢弃草稿 | Activate 按操作码走应用的 create/update/delete 和钩子，最后删草稿 | DR-04、DR-05、DR-13、DR-14、E2E-DR-02 |
| A5 | …/abap-rap/preparing-draft-instances-for-activation；…/determine-actions | Prepare 只运行分配给它的保存时校验；校验失败不让 Prepare 失败，只报告消息，并阻止随后的 Activate | Prepare 在保存点里试运行激活并回滚，校验错误作为 `sap-messages` 返回，状态 200；Activate 照样被拒 | DR-15 |
| A6 | …/abap-rap/deleting-instances-of-draft-bo | Discard 删除草稿、释放锁；删草稿子行要到激活时才删正式数据；Fiori 删草稿根的 DELETE 当作 Discard | Discard 动作和 DELETE 草稿根都丢弃整份草稿；删除节点标 D | DR-06、E2E-DR-03 |
| A7 | 源码 `editFlow/draft.ts` deleteDraft；FE 文档 Draft Handling（Apply 按钮的说明） | 根有 DiscardAction 时用它，否则 DELETE | 客户端取消时按此选择 | 单元 draft-edit、E2E-DR-03 |
| A8 | …/abap-rap/pessimistic-concurrency-control-locking；ABAP Platform Locking and Resume；关键字文档 `ObjectModel.lifecycle.enqueue.expiryInterval`（默认 PT15M） | 独占锁有时限，之后是乐观阶段；锁随草稿而不是会话 | `lockTimeout` 默认 900 秒；改动会续锁；超时后 InProcessByUser 为空 | DR-07、DR-11 |
| A9 | S/4HANA Locking Mechanism of Draft Versions；Fiori 设计指南（When to Show Which Editing Status） | 锁过期后他人看到“未保存的更改”；他人编辑前先被警告，原草稿丢失 | 见 A2、A3 | DR-07、E2E-DR-04 |
| A10 | …/abap-rap/resuming-locks-for-draft-instances；…/total-etag | Resume 重新加锁，仅当正式数据自 Edit 后没变（总 ETag）；锁过期后对草稿的修改会自动 Resume | Resume 比对 Edit 时记下的根 ETag；每次修改续锁 | DR-11、DR-16 |
| A11 | 源码 ObjectPage controller handleDraftResumeAction | 直接打开一个有正式版本的草稿时调用 ResumeAction | 客户端 `begin` 打开草稿时调用 | 单元 draft-edit、E2E-DR-06 |
| A12 | …/abap-rap/total-etag；关键字文档 ABENBDL_ETAG | 总 ETag 在根上，激活前比对 | Activate 比对，变了就 409 | DR-08、DR-16 |
| A13 | …/abap-rap/uniqueness-check-for-primary-keys | 新键要和正式数据、独占阶段的草稿比对；乐观阶段的他人草稿自动丢弃 | 新建草稿时按此检查 | DR-05（重复键），乐观阶段丢弃见实现 `create`（无单独用例，见 4.） |
| A14 | …/abap-rap/pessimistic-concurrency-control-locking；`ObjectModel.lifecycle.draft.expiryInterval`（默认 P28D） | 长期不动的草稿由生命周期服务自动丢弃，默认 28 天 | `lifetimeDays` 默认 28，Edit 和新建时清理 | DR-18 |
| A15 | 同 A8；Fiori 设计指南（Actions） | 被锁定的对象不能编辑、更新或删除；锁过期后可以删除（警告后） | 正式根上的绑定动作和删除：他人锁着时 409；锁过期后删除连带丢弃其草稿 | DR-12、DR-17 |

### 2.4 确定、校验和编号

| # | 资料 | 要点（转述） | 落实 | 测试 |
| --- | --- | --- | --- | --- |
| D1 | 关键字文档 ABENBDL_DETERMINATIONS；…/abap-rap/changing-and-reading-instances-of-draft-bo | on modify 确定在缓冲区改动后立即执行；Fiori 每次字段改动都是一次对草稿的 UPDATE | 草稿的新建、修改运行 `beforeCreate` / `beforeUpdate`（`e.draft` 为真），结果存进草稿表 | DR-03 |
| D2 | …/abap-rap/determination-and-validation-modelling | 确定和校验对草稿和正式数据行为要一致 | 同一组钩子，用 `e.draft` 区分只在保存时做的事（编号、校验） | DR-03、DR-05 |
| D3 | 关键字文档 ABENBDL_VALIDATIONS；…/abap-rap/validations | 校验总是 on save；有草稿时分配给 Prepare 以便返回消息 | 校验在 Activate 跑（应用的 create/update 钩子），Prepare 试运行报告 | DR-05、DR-15 |
| D4 | …/abap-rap/numbering；关键字文档 ABENBDL_LATE_NUMBERING | 早编号在新建时给键；晚编号要求草稿表有 DRAFTUUID 键 | 只支持早编号（`beforeCreate` 给键或 Guid）；示例的订单号在草稿新建时分配，保存时按规则重排 | DR-05 |
| D5 | /DMO/ 示例行为定义 `calculateTotalPrice on modify`（子行改价，父总价跟着变） | 子实体的确定可以改父实体 | 钩子里的 `e.change`：改同一份草稿里的父实体 | DR-03 |

### 2.5 SideEffects（RAP 与 Fiori elements）

| # | 资料 | 要点（转述） | 落实 | 测试 |
| --- | --- | --- | --- | --- |
| S1 | 关键字文档 ABENBDL_SIDE_EFFECTS；…/abap-rap/side-effects | RAP 行为定义里的 side effects 翻译成 OData 的 `Common.SideEffects` 注解；以关联为源时 V4 在新建、修改、删除时触发 | 示例两条注解：行项目 OrderQuantity → NetAmount；订单 SourceEntities `_Item` → NetAmount、BudgetAmount | side-effects 单元、E2E-DR-02、E2E-DR-05 |
| S2 | Common 词汇 SideEffectsType | 属性：SourceProperties、SourceEntities、SourceEntitiesInserted/Updated/Deleted、TargetProperties（可带 `*`）、TargetEntities、TriggerAction | core `SideEffectsModel` 读这些属性（SourceEvents、Discretionary 不读） | side-effects 单元 |
| S3 | 源码 `sap.fe.macros.Field` handleChange；`controllerextensions/SideEffects` handleFieldChange | 改动写到服务端之后才请求；transient 行跳过 | 先 PATCH 草稿，再请求 | side-effects 单元（发送前不请求）、E2E-DR-02（请求顺序） |
| S4 | 源码 `SideEffectsServiceFactory.computeFieldGroupIds`；FE 文档 Side Effects（Source properties） | 唯一源属性或字段的实体是源实体时立即；多个源属性在离开字段组时 | `sideEffectsOfField` 同规则；字段组离开由 focusout 判断 | side-effects 单元 |
| S5 | 源码 `getContextForSideEffects` | 沿父级最多两层找注解所在类型的上下文 | 同 | side-effects 单元 |
| S6 | 源码 `requestSideEffectsForNavigationProperty`；FE 文档 Source entities | 子表新建、删除触发父实体以该导航为源实体的 SideEffects，按 Inserted / Deleted 区分 | `sideEffectsOfNavigation(…, 'insert' / 'delete')` | side-effects 单元、E2E-DR-05 |
| S7 | FE 文档 Target properties / Target entities；源码 requestSideEffects | 先调 TriggerAction 再读目标；没有目标时整条实体刷新；只有 TriggerAction 时只调用；1:n 目标刷新列表 | 同；目标属性一次 `$select`，导航目标刷新子表 | side-effects 单元 |
| S8 | FE 文档 Draft Handling with the OData V4 Model；参数 `$$patchWithoutSideEffects`；源码（对象页绑定参数） | 显式请求 SideEffects 时 PATCH 的响应不用来更新其他值 | 草稿单元格的 PATCH 响应只取 ETag | op-cell-edit 单元 |
| S9 | 源码 registerFailedSideEffects | 失败的请求在同一上下文下次改动时重发 | 同 | side-effects 单元 |
| S10 | 源码 Field handleChange（未在 V4 文档明说） | 直接保存的页面没有服务端未保存状态，请求也读不到新值 | 只在草稿会话里请求 | 说明见 ADR-035 |

## 3. 测试案例完整性证据链

### 3.1 需求 → 测试

| 需求 | 来源 | 服务端（PostgreSQL，`packages/server/test/draft.test.ts`） | 客户端单元 | 浏览器端到端（`tests/e2e/pg/draft.spec.ts`） |
| --- | --- | --- | --- | --- |
| 示例启用草稿，订单抬头和行项目都有草稿表 | 用户 | DR-01（元数据）、DR-04、DR-13（查行项目草稿表） | — | E2E-DR-01（服务来自 PostgreSQL） |
| 只能看到自己的草稿；读取包含草稿表 | 用户；V1–V5 | DR-02、DR-09 | — | E2E-DR-01 |
| 编辑状态六个筛选值 | V3 | DR-10 | al-draft（已有） | — |
| Edit / PreserveChanges / 锁 / 乐观阶段 / 接手 | A2、A3、A8、A9 | DR-02、DR-07 | draft-edit | E2E-DR-04 |
| 草稿中计算（on modify） | D1、D5 | DR-03 | — | E2E-DR-02 |
| SideEffects：字段改动后重读行和父 | S1–S5、S8 | DR-03（服务端算出） | side-effects、op-cell-edit | E2E-DR-02 |
| SideEffects：子表新建删除 | S6 | — | side-effects | E2E-DR-05 |
| SideEffects：目标规则、TriggerAction、失败重发 | S7、S9 | — | side-effects | — |
| 保存（Prepare + Activate） | A4、A5 | DR-04、DR-05、DR-15 | object-save（已有） | E2E-DR-02 |
| 操作码 N/U/C/D/R/L | R6 | DR-06、DR-13、DR-14 | — | — |
| 丢弃 | A6、A7 | DR-06 | draft-edit | E2E-DR-03 |
| Resume | A10、A11 | DR-11、DR-16 | draft-edit | E2E-DR-06 |
| 总 ETag | A12 | DR-08、DR-16 | — | — |
| 被锁定对象上的动作和删除 | A15 | DR-12、DR-17 | — | E2E-DR-04（被锁定的编辑） |
| 草稿寿命 | A14 | DR-18 | — | — |
| 正式数据只能经草稿修改 | R5、A1 | DR-02、DR-11 | — | — |

### 3.2 运行结果

见第 5 节（本次提交时的运行记录）。

## 4. 已知没做的（有意的偏差）

| 项 | 资料 | 原因 |
| --- | --- | --- |
| `draftfieldchanges` 字段变更位图 | R3 | 格式未公开（官方文档和系统都没有说明） |
| 晚编号（DRAFTUUID 键） | D4 | 示例和模板都用早编号；需要时另做 |
| `activate optimized` 的跳过逻辑 | A4 | 服务端没有 on modify / on save 的分类，激活时跑完整的保存钩子 |
| 乐观阶段他人草稿在新建同键时自动丢弃 | A13 | 已实现，但示例的规则自己分配号码，测试里构造不出同键，没有单独用例 |
| 全局 SideEffects（Enter 键）、`messages` / `permissions` 目标、事件驱动的 SideEffects、SourceEvents | S1、S2 | 示例用不到；FE 文档标明全局 SideEffects 只用于草稿，后续可做 |
| 412 严格处理（`Prefer: handling=strict`） | FE Confirmation Popups | 与草稿无关的独立功能 |
| 离开页面的“保存 / 保留草稿 / 放弃草稿”对话框、未改动时直接丢弃 | Fiori 设计指南 | 客户端已有离开确认；未改动直接丢弃未做 |
| Fiori 设计指南写锁 30 分钟 | 设计指南 | 与 ABAP 默认 PT15M 不同，按 ABAP 取 15 分钟，可配置 |

## 5. 运行记录（2026-11-24，本次提交）

| 命令 | 结果 |
| --- | --- |
| `npx vitest run packages/server/test/draft.test.ts`（PostgreSQL） | DR-01～DR-18 共 18 条通过 |
| `npx vitest run packages/core`（含 `side-effects.test.ts` 7 条、`draft-edit.test.ts` 6 条） | 通过 |
| `npx vitest run`（全部单元测试） | 最终 1160 条：1159 通过，AL-06（已知偶发的图表测试）失败，单独重跑通过；此前的 S22 文本规则和体积预算两处失败已修复 |
| `E2E_EVIDENCE=1 npx playwright test -c playwright.pg.config.ts tests/e2e/pg/draft.spec.ts` | E2E-DR-01～06 共 6 条通过；截图 `docs/36-evidence/` |
| `npx playwright test -c playwright.pg.config.ts tests/e2e/p2-edit.spec.ts tests/e2e/p2-server.spec.ts` | 25 条通过（P2-GEN-05 改为按服务取动作名：测试服务是 CAP 名，PostgreSQL 是 RAP 名） |
| `npx playwright test tests/e2e/p2-draft.spec.ts tests/e2e/p2-edit.spec.ts`（内存测试服务） | 18 条通过（期间发现并修复：409 时只接手本人创建的草稿） |
| `npm run typecheck`、`npm run lint`、`npm run check:ui5`、`npm run size` | 通过（0 错误；check:ui5 0 条未登记） |

截图：`docs/36-evidence/E2E-DR-01.png`（列表里自己的草稿替代正式版本，草稿标记）、`E2E-DR-02.png`（改数量后行净值未保存即更新）、`E2E-DR-04.png`（他人未保存的更改，接手前的警告）。
