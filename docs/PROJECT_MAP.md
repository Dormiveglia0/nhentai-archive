# NH Archive Project Map

## v0.5.0 多数据源

发现页由 `useDiscoverState.ts` 分流，连接页由 `ConnectionSection.tsx` 管理凭据。后端 `ehentai_client.py` 负责站点请求，`ehentai_discover_service.py` 处理列表与详情，`ehentai_import_service.py` 负责下载、打包和本地入库。阅读器与统计沿用现有服务。

## 共享检索栏（2026-12-13）

库页和发现页通过 `folio/ui/SearchComposer` 共用关键词输入、已选条件、清空与提交布局。库页保留本地标签分组，发现页保留远端排除条件。

## 纸本档案馆与远端阅读历史（2026-12-13）

- 整理页 `GovernancePage` 和词典 `DictionaryPage` 默认选中首条并展示编辑区，桌面并排浏览列表，手机按需打开列表。`TasksPage` 控制筛选和详情抽屉，`TaskList` 按日期、类型或进度分组。文件页的 `MediaLibrariesSection` 按路径和异常过滤目录并展开扫描记录。`SettingsPage` 提供章节搜索与快捷跳转。分页数字使用 `IconPager` 和 `folio/styles/base.css`。
- 设置统计由 `settings/DataSection.tsx` 管理周期和馆藏数据，`ReadingStatisticsReport.tsx` 展示可切换每日、星期和时段的图表、作品排行和最近足迹。`Statistics.css` 按内容宽度响应，阅读状态链接到我的库。
- 发现和我的库使用无外框的封面网格，发现页的热门作品可折叠。设置、词典、整理和队列使用同一底色上的分栏或列表。滚动区在 `folio/styles/chrome.css` 预留滚动条位置，设置章节只淡入淡出。
- `library_service.reading_history` 按日期合并本地和远端会话，前端用 `reader_kind` 区分阅读器路由。`GET /api/discover/galleries/{gallery_id}/reader-state` 读取远端会话进度，页数匹配时恢复。
- 登录与首次设密使用 `auth/AuthWakeDemo.tsx` 与空书架共用的 `folio/ui/BookCat.tsx`。SVG 和 CSS 控制猫、尾巴和茶杯蒸汽。主题和印刷风格的色彩、字号变量在 `styles/app.css` 与 `folio/styles/base.css`。
- 有馆藏时 `folio/ui/HomeHero` 用可点选的真实封面和进度替换插画。`workbench/WorkbenchPage` 负责作品来源切换和离线回退。`library/LibrarySummaryStrip` 控制阅读状态与收藏筛选。
- `folio/shell/PageNavigation` 桌面分组共用一个指示条。位置相对于整个导航计算，切页时不重建节点。
- `FolioChrome` 管理可折叠桌面侧栏、移动抽屉、底部快捷导航、主题和快捷指令。`layout/CommandPalette` 提供本地与远端检索及页面跳转。
- `folio/ui/StartCollection` 复用于空库和首页，库页保留直接上传。`folio/ui/FilterDisclosure` 复用在我的库和发现页，窄屏可折叠。

## 我的库随机排序（2026-11-13）

- `libraryHelpers` 增加“随机排序”；`libraryLocation`、`useLibraryState` 和 `api.librarySearch` 传递32位随机种子，保存在库链接中。再次选择同一选项重新随机并回到第一页；普通翻页、历史、详情和刷新不换序，重置及其他排序清除种子。
- `GET /api/library/search` 新增可选 `random_seed`（0至4294967295），`LibraryService` 复用分组的ID分页流程，按种子与作品/组身份的SHA256排序；保留筛选、逐部/手动分组/作者合并及组内分页。不新增依赖或schema，不写作品数据。
- 7项新增回归覆盖稳定分页、不同种子、筛选、分组、只读性及HTTP范围校验；浏览器使用115部既有真实资料的隔离副本，不读取正式库或请求远端。

## 标题、通知与删除回收（2026-10-28）

- `WorkCard`、`WorkGroupCard`、`DiscoverCard` 的截断名称用原生 `title` 保留全名；共用表单字体重置降低选择器权重，普通/紧凑动作统一13px。库、审批、目录和资料操作使用短文案及规则尺寸，必要的完整动作名保留在无障碍标签。
- `NotificationService._message` 同时渲染主标题和副标题，纯文本/HTML同步显示内容标签、原作、角色和分类；复用词典匹配，未知词保留原文、忽略项不采用旧译名。手机邮件封面与正文上下排列，保留内嵌封面与HTML转义，不调用机器翻译。预览和测试数据保留标题的各语种字段。
- `FileMaintenanceService._remove_work_records` 在删除作品、清除媒体库专有作品时同步移除对应 `library_items` / `library_changes`，不制造解除关联的扫描元数据；全部文件删除成功后才移除记录。现有缺失/离线来源的保留与手动清理保护不变。
- `ArchiveService._read_thumbnail` 解码后在删除共用锁内核对作品仍存在再发布缓存；`clear_unused_covers` 被导入、扫描和远端替代复用，只回收不再被作品/文件引用的旧封面。删除预览也纳入该作品的旧封面。远端替代源文件的24小时备份独立保留。
- 无新增API、依赖或schema迁移。发布与历史无引用派生文件清理证据以 `/opt/nhentai/backups/20261028-title-mail-cleanup/` 为准。


## 阅读面板、布局设置与下滚隐藏（2026-10-27）

- `ReaderPage.activePanel` 统一信息、设置、索引与跳页；信息/设置用 `ReaderPopup` 共用中央容器，先出后入、Escape/背景关闭和焦点返回，窗口内也能直接切换。`ReaderToolbar` 不再维护原生popover。
- `ReaderInfoPanel` 仅负责实际作品内容与动作，桌面横排封面、标题进度和标签；自然比例封面与统一简短按钮，只有内容确实放不下时滚动一个正文区域。
- `ReaderSettingsPanel` 提供单页/连续、适高/适宽/原图、四档宽度、方向、三档间距、桌面双页、缩放和恢复默认。`useReaderPrefs` 校验旧偏好并持久保存布局及用户选择的模式，首次无选择时沿用服务端默认。`SinglePageView` 双页复用逐页竞速与重试；键盘、点击区和底部导航统一按组翻页，手机自动用单页。
- `ReaderViewport` 识别滚轮、触摸和滚动条向下阅读，立即隐藏控件；程序恢复和弹窗内滚动保留控件。`WebtoonView.layoutKey` 在适配、宽度或间距变化时重新锚定当前页，防止几何变化回写错误进度。

## 双来源阅读与远端替代（2026-10-26，开发实现完成）

- 绑定作品在本地/远端页数一致且远端目录完整时，每页按实际加载完成顺序选择来源；本地准备完成不会强制覆盖已经显示的远端页。保留懒加载、失败回退、版本化进度和阅读会话。旧逐页字节核验接口保留兼容，但不再是自动选择来源的前提。
- 远端详情预览始终读取远端页面；本地卡片、本地详情和已入库远端详情提供“远端”阅读入口。
- `POST /api/works/{work_id}/replace-remote` 复用 `remote_import` 队列，由 `RemoteReplaceService` 校验完整ZIP图片条目CRC及页数、来源身份和绑定后替换。保留作品ID、收藏和元数据，重置阅读进度；原CBZ备份为同目录隐藏 `.bak` 文件，替换成功后保留24小时，到期由后台每分钟检查清理；`remote_replacement_backups` 独立记录到期时间与SHA256，删除任务不影响清理。任务详情显示路径、到期时间和已清理状态。只读、多来源及扫描/缓存/核验/迁移冲突拒绝操作。数据库异常恢复原文件；进程突然退出或挂载中断仍需根据备份检查恢复；未完成替换的备份不自动清理，内容变化或被作品引用的备份保留。
- 用户已授权验收部署；`/tmp/nh-remote-replace-20261026/` 隔离真实副本已通过1440/1365/390页面、预览真实解码、远端赢过慢本地、实际61页下载替换、备份哈希、24小时期限及模拟到期后台清理验收。临时远端凭据已清除。全量回归485项通过、1项旧计时断言失败；断言改用操作起止时间后14项定向复验通过。正式发布以本轮CI及发布记录为准。


## 任务提醒去重（2026-10-23）

- `layout/TaskDock.tsx` 在浏览器 `nh-archive:task-dock-dismissed:v1` 保存最近200条关闭记录，以任务ID和创建时间区分身份。运行、排队、暂停、取消中共用通知状态，失败按更新时间识别新一次失败；先过滤关闭项，再计算数量和展示前两项，其他任务结束或新任务出现不带回旧提醒。
- 关闭记忆跨路由卸载和刷新；存储不可用或写满时保留本次页面会话的内存副本，同样适用于关闭连接错误。任务中心、服务端任务和重试接口不变。`e2e/taskdock.spec.ts` 使用隔离库的真实记录回放验证生命周期，不向媒体库写入测试任务。

## 刮削跳过绑定与挂载迁移（2026-10-22）

- `MetadataRefreshService.queue/tick/decide`及媒体库刮削待处理统计统一排除已绑定作品；`LibraryIndexService._persist`和媒体库设置更新保留完成状态。下载保存明确远端ID，索引完成统一使用`completed`；启动归并旧`done`和已绑定的遗留待处理状态，手动整理入口不受影响。
- `LibraryMigrationService`允许可写`local/mounted`目标，挂载归档在本地暂存核验后独占发布并回读校验，复用`sync_directory`兼容FUSE目录同步。收藏、阅读、元数据、标签与作品身份不重新导入；`MigrationPanel`开放挂载库选项。失败、取消、同名保护及绑定重复扫描有针对性回归。
- 实现提交`83bb1c11927e47a32185c75bb2dcfa24dc5caa6e`通过473项CI回归、Web和镜像验证后发布；正式116部旧下载迁入Google，源/目标SHA256与云端MD5全部匹配。19张受保护表及其他来源保留，116条旧索引和1条失效关联通过既有元数据清理接口移除；watch及本轮临时暂停的原运行任务已恢复，维护会话撤销。备份与最终证据在 `/opt/nhentai/backups/20261022-bound-scrape-migration/`，`operation.json`已完成。

## 数据库运行生命周期（2026-10-22）

- `main.py:lifespan` 在后台服务启动前保留一个无活动事务的SQLite连接，完整消费schema查询以打开WAL；后台服务关闭后再释放，避免短请求间的最后连接清理反复取得独占锁。普通请求仍使用独立连接，默认检查点不变，不共享连接执行并发SQL。
- `Database.connect` 在PRAGMA初始化失败时也关闭连接；`test_database_lifespan.py` 验证WAL身份稳定、写入及TRUNCATE检查点可完成、退出后资源释放，`test_database.py` 保留无GC句柄上界并覆盖失败初始化。无新接口、配置、依赖或schema。
- 实现提交 `8a8745309ad0da0b7a5a8ce2477e79112a68ee25` 经457项CI回归及隔离镜像验证后发布；正式阅读缓存140/138恢复、实际页图/缩略图及36次并发访问通过，句柄26→26。数据、来源和临时资源清理审计见 `/opt/nhentai/backups/20261022-reader-lock/final-verification.json`；恢复期间授权的共享rclone临时限速已还原，不是应用新配置。

## 人工审批数据操作（2026-10-21）

- 复用 `/api/governance/metadata-refresh/apply`、整理字段保存及 `/api/library/scrape-queue/{item_id}/decision`，保留作品版本、人工字段和重复绑定保护；没有新增接口、配置或schema。人工接受5页以内附页差不等于修改全局自动规则。
- 已新增518个远端绑定，3部既有绑定及1个同指纹重复审批项确认完成；原有来源和阅读资料审计通过。最终决定与留审清单见 `/opt/nhentai/backups/20261021-manual-review/operation.json`，后续操作不得重复绑定或覆盖明确保留的人工语言字段。

## 扫描I/O与连接释放（2026-10-21）

- `Database.connect` 使用会在事务上下文结束后关闭的SQLite连接；保留原提交、回滚及写入游标的lastrowid/rowcount。显式持有的扫描lookup连接仍由调用方关闭，借用连接不另行提交或关闭。
- `LibraryIndexService.scan_changes` 在同一来源锁内完成元信息检查和必要的索引更新，将已取得的清单及stat结果交给 `_scan`，增删、修改及首次核对都不再二次遍历挂载。无变化不创建扫描记录、不打开归档；仍保留ctime、大小、mtime、身份、稳定等待、超时、空挂载和重命名保护。
- `LibraryMonitorService` 的周期检查调用 `scan_changes`，原生事件和稳定重试继续使用定向 `scan`。没有新增配置、schema或rclone控制接口。
- 455项后端回归、Web构建和镜像验证通过，实现提交 `d8e7128ed3788fe90f036fc617a29dedacc82fc5` 已发布。正式挂载库恢复原300秒自动检查，1822个不变归档解析0，随后未变化检查不新增扫描记录；运行证据见 `/opt/nhentai/backups/20261021-scan-io/`。

## 封面核对与以图刮削（2026-10-19）

- `CoverSimilarityService` 使用 `ImageHash==4.3.2` 的256位pHash/dHash；本地封面限定数据目录并按大小/mtime缓存，远端图片经既有CDN客户端读取，限制8MB/3000万解码像素，不写派生文件。JPEG先复用Pillow的draft缩小解码，再检查像素上限，与扫描保持一致；不关闭解压炸弹保护。分数是图像特征距离，不是正确率。
- `ImageSearchService` 直连 SoutuBot 标准 multipart `/api/search`，仅接收schema 2.x中的有效nhentai ID，不访问第三方返回的链接。图片重编码去除EXIF，最长边1200px；请求间隔至少5秒，403/429/故障进入独立冷却。429明确返回“今日搜索次数已用完”时保守等待24小时，不按普通五分钟冷却重试；错误正文只读取前4096字节。不使用验证码绕过或额外凭据。
- `/api/governance/metadata-refresh/preview` 增加单作品 `image_search=cover|page`；整理/审批/上传共用面板提供明确上传说明及两个入口。默认文字搜索和扫描不向SoutuBot上传图片。内页读取复用版本化直接读取与挂载限时子进程，不下载整个归档。
- `MetadataRefreshService.enqueue_batch(work_ids, reverse_images=False)` 创建持久化 `metadata_scrape` 任务，现有自动刮削线程执行，复用nhentai前台优先限速；任务中心暂停、恢复、取消、失败重试共用控制。nhentai或SoutuBot的429保存冷却截止时间到任务target，等待后重试同一部，暂停重启也不提前请求或推进游标。已绑定/已忽略作品保留；未完成图片核对、页数/语言/人工作者冲突、重复绑定和并发变更留审。以图候选必须核对两张不同且非相邻内页，pHash/dHash相似度均达到98%，仍核对封面和总页数。来源证据写入原有scrape_result_json；不更改schema或源文件。
- 用户明确授权当前库的一次性批量搜图及绑定，操作备份在 `/opt/nhentai/backups/20261019-cover-scrape/`；发布与数据操作证据分开保存。

## 整理队列与轻量文件检查（2026-10-19）

- `GovernanceService.queue(q,status,page,per_page)` / `/api/governance/queue`：服务端关键词、问题分类与分页，默认30、最多100部；响应增加`total/page/per_page/counts`，原`summary`保留。`useGovernanceState`与`GovernanceQueueRail`使用同一查询，保存/核对/批量完成后刷新当前页，分页复用`IconPager`。
- `SourceRenameControl`每部作品只渲染一次，多源可选择实际文件；编辑框不含扩展名，固定后缀附加到请求，后端拒绝格式变更。侧栏保留有界滚动，避免菜单被底栏挡住。`SourceRenameService`优先原子无覆盖重命名，挂载不支持该标志时独占复制、SHA256核验、持久化准备记录，再移除旧路径并更新原索引；恢复兼容原列表版本和新的复制校验记录，不新增schema。
- `LibraryIndexService.scan_changes`维护元信息快照；本地复用未变目录的名称列表，挂载库复用原限时子进程列举元信息。对比清单、大小、修改/状态变更时间及身份；修改按路径处理，增删复用该轮清单核对，无变化不进入索引扫描。元信息变化但mtime/大小保留时仍会重新解析，稳定等待与持久重试保留。
- `MediaLibraryActivity`的未知总量进度条改为CSS transform动画，支持暂停和减少动态效果。无schema迁移或新依赖。90项服务/HTTP回归及Web构建、四种宽度真实副本交互通过；真实扫描60帧采样中位帧间隔约16.7ms，挂载临时文件兼容检查通过。发布状态见本阶段release.json。

## 本地与远端标签展示去重（2026-10-19）

- `work_tag_display.visible_work_tags` 在同一作品、同一类别内合并显示名重复的来源，归一空白与大小写；CBZ原名通过该作品已知词典译名对应远端标签。优先保留远端记录的链接，合并后仍暴露冲突或待确认状态，不修改原始行。
- `LibraryService._attach_tags`、`GovernanceService` 的标签/当前字段/检查计数及 `LibraryGroupService.tags` 共用该规则。分组标签每部作品只计一次；整理队列复用单部检查计数，原始标签仍完整参与核对指纹。
- 57项聚焦回归通过，词典审批按独立词条计数，包含同译名条目的分别确认；私有真实库的详情、标签跳转和整理字段在1440、1365、390、320宽度检查通过。只读备份核对6117条来源记录，642组重复显示已消除。无schema迁移、新依赖或源文件回写。

## 刮削审批并入整理（2026-10-18最新修正）

- `GovernancePage` 提供作品整理与刮削审批两个视图，审批组件移到 `governance/ScrapeReviewQueue.tsx`，只挂载当前视图；统一入口为 `#governance?view=scrape`，旧 `#scrape` 及其筛选参数兼容。库和扫描状态的审批链接同步更新。
- 审批复用 `GovernanceWorkHeader` 展示当前封面、`MetadataCard` 展示来源对照与最终值；作者/社团/标签词典建议和多选语言沿用整理控件。语言键去除远端词条的附加说明，避免同一种语言生成重复选项。
- `GovernanceService.work_governance` 新增可空 `remote`，只返回已绑定作品的本地缓存字段，不请求远端或改变源资料；无schema迁移。审批保存后保留当前作品，重读整理数据与来源版本，再允许继续编辑或处理。
- `scrape-review.spec.ts` 在私有真实归档副本验证四种宽度、旧入口、封面解码、词典/语言、连续保存、远端绑定后资料及导航；写入测试要求显式指定 `/tmp/nh-governance-review-*`。

## 刮削与分组卡片优化（2026-10-18）

- 整理页的 `MetadataEditor` 在同一个元数据区域切换“编辑字段 / 刮削元数据”，保留未保存修改拦截和忙碌状态；不再在作品标题下插入独立折叠模块。`MetadataScrapePanel` 在整理、审批和上传中复用透明嵌入样式，按容器宽度排列候选与字段对比。
- `WorkGroupCard` 首次从实际可用封面中随机选择一张后固定；已按最新要求删除轮播、预载和相关状态。正文显示实际作品总数与封面作品名，底部复用普通作品的 `folio-library-read-action`；标题/按钮规则须覆盖全局按钮字体重置。
- `LibraryGroupService.tags` 批量汇总当前筛选匹配的组成员标签；本地/远端重复记录及同一词典身份别名在每部作品中只计一次。`/api/library/search` 的 `group.tags` 包含 `key/display/count`，前端复用单行 `TagScroller`，数量以12px深色基线文字显示，隐藏滚动条。无数据库迁移或新依赖。
- 词典补译为一次经核对的数据操作，不增加内置题材词库：70条中文译名、26条专名保留原文，其他类别与已有有效译名保持原样；备份与操作记录在正式部署目录的 `backups/20261018-tags-scrape-groups/`。

## 导入、整理与分组（2026-10-18）

- 需求及验收顺序见 [CURRENT_REQUIREMENTS.md](CURRENT_REQUIREMENTS.md)。
- `nhentai_client.py` 统一缓存外请求节流，后台刮削使用低优先级上下文，遵守冷却与取消；`file_identity.py` 将文件系统无符号64位标识无损映射为SQLite有符号整数。归档可读但无法生成安全封面时保留作品和提示。
- `library_scan_runs.progress_json` 保存阶段、当前路径、真实计数及最近20条操作；`MediaLibraryActivity` 展示进度、控制与历史。`metadata_refresh_service.py` 提供保存候选的审批清单、指定来源、版本校验与决定；手动审批在同一事务中保存元数据和完成状态。
- `libraryLocation.ts` / `useLibraryState.ts` 负责库内筛选、分页、视图和滚动历史；翻页使用 pushState，滚动保存节流。
- `GovernancePage` 集中刮削、双来源控制、词典建议和语言多选。人工作者/社团/标签/语言同时写入元数据和标签关联，后台同步及重扫保留人工值。
- `source_rename_service.py` / `source_renames`：同目录、保留扩展名，优先Linux原子无覆盖重命名；不支持时独占复制并核验内容，保留来源锁、缓存锁和在用检查。移除旧路径前持有数据库写锁复查，准备记录先于文件变更，启动恢复后才启动扫描。更新原索引与关联、保留作品和阅读身份；未完整核验时保留文件并阻止扫描。
- `library_group_service.py` / `work_groups` / `work_group_members`：一个作品最多属于一个手动组，成员外键随作品删除清理；分组变更参与库版本通知，并校验组版本。聚合匹配作品的轻量索引后分页，批量选择仅包括当前筛选匹配的成员。作者身份结合远端ID、词典和别名，按完整作者集合归组，手动组优先。
- 新增 `/api/library/groups` 创建与组详情/修改/解散接口；`/api/library/search` 可选 `group_by` / `group_key`，默认保持旧的逐部返回。`WorkGroupCard` 提供首次随机固定封面，`WorkGroupDialog` 管理组内作品。
- `/api/works/{id}/source-rename`、`/api/library/scrape-queue` 及决定接口均沿用应用认证。审批现归属整理页，旧 `#scrape` 仅为兼容入口。

## 网页上传与文件权限（2026-10-17）

- `library/UploadDialog.tsx` 与 `UploadDialog.css`：我的库上传入口，ZIP / CBZ 目标库选择、自动匹配与手动填写；复用 `MetadataScrapePanel` 的搜索、候选比较和确认。
- `POST /api/library/upload` → `upload_service.py`：流式接收、2 GB 上限、归档校验与临时目录回收，通过 `ArchiveService.ingest_cbz(index_source=True)` 保存 CBZ 并建立来源索引。上传后的匹配始终需确认；上传索引不进入后台自动刮削队列。无数据库迁移。
- 媒体库配置新增 `allow_writeback` / `allow_delete`，仅挂载模式使用，默认关闭；删除预览、执行和治理回写分别检查对应权限。原有来源版本、在用保护与路径校验保留。
- 文件标题左侧显示数量状态，右侧固定短文案操作；派生文件用“批量”进入整行选择，受保护记录仅显示原因。


当前模块定位先读 [AGENT_MAP.md](AGENT_MAP.md)。当前状态见 [PROJECT_STATUS.md](PROJECT_STATUS.md)，本次页面布局记录见 [SITE_LAYOUT_REFINEMENT.md](SITE_LAYOUT_REFINEMENT.md)。媒体库架构和上一版发布证据分别见 [MEDIA_LIBRARY_UPDATE.md](MEDIA_LIBRARY_UPDATE.md)、[READER_MEDIA_EXPERIENCE_UPDATE.md](READER_MEDIA_EXPERIENCE_UPDATE.md)。

## 运行与部署

- React/TypeScript/Vite 前端：`apps/web/`；FastAPI/SQLite 后端：`apps/api/`。
- 根目录 `npm run dev` 调用 `scripts/dev.py`，同时启动8001 API和5173 Web；端口可由 `NH_ARCHIVE_API_PORT` / `NH_ARCHIVE_WEB_PORT` 覆盖。
- 开发源码目录为 `nhentai-dev`，测试数据在独立 `.local-data/`；正式部署 `/opt/nhentai` 仅保存 Compose、`data/` 和 `backups/`，不得提交源 CBZ、封面、缓存、密钥或数据库。
- `.github/workflows/ci.yml` 每次推送/PR运行API测试、Web构建和 `scripts/smoke_image.py` 的隔离Compose检查；推送通过后发布GHCR分支/SHA标签，main同时发布latest，版本标签发布对应版本。
- `Dockerfile` 构建前端并封装API运行模块；测试依赖独立在 `requirements-dev.txt`。`compose.yaml` 拉取已发布镜像，无本地build，固定列出容器名、`4349:8000` 和 `./data:/data`，自定义时直接编辑这几行。正式服务4349，健康检查 `/api/health`。
- 正式部署使用注册表 `:latest` 镜像，发布记录保存实际摘要用于核对与回滚。保存上一镜像与一致性 SQLite 备份，验证源文件、作品、进度、会话与认证保留；正式数据库不作为功能测试库。

## 后端所有者

| 层 | 所有者与职责 |
| --- | --- |
| 入口与组装 | `app/main.py`、`container.py`、`config.py`；统一服务注册、启动/关闭、环境配置 |
| HTTP | `app/api/` 的 auth、discover、library、works、files、governance、dictionary、exports、jobs、settings、subscriptions 与 system；校验输入，调用对应服务 |
| 数据库 | `database.py`；WAL、外键、5秒 busy timeout、索引、旧schema升级与便携受管路径 |
| 远端 | `nhentai_client.py`、`discover_service.py`；真实分页、标签、详情、CDN代理、请求缓存/429退避，批量查询导入状态 |
| 库与导入 | `library_service.py`、`import_service.py`、`archive_service.py`；真实作品、标签、归档解析与去重 |
| 媒体库 | `media_library_service.py`、`library_index_service.py`、`library_scan_service.py`、`library_monitor_service.py`；目录、只读属性、增量索引、监控与补偿 |
| 迁移 | `library_migration_service.py`；只迁移独立本地导入，预览、复制/移动、冲突、哈希验证、事务切换来源，保留作品ID与进度 |
| 阅读 | `reader_service.py`、`archive_cache_service.py`、`reader_bridge_service.py`；进度、可见时长、版本缓存/直接读取、逐页核验与双来源 |
| 治理 | `governance_service.py`、元数据/翻译服务；字段、标签、人工核对、语言与置信度刮削，显式选择的 ComicInfo 原子回写 |
| 词典 | `dictionary_service.py` 与翻译服务；候选、预览、映射及证据 |
| 文件与导出 | `file_service.py`、`local_metadata_service.py`、`export_service.py`；文件及派生数据清单、受限派生文件查看/下载、本地元数据与索引查看、所有权检查、批量清理预览、下载流；导出不改源文件 |
| 任务 | `job_service.py` 与匹配的 job 服务；持久状态、检查点、暂停/恢复、取消、重试和日志 |
| 订阅与邮件 | `subscription_service.py`、`notification_service.py`；完整初始基线、增量更新、租约/CAS、近期预览、持久发件箱、私密SMTP配置 |
| 认证 | `auth_service.py`；单密码、scrypt、90天 HttpOnly/SameSite 会话、变更撤销其他会话、限流 |

媒体库文件状态API返回归档标题和已保留的ComicInfo/JSON。`GET /api/files/metadata` 与 `metadata/{work|item}/{id}` 展示作品及未关联扫描资料；`metadata/preview-delete`、`metadata/delete` 分别预览并重新校验清理作品资料、扫描索引或失效旧文件关联。源文件和扫描日志不删除，离线/待检查/仍有可用来源拒绝整部清理；复用文件服务的阅读、租约、任务与共享路径保护。`GET /api/files/derived` 分页列出应用数据目录下的封面、缩略图、页面/归档缓存；缓存清理保留作品数据，当前封面与在用文件受保护。旧 `DELETE /api/library/directories/{library_id}/items/{item_id}` 保留兼容，但前端统一进入元数据页处理。

`PATCH /api/settings` 的 `downloads.default_library_id` 只接受已启用且可接收下载的库；目标失效时下载明确失败。`MediaLibraryService._source_lock` 复用为扫描和归档发布的互斥锁，避免扫描抢先建立另一作品。

文件名以 `rg --files apps/api/app/services` 为准；不要另造平行服务或在路由里写业务逻辑。

## 数据边界与兼容

- `works` 为作品身份，`work_files` 指向来源；旧独立导入继续可读。媒体库增加 `media_libraries`、`library_items`、扫描/事件等表，并通过可空 `library_item_id` 关联旧来源。默认下载目标保存为设置；下载只把最终CBZ写入所选可写媒体库，派生数据仍在`/data`。
- 受管源和封面在库内持久保存 `library/...` / `covers/...`；读取时按当前数据根解析。启动转换可识别的旧 `.local-data/...` 与 `/data/...` 绝对路径。外部媒体库的用户目录不随环境静默改写。
- 缺失旧来源不能遮蔽仍有效的已索引来源。只读/离线来源不能被误删或回写；删除必须显示拒绝原因。
- `reader_progress`、`reading_history`、本地/远端 `reading_sessions` 保留独立语义；远端普通阅读不写本地进度。来源版本变化后拒绝过期页、缩略图、会话与进度请求。
- 缓存受配额、空闲期限、保留空间和租约保护；关闭缓存的挂载读取有并发上限。绑定作品在页数一致且远端目录完整时逐页竞速，已展示的远端页面不会被本地就绪覆盖；原逐页字节核验接口保留兼容，不作为画面展示前提。
- 订阅的 `recent_json` 保存最近页的实际作品，升级只重新排队启用订阅，不清空 seen/已读/通知/配置，重复启动不再重排。未知原文标题不合并，不合并不同卷/章节。
- 同一 gallery 的作者/社团更新在全局列表合并，已读操作覆盖其各订阅记录。SMTP 密码只返回是否配置；后台异常日志不泄露密码。
- 清理源文件与治理回写均走已有预览和权限流程。旧 `#export`、`#discover?view=updates`、来源筛选API保留兼容；退役的是展示原型和未引用场景。

## 前端所有者

- `governance/DictionaryFieldInput.tsx` 与 `GovernanceEditor.css`：整理/上传共用的词典多值输入，textarea可纵向滚动，候选列表按上下键在内部跟随并避开保存栏和弹窗边界；普通 `AutoGrowTextarea` 仍自动增高，不能共用隐藏溢出的行为。
- `App.tsx`：认证后的hash路由、懒加载、详情数据准备与阅读器隔离。
- `components/layout/ArchiveShell.tsx`：正式 shell；`components/folio/`：8项导航、原标志、控件和共用CSS。额外顶部更新入口和边角装饰已退役。
- 正式 feature、数据 hooks 与CSS精确定位见 AGENT_MAP 表；`lib/api.ts`统一DTO与缓存失效，`lib/navigation.ts`统一链接。
- 文件页五个子页为媒体库、文件、元数据、派生文件、迁移。媒体库缺失及保留资料计数直接进入 `#files?view=metadata&library_id=…&status=…`；扫描历史与文件异常仍在媒体库状态列表。元数据详情提供保存字段/标签/ComicInfo/归档JSON/页面目录/阅读状态与派生路径、JSON导出、编辑/恢复入口和清理预览；不是日志删除。`#files?view=derived&work_id=…` 展示该作品的实际派生文件；来源只读、离线和在用限制不绕过。`useFilesState.ts` 继续接受 `#files?view=files&status=…`。存储摘要统一数值字号与Folio链接样式。
- 首页最多6部真实本地作品4秒轮播，后台/离屏/焦点/减少动态效果暂停；右下方显示4部最新远端作品，桌面一屏展示。阅读保存后刷新数据并保持当前作品ID。
- 发现常驻作品、更新、订阅三个选项卡，更新项显示真实未读数；作品区域全宽，筛选不能覆盖其他视图的链接。订阅行附实际近期作品。
- 本地原生详情弹窗保留自然比例封面。打开远端详情时先准备数据，再先出后入交接，避免两套标题重叠；只有目标页挂载。
- 整页加载占位与2px详情等待条使用独立类名。详情只捕获整幅画面；页面截图过渡时跳过组件入场，防止重影、空白和几何缩放。
- 连续阅读由 `reader/WebtoonView.tsx` 在布局阶段恢复页码；原图未加载时预留已知页面尺寸，解码后恢复自然大小；恢复期间不接受占位几何回写，目标解码后校正列表底部受限的定位；用户开始滚动或键盘操作后正常保存进度。远端页面尺寸由 `useReaderData.ts` 保留，不能在DTO转换时丢弃。实际进度恢复回归见 `reader-scroll.spec.ts`。

## 验证

后端：`PYTHONPATH=apps/api .venv/bin/pytest apps/api/tests -q`。`tests/conftest.py` 在加载应用前分配临时数据根，禁止用正式数据跑测试。
前端：`npm --prefix apps/web run build`、`git diff --check`，以及隔离真实副本的 Playwright；真实写入/迁移/SMTP检查必须满足各用例的 `/tmp` 目录约束。

## 上传、整理与阅读反馈（2026-10-27）

- 上传进度位于 `UploadDialog` / `api.uploadArchive`，区分传输和校验导入；上传后封面和手动字段复用正式整理卡片，不再维护简化字段列表。
- 原作 `parody` 与角色 `character` 贯通整理、上传、词典建议、远端字段比较与人工保护、扫描和 ComicInfo `Series` / `Characters` 导出回写；多值输入末尾分隔符在服务端归一化，保留词条内部斜线。
- `MetadataRefreshService.preview` 通过抽样回调返回本次已压缩搜索图片，前端显示封面或具体页码，无候选或上游拒绝仍可核对来源；历史审批用 `GET /api/works/{id}/image-search-source` 按来源版本读取原抽样页，批处理不存储图片数据。
- `ReaderImage` 独立维护逐页等待、慢加载、失败、重试和双来源竞速；`ReaderViewport` 不再用全局重试计数。保留连续阅读的原始页图与尺寸锚定，工具集中于底部；远端可读页面不等待本地版本探测，读取请求有超时退出。
