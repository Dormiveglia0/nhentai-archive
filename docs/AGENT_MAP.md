# NH Archive Agent Map

## v0.5.0 多数据源

发现与连接页通过 `useDiscoverState.ts`、`ConnectionSection.tsx` 和 `useSettingsState.ts` 管理数据源。E-Hentai / ExHentai 接口在 `api/discover.py` 与 `api/settings.py`，后端见 `services/ehentai_client.py`、`ehentai_discover_service.py` 和 `ehentai_import_service.py`。手动刮削复用 `MetadataScrapePanel.tsx`。

库页与发现页共用 `apps/web/src/components/folio/ui/SearchComposer.tsx` 与同名 CSS。检索栏、标签条与条件入口在这里维护，候选数据和查询规则由各自的工具栏与标签选择器处理。

当前源码与自动发布以 `main` 为准，开发目录 `nhentai-dev`，正式 Compose 在 `/opt/nhentai` 使用发布镜像和独立数据卷。正式发布与当前验收以 [PROJECT_STATUS.md](PROJECT_STATUS.md) 为准；[SITE_LAYOUT_REFINEMENT.md](SITE_LAYOUT_REFINEMENT.md) 保留历史发布记录，其侧栏、顶部更新入口与视觉结论已撤回。上一版阅读与媒体库更新见 [READER_MEDIA_EXPERIENCE_UPDATE.md](READER_MEDIA_EXPERIENCE_UPDATE.md)。

前端修改先读本文件，再读对应组件；不要把历史原型当成当前设计。

## 当前约定

- 管理界面用 `folio/useCompactWorkspace.ts` 判断单栏模式，整理与词典直接进入首条编辑。操作确认使用 `folio/ui/confirmAction.ts`，共用提示和禁用态见 `folio/styles/feedback-motion.css`。

- 正式应用是 React + FastAPI + SQLite，先经 `auth/AuthGate.tsx` 再挂载路由。真实 API 统一在 `src/lib/api.ts`。
- 视觉基线为 `components/folio/` 与正式组件；`/demo` 只演示控件和排版。依赖方向为 `demo -> folio`、`formal -> folio`，正式应用不得导入 demo。
- 保留 NH 原标志、独立黑红 favicon、暖灰纸色与朱红强调色，统一 IconPager 数字字体。封面与列表不套外框，控件和弹窗分别使用 8px 与 12px 圆角变量。语言标签省略显示，完整内容放在 title。
- 页头显示当前页面与全局操作。搜索、操作、紧凑摘要与工作区组成首屏；不要删除页头后机械上移旧内容。额外的边角 SVG 已删除，保留原标志和控件线稿。
- 跨项跳转只移动指示条并挂载目标页，不能加载途经页面。减少动态效果立即提交；后台、离屏、阅读器打开时暂停轮播和无用轮询。
- 有悬停或选中背景的内容行须自带左右内边距；常规列表与开关行至少12px，手机端不能清零，也不要通过改变内边距推动内容。
- 不添加假作品、任务、统计、标签候选或成人示例素材。页面文字只解释用户需要的动作和结果。

## 页面定位

以下路径相对 `apps/web/src/components/`。

| 页面 | 正式组件与状态 | 样式与实际数据 |
| --- | --- | --- |
| 首页 `#workbench` | `workbench/WorkbenchPage.tsx`、`HomeActivity.tsx`、`folio/ui/HomeHero.tsx` | 对应 CSS；最多6部真实本地作品，4秒单步轮播；下方4部实际最新作品，远端失败可回退到最近收录。登录与空书架共用 `folio/ui/BookCat.tsx`。有作品时用两侧封面、方向键或滑动选书。封面直接阅读，返回刷新进度并保持作品ID |
| 我的库 | `library/LibraryPage.tsx`、`useLibraryState.ts`、`libraryLocation.ts`、`WorkGroupCard.tsx`、`WorkGroupDialog.tsx` | `LibraryPage.css`、`WorkGroupDialog.css`；分页历史、阅读状态与收藏由 `LibrarySummaryStrip` 筛选，快捷书架支持收起和切换、手动分组与作者合并；首次随机选择固定封面，不轮播或预载；共享普通卡片按钮和单行标签，显示作品总数及清晰的标签数量 |
| 本地详情 | `library/WorkInspector.tsx` | `folio/ui/WorkDetail.css`；原生悬浮弹窗、自然封面、阅读/编辑/导出/删除；标识使用本地作品/远端绑定 |
| 刮削审批 `#governance?view=scrape` | `governance/ScrapeReviewQueue.tsx`、`governance/MetadataEditor.tsx`、`library/MetadataScrapePanel.tsx` | `ScrapeReviewQueue.css`、`GovernanceEditor.css`；整理页子视图，桌面页面高度随右侧详情展开，左侧清单等高、超出部分独立滚动，分页吸附在底部，手机在清单与详情之间切换。底部分页与作品整理共用 `folio-governance-pager`。封面、已绑定的缓存远端信息、保存候选、筛选及来源版本校验；手动编辑复用整理字段卡片，保存保留当前作品；旧 `#scrape` 链接兼容 |
| 发现 | `discover/DiscoverPage.tsx`、`useDiscoverState.ts`、`discoverState.ts`、`DiscoverToolbar.tsx`、`DiscoverFeed.tsx`、`PopularFan.tsx` | `DiscoverPage.css` 与共享发现规则；作品/更新/订阅三项常驻；作品全宽展示，无更新侧栏。筛选保存不能覆盖更新或订阅链接 |
| 远端详情 `#gallery/{id}` | `discover/GalleryDetailPage.tsx`、`gallery/useGalleryDetail.ts`、`gallery/*` | `gallery/*.css`；作品信息、标签、预览和相关推荐；保留独立详情构图 |
| 订阅与更新 | `subscriptions/CreatorSubscribeButton.tsx`、`SubscriptionsPanel.tsx`、`SubscriptionUpdates.tsx`、`useSubscriptionUpdates.ts` | `settings/NotificationSection.css`；作者/社团订阅、4部近期作品、未读、已读；发现页更新标签附未读数量，顶部无额外入口。保留原始日文标题精确匹配的语言预览折叠 |
| 整理 | `governance/GovernancePage.tsx`、`MetadataEditor.tsx`、`useGovernanceState.ts`、`DictionaryFieldInput.tsx`、`SourceRenameControl.tsx` | `GovernancePage.css`、`GovernanceEditor.css`；作品整理与刮削审批共用 `ReviewWorkspace.css` 的搜索栏、分类统计、等高双栏与清单，保存栏吸附在右栏底部；服务端搜索、分类与每页30部，查询和页码保存在链接中；统一重命名入口、多源选择与固定扩展名；字段/远端刮削、作者/社团/原作/角色/内容标签词典补全、多语言、核对及回写 |
| 词典 | `dictionary/DictionaryPage.tsx`、`useDictionaryState.ts`、其子组件 | `DictionaryPage.css`、`DictionaryEditor.css` 与共享规则；搜索、候选、影响预览、应用、批量处理 |
| 队列 | `tasks/TasksPage.tsx`、`useTasksState.ts`、其子组件 | `TasksPage.css`、共享任务规则；状态筛选、日志、暂停/恢复/取消/重试/删除 |
| 文件 | `files/FilesPage.tsx`、`useFilesState.ts`、`FileList.tsx`、`FileDetailPanel.tsx`、`FileDeleteDialog.tsx`、`MetadataPanel.tsx`、`DerivedFilesPanel.tsx`、`MigrationPanel.tsx` | `FilesPage.css`、`MetadataPanel.css`；媒体库/文件/元数据/派生文件/迁移五个视图；本地资料查看与导出、恢复/清理预览、实际派生文件查看/下载、本页全选与批量清理，以及复制/移动迁移 |
| 设置 | `settings/SettingsPage.tsx`、`useSettingsState.ts`、对应 `*Section.tsx`、`ReadingStatisticsReport.tsx` | `SettingsPage.css`、`Statistics.css`、`folio/styles/settings.css`；连接、翻译、访问/阅读、导出默认、统计、存储、邮件 |
| 目录与缓存 | `settings/MediaLibrariesSection.tsx`、`MediaLibraryActivity.tsx`、`MediaLibraryEditor.tsx`、`ReadingCacheSection.tsx` | `StorageSection.css`；目录选择、扫描阶段/当前文件/计数、暂停继续取消、操作记录与刮削队列；目录配置在文件页 |
| 阅读器 | `reader/ReaderPage.tsx`、`ReaderViewport.tsx`、`WebtoonView.tsx`、`ReaderToolbar.tsx`、`ReaderScrubber.tsx`、`ReaderPopup.tsx`、`ReaderInfoPanel.tsx`、`ReaderSettingsPanel.tsx`、其状态 hooks | `ReaderPage.css`、`ReaderToolbar.css`、`ReaderPanels.css`；本地/远端阅读、进度与会话、同页数双来源竞速；向下阅读立即隐藏底部控件；信息/设置共用居中互斥面板，支持宽度、间距、单页与连续缩放、桌面双页 |
| 阅读历史 | `history/HistoryPage.tsx`、`useHistoryState.ts`、`historyHelpers.ts` | `HistoryPage.css`；按日期合并本地和远端会话，按 reader_kind 分流续读 |
| 导出 | `export/ExportAction.tsx`、`ExportDialog.tsx`、`useExportState.ts`、`LegacyExportEntry.tsx` | `ExportDialog.css`；预览后下载，保留旧 `#export` 链接兼容 |

## 共用实现

- `SourceRenameService`：原子无覆盖重命名优先；挂载不支持时独占创建目标、核验内容并记录恢复状态，再移除源路径和更新同一索引身份。未核验中断保留文件、阻止扫描，不得直接降级为可能覆盖目标的rename。
- `library_index_service.LibraryIndexService.changes` / `library_monitor_service`：自动检查先比较文件清单、大小、mtime/ctime和身份；本地缓存未变目录的条目，挂载目录仍通过限时子进程列举元信息，避免远端目录时间不可靠导致漏检。无变化跳过索引扫描；现有文件修改增量处理，新增/删除完整核对；访问时间不触发扫描。
- `apps/api/app/services/work_tag_display.py`：作品标签按作品、类别和归一后的显示名去重，优先保留远端链接及需处理的词典状态。作品列表/详情/阅读、整理字段与分组共享；词典审批按独立词条计数，来源记录和核对指纹保留完整数据。
- `folio/config.ts`：8个主导航、设置章节与图标。
- `folio/shell/FolioChrome.tsx`：桌面分组侧栏、手机菜单与底部导航、主题、快捷指令、滚动恢复、进度；`ArchiveShell.tsx` 接入正式页面，阅读器绕过 chrome。
- `layout/TaskDock.tsx`：任务浮窗按任务身份和失败版本记住关闭状态，localStorage持久化、内存回退；路由重挂载及进度变化不重新提示，任务中心仍显示完整记录。
- `folio/shell/PageNavigation.tsx`：导航分组与线稿图标，NH 字标由 FolioChrome 和登录页共用 archive-signature 样式。`public/icon.svg` 只负责网页 favicon。
- `lib/motion/SlidingIndicator.tsx`：实际容器坐标内380ms连续移动，支持滚动、打断与减少动态效果；文字样式不能匹配指示条。
- `lib/motion/pageTransition.ts`：只提交目标页。普通内容220ms轻淡入及12px位移，详情整幅画面先淡出80ms再淡入160ms；禁止分开捕获旧弹窗或让浏览器缩放页面截图。快速导航取消过期回调。
- `App.tsx`：详情入口先准备真实数据与懒加载模块，再在过渡截图后卸载旧弹窗；阅读器同步提交，保留前一页面和焦点。
- `layout/RouteFallback.*`：整页占位只用 `folio-route-loading`；详情等待条只用 `folio-detail-pending`，两者不能共用样式类。组件入场与数字动画在页面过渡截图时直接显示目标状态。
- `lib/useNativeDialog.ts`：原生 dialog 焦点、Escape/背景关闭与短时进出动画。`WorkInspector` 仅在进入阅读器时即时关闭，普通详情跳转等待页面卸载。
- `folio/ui/`：空库引导 StartCollection、筛选折叠 FilterDisclosure、控件、度量卡、封面、分页、标签滚动、继续阅读行与删除动作；优先复用。
- `governance/DictionaryFieldInput.tsx`：多值输入和候选分别滚动；上下键只改变候选列表的scrollTop，保持表单位置。提示按实际可用区域定高并在必要时向上展开，鼠标移动选择不能覆盖键盘滚动后的选中项。输入框滚动样式只限定 `.folio-governance-suggest`，不影响普通自动增高字段。
- `lib/navigation.ts`：原生 href 与 tag/本地标签范围；保留键盘、修饰键和新窗口行为。
- `lib/format.ts` / `lib/jobs.ts`：格式化与任务规则，不把通用函数放到 feature 文件夹。`api.updateReaderState` 保存成功发出 `nh-reader-state-changed`，首页可见时更新真实进度。
- `reader/WebtoonView.tsx`：连续模式在布局阶段围绕视口中心缩放图片，保持页间距和阅读位置，缩放不写入阅读进度。连续阅读在布局阶段恢复保存页，原图的未加载/等待/失败页预留尺寸，避免页面高度为零导致全书请求及错误进度。优先用每页真实尺寸，缺失时暂用首个已知尺寸；解码后仍使用自然大小；恢复/跳页期间占位几何不回写进度，目标解码后再次校准位置以应对列表底部滚动限制；用户滚动、触摸、滚动条或键盘操作后解除固定，正常回写。`useReaderData.ts` 必须保留远端返回的页面尺寸。
- `reader/ReaderPopup.tsx`：信息和设置共用非模态中央面板及先出后入动画，统一由 `ReaderPage.activePanel` 控制；不恢复独立popover。桌面信息为封面/标题进度/标签三列，封面使用自然比例图片，无氛围背景。设置在 `readerHelpers` / `useReaderPrefs` 校验和保存在当前浏览器；原图保留实际尺寸，双页仅桌面单页模式生效。`ReaderViewport` 对下滚意图立即隐藏控件，弹窗滚动和程序恢复位置不触发隐藏，退场焦点恢复不得重新唤出已隐藏控件。

- 库/发现卡片名称：`library/WorkCard.tsx`、`WorkGroupCard.tsx`、`discover/DiscoverCard.tsx` 对截断标题设置原生 `title`；`ContinueReadingRow` 已有完整名称提示。
- 库随机排序：`sort=random` 与32位 `random_seed` 沿用库URL、API和分组查询；按种子与作品/组身份排序后分页，不能对每页单独调用随机排序。再次选择“随机排序”生成新种子并回到第一页；翻页、历史、详情和刷新保留本轮顺序，重置或其他排序清除种子。
- 动作字号：`base.css` 的输入/按钮 `font: inherit` 使用低权重 `:where`，避免覆盖功能控件的字号；普通/紧凑动作统一13px，审批和目录操作按组等宽。按钮可见文案保持简短，必要的完整动作名使用 `aria-label`。
- 邮件：`apps/api/app/services/notification_service.py` 统一主/副标题、词典标签和纯文本/HTML，手机封面与正文上下排列；保持HTML转义与无脚本预览沙箱。
- 删除与派生文件：`FileMaintenanceService._remove_work_records` 清除作品对应的扫描索引与变更记录；`archive_service.clear_unused_covers` 复用于导入/扫描/远端替代，必须保留仍有引用的封面。缩略图发布与删除共用锁并重查作品存在；不能因后台解码完成重新产生已删作品缓存。

## CSS 顺序

`Folio.css` 按顺序加载 `base`、`chrome`、`workbench`、`library-discover`、`governance-dictionary`、`tasks-export-files`、`settings`、`feedback-motion`、`responsive`。功能页局部 CSS 按所属组件加载。改一个模块时不要叠加跨页覆盖规则。旧 PageHeading、scenes 目录和首页原型已退役。

## 验证

```bash
npm --prefix apps/web run build
git diff --check
PYTHONPATH=apps/api .venv/bin/pytest apps/api/tests -q
```

前端使用隔离真实副本与 `E2E_BASE_URL` / `E2E_STORAGE_STATE`。1440×1000、1365×768、390×844 必验，320及横屏针对布局边界复验。核心用 `site-layout-refinement.spec.ts`、`home-gallery.spec.ts`；全站滑动用 `site-audit.spec.ts`；冷加载与快速打断用 `scene-motion.spec.ts`。截图必须等待真实图片解码，并检查动画中间帧、焦点、滚动、控制台与性能。

连续阅读的已保存进度另用 `reader-scroll.spec.ts`：实际长作品从第40页进入，桌面/手机及原图/适宽/适高，延迟前一页图片响应；另用 `E2E_LANDSCAPE_WORK_ID` 检查实际26页横向封面作品第20页和末页的原图恢复，以及图片加载中主动滚动；全过程不得改写为其他页或请求全书。与 `reader.spec.ts`、`reader-bridge.spec.ts` 分组复验。

- 网页上传：`library/UploadDialog.tsx` / `UploadDialog.css`，XHR 报告实际字节进度，完成后展示封面；手动元数据复用整理页 `MetadataCard` 的全部12项字段，刮削复用 `MetadataScrapePanel` 嵌入模式并显示本次实际搜索图片（无匹配或上游失败仍保留）；服务入口 `POST /api/library/upload` → `services/upload_service.py`。

- 远端替代：`library/RemoteReplaceAction.tsx` → `POST /api/works/{id}/replace-remote` → `ImportService` / `RemoteReplaceService`；下载校验后替换单一本地来源，备份原CBZ保留24小时并重置进度，独立到期记录后台清理，任务详情显示备份路径及到期状态。
