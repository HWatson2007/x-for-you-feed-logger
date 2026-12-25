# X Home Post Logger 0.10.4

0.10.4 改了 Screenshot 生成的图片：去掉外面那圈灰边（图片现在就是帖子卡片本身，四角也从圆角改成直角）；手机上的图片按电脑端的栏宽排版，长帖不再又细又长。

- 圆角一起去掉的原因：外面没有底色后，圆角处只能是透明像素，放到别的背景上看起来仍像有一圈边。
- 附件高度带小数时，卡片高度向上补齐到整像素，底边不会留下半透明的一行。
- 加宽：窄屏上读取样式前，先把页面上这条帖子临时撑到电脑端的宽度（时间线 598 像素，单帖页主帖 566 像素），读完立刻还原。撑开和还原之间没有异步操作，页面不会把中间状态画出来。短帖在手机上也同样加宽，电脑端的图不受影响。
- 验证：在 headless Chrome 里用模拟页面生成过图，四条边的像素都是不透明的背景色；手机宽度下撑开再还原后，帖子样式和滚动位置不变，电脑宽度下正文部分与改动前逐像素一致。在真实的新版 X 页面（未登录，手机视口）上只确认过撑开后正文和附件跟着变宽、还原后恢复原宽度，没有在那里生成整张图，也没有在 Quetta 上试过。

# 0.10.3

0.10.3 换了旧版页面上识别 “Discover more” 的方式：不再从帖子往上找标题，改为读 X 自己给每条内容的编号。推荐帖的编号以 `tweetdetailrelatedtweets-` 开头（新版页面把它写在 `li` 的 `data-key` 上，旧版只在 React 的数据里），回复的编号以 `conversationthread-` 开头。

- 判断结果不再取决于标题有没有渲染出来，也不取决于单元格的排列顺序。0.10.2 的向上查找和 0.5 秒重扫都删掉了。
- 实现：内容脚本读不到页面的 React 数据，所以新增的 `discover-mark.js` 声明为 `"world": "MAIN"`，在页面自己的脚本环境里运行。`content.js` 对单元格发一个事件，`discover-mark.js` 读单元格上的 `__reactFiber$…`，用 `data-post-logger-related` 属性作答。它只读这一项，不发请求，不改 X 的函数。
- 风险：依赖 React 的内部字段名和 X 的编号格式。失效时推荐帖不会被记录；标题在页面上时仍会提示 `Post Logger couldn't read the Discover more section.`，这时先检查 `discover-mark.js`。
- 验证：注入已登录的旧版页面。直接按 End 跳到底部时推荐帖认得出，往回逐步滚动经过的 10 条回复都没有误判。和 0.10.2 的方式并排跑了一次，两边记到的推荐帖相同，也就是说 0.10.2 所写的“跳过标题会漏记”没有在实际运行中复现出来。
- 实测（重新加载后的扩展，旧版页面）：直接打开的详情页和从推荐点进的下一个详情页各记到 4 条推荐，回复（9 条和 6 条）没有一条被标记，上一页的帖子没有重复记；返回 Home 后照常记录，控制台没有写入失败。这次会话的 JSON 导出共 12 条，也核对过：两个详情页各 4 条 `discover`，`sourcePostId` 是各自页面的帖子（第二页的来源正是第一页推荐里的一条）；Home 4 条，`tab` 为 `For you`；会话内“`postId` + 来源”没有重复。
- 没有验证：Quetta。

# X Home Post Logger 0.10.2

0.10.2 让帖子详情页底部的 “Discover more” 推荐在旧版 X Web 上也能记录（美国区等地区仍在用旧版）。此前这一步只认新版的列表结构，旧版上 `origin` 为 `discover` 的记录和 `sourcePostId` 都不会产生。Home 时间线的记录（`isAd`、`tab`、`origin: home`）本来就兼容旧版，没有改动。

- 旧版的结构：详情页是一个虚拟列表，`[aria-label="Timeline: Conversation"]` 下每条内容一个 `[data-testid="cellInnerDiv"]`，没有 `<li>`，也没有 `data-key`。“Discover more” 标题（`h2`）单独占一个单元格，推荐帖是它后面连续的几个单元格，最后是一个 “Show probable spam” 单元格。
- 识别方式（`followsLegacyDiscoverHeading`）：从帖子所在的单元格往上数，跳过连续的帖子单元格，遇到的第一个不含帖子的单元格如果带 “Discover more” 标题，这条就是推荐。回复列表会在 “Show replies” 或分隔单元格处断开，到不了标题，所以回复不会被记成推荐。新版的两种形态不变。
- 虚拟列表只保留视口附近的单元格，推荐帖可能比上面的标题先渲染出来。所以详情页上一有页面变动，就在 0.5 秒后把还没入选的帖子再扫一遍（`scheduleDetailRescan`），标题晚到也能补上。
- 限制：用 End 键或拖滚动条一下子跳过标题、标题从没渲染出来时，下面的推荐帖认不出来，也不会弹提示（提示只在标题已经在页面上、却一条都没读到时才出现）。按滚轮逐步滚动不会遇到。
- 验证：在已登录的旧版页面上，把 `content.js` 的逻辑连同一个假的 `chrome.runtime` 注入页面（通知弹窗换成了简化版），逐步滚动后检查写入的记录。覆盖了：直接打开的详情页、从 Home 点进去的详情页（Home 的帖子留在 DOM 里，没有被记成推荐）、从推荐点进下一个详情页（来源是新页面的帖子，没有重复记上一页）、从详情页回到 Home 后切换 For you / Following / Tech（`tab` 正确）。另外只用识别函数在一个有 41 条帖子的长页面上跑过，回复没有混进推荐。没有在真正加载的扩展里跑过，也没有试过 Chrome 之外的浏览器。
- 没有验证：旧版上的广告帖（测试时没遇到，识别沿用 0.5.0 的做法）；旧版的 Share 菜单和右侧栏（这两项仍只按新版写）。

# 0.10.1

0.10.1 给扩展加了图标，没有功能改动。图标在 `icons/`：深色圆角方块，中间是带圆点的时间线（被记录的帖子），四角是取景框（Screenshot）。图标用在工具栏按钮（16、32 像素）、扩展管理页（48 像素）和安装对话框（128 像素）。

- 16 和 32 像素用单独的简化版：去掉取景框和连线，图形边缘对齐像素格，小尺寸下才不会发糊。16 像素用圆角方块代替圆点和圆头，因为 2 像素的圆会被抗锯齿成灰色。
- 源文件是 SVG：`icon.svg`（48、128）、`icon-small.svg`（32）、`icon-tiny.svg`（16）。PNG 是从它们渲染出来的，改图标后要按对应尺寸重新导出。

# 0.10.0

0.10.0 并入了原来的 x-post-to-image 扩展：X 的手机 app 在 Share 里有 Screenshot，网页端没有，这里把它补到 x.com 上。弹窗里 “Hide right sidebar” 下面多了一个 “Screenshot in Share menu” 开关，默认开启，两个开关在同一个设置卡片里。

使用：帖子的分享按钮 → **Screenshot** → `Save image` 或 `Copy to clipboard`。时间线和单帖页都可以用。单帖页的图会带浏览量（时间线的页面里没有这个数字）。

- 开：Share 菜单里多一项 Screenshot，点开后显示预览对话框。
- 关：不往 Share 菜单里加东西，不监视页面变化，不弹对话框。页面的 DOM 和变动记录与没装扩展时完全一致，样式表数量也一样（已用对照页面逐字节比较过）。脚本本身仍会加载，但只是在隔离环境里等开关变化，页面看不到它。`post-image.css` 里只有 `.xpti-*` 选择器，没有对应元素时不匹配任何东西。
- 实时生效：在已经打开的 X 页面里打开或关闭开关，菜单项和对话框会立刻加上或撤掉，不用刷新。关闭时正在显示的对话框也会一起关掉。
- 开关存在 `chrome.storage.local` 的 `postToImage`，所有 X 标签页共用。
- 实现：`post-image.js`（原 x-post-to-image 的 `content.js`）往 Share 菜单里加一项并显示预览；`post-image-render.js`（原 `render.js`）从页面上取帖子的头像、名字、正文、附件和计数，重排成一张卡片，连同计算后的样式、图片和字体一起塞进 SVG `<foreignObject>`，画到 canvas 导出 PNG（3 倍分辨率）；`post-image.css` 是对话框的样式。没有新增权限；图片在本地生成，只向 X 自己的图片和字体地址取资源。
- 限制：只支持 2026-12 的新版 X Web。图片按页面上当前显示的样子生成：被 “Show more” 折叠的长文不会展开，横向滑动的多图只有露出来的部分，翻译过的帖子截到的是译文。视频只取封面图。
- 失效时怎么查：依赖的页面标记有 `[data-share-menu]`、`[data-engagement-action]`、`[data-post-avatar]`、`[data-slot='embedded-tweet-frame']`、时间线帖子的 `data-href` 和 `id$="-attachments"`。X 改版后先检查这些。
- 两处小改动：对话框改为同步清理（原来依赖异步的 `close` 事件，标签页在后台时会拖到切回前台才移除）；对话框已经被关掉后，迟到的渲染结果不会再往里写。
- 如果还装着独立的 x-post-to-image 扩展，请停用或删除它，否则关了这个开关，Share 菜单里还是会出现它加的 Screenshot（甚至出现两项）。

# 0.9.0

0.9.0 并入了原来的 hide-x-right-sidebar 扩展：弹窗最下面多了一个 “Hide right sidebar” 开关，默认开启。

- 开：隐藏 x.com 的右侧栏（含栏里的搜索框、搜索结果页的筛选器，主栏位置不变），并拦掉只给右栏供数据的 GraphQL 请求，请求不会发出浏览器。
- 关：右栏恢复显示，请求不再被拦。已经打开的 X 页面立刻跟着变，不用刷新；但这些页面里右栏的数据在开着时被拦掉了，要刷新页面才会重新加载内容。
- 开关存在 `chrome.storage.local` 的 `hideRightSidebar`，所有 X 标签页共用。
- 只对新版 web UI 有效（`abs.twimg.com/x-web/`）：隐藏用的选择器 `[data-app-frame] > div > div > aside` 和被拦的查询名都是按 2026-12 的新版写的，旧版页面上不保证有效果。
- 被拦的查询：`newsSidebarQuery`、`exploreSidebarQuery`、`whoToFollowListQuery`、`relevantPeopleSidebar{Users,Author}Query`、`premiumBusinessSectionQuery`、`sportsRailScoresFollowsQuery`、`nflScoresSection{,Poll}Query`，规则在 `sidebar-rules.json`。
- 实现：`hide-sidebar.js` 在 `document_start` 读取开关，在 `<html>` 上加 `data-post-logger-hide-sidebar` 属性，`hide-sidebar.css` 只在有这个属性时隐藏右栏，所以页面不会先显示再隐藏。`background.js` 按开关启停 `sidebar` 规则集；Chrome 在扩展更新后会重置规则集的启停状态，所以 service worker 每次启动也会按开关重新应用一次。
- 新增权限：`declarativeNetRequestWithHostAccess`，以及 `https://x.com/*`、`https://api.x.com/*` 的主机权限（拦截请求用）。
- 失效时怎么查：X 改了查询名后，在 DevTools 的 Network 里过滤 `graphql`，把右栏对应的查询名加进 `sidebar-rules.json`；页面结构变了就改 `hide-sidebar.css` 的选择器。
- 如果还装着独立的 hide-x-right-sidebar 扩展，请停用或删除它。否则即使关了这个开关，右栏还是会被它隐藏。

# 0.8.1

0.8.1 把每条记录的标记拆成三个互相独立的字段，并记录推荐的来源：

| 字段 | 含义 |
|---|---|
| `isAd` | 是不是广告 |
| `tab` | 在 Home 的哪个标签页里出现（`For you`、`Following` 等）。详情页推荐没有标签页，为空 |
| `origin` | 出处：`home`（Home 时间线）或 `discover`（帖子详情页底部的 Discover more） |
| `sourcePostId` | 仅 `discover` 记录有：这条推荐出现在哪个帖子的详情页下面。`home` 记录为空 |

从推荐里点进下一个详情页时，下一页的推荐会以新的详情页帖子为来源，把 `sourcePostId` 连起来就能还原“推荐里点推荐”的路径。0.8.0 中详情页推荐的 `tab` 是 `Discover more`，没有 `origin` 和 `sourcePostId`；0.8.1 起不再这样记。导出的 CSV 增加了 `origin`、`sourcePostId` 两列。

去重：会话内按“`postId` + 来源”去重，也就是同一个帖子在每个出处各记一次：在 Home 时间线里记一次，在每个不同帖子的 Discover more 下面各记一次，这样每一条“在 A 下面被推荐”的关系都会保留。同一个出处里重复出现（比如滚动导致重新渲染，或在 For you 和 Following 里都看到）不会重复记录，`tab` 以第一次为准。这意味着同一个 `postId` 可能有多条记录，统计帖子数量时请按 `postId` 去重。

# 0.8.0

0.8.0 开始记录帖子详情页（`/<用户>/status/<id>`）底部的 “Discover more” 推荐。这些记录的 `tab` 字段为 `Discover more`（0.8.1 起改用 `origin` 字段）。只记推荐帖，不记详情页上的帖子本身和回复。从 Timeline 点进去、点推荐再进下一个详情页，或者直接打开某个详情页，都会记录。

- 识别方式：X 的 “Discover more” 有两种形态：一种是独立的相关帖子容器（一般 4 条）；另一种是挂在最后一条回复下面的单条推荐（作者可能与上面的帖子相同）。插件按“与 Discover more 标题在同一个列表项里、排在标题之后的帖子”识别，同时兼容相关帖子容器。
- 提示：并不是每个详情页都有 Discover more，所以没有这个区域不会提示。只有页面上已经出现 Discover more（标题或相关帖子容器），3 秒后却一条帖子也没读出来时，才会在页面顶部提示 `Post Logger couldn't read the Discover more section.`。如果标题和容器都被改名，插件无法察觉。
- 去重：0.8.0 按 `postId`；0.8.1 起改为按“`postId` + 来源”，见上。
- 原有的 Home 提示不受影响，改为只看 Home 上是否有记录写入。

0.7.1 修复误记录：从别人的主页、帖子详情页等点“返回”回到 Home 时，插件会立刻扫描页面上尚未被替换的上一页内容，把那些帖子当成 Home 的帖子记下来（`tab` 为空或是 `Posts`、`Replies`、`All` 等）。现在只有直接打开 `/home` 时才扫描现有内容，从其他页面回到 Home 后只记录新渲染出来的帖子。已经存进数据库的误记录不会被自动清理，可以按 `tab` 不是 Home 标签页的特征筛掉。

0.7.0 新增记录异常提示：x.com/home 加载完成后 8 秒内如果没有任何帖子被记录，页面顶部会出现一条 X 风格的英文提示（`Post Logger hasn't recorded any posts yet.`），带 Reload 和关闭按钮。一旦有帖子写入、离开 Home 或点击关闭，提示就会消失。页面在后台标签页时会等切到前台再计时。

0.6.0 重新设计了弹窗：界面改为英文，外观参考 X 本身（无边框、圆角、薄毛玻璃），支持深色模式。功能不变。

0.5.0 起广告帖也会记录，并给每条记录加上两个标记：`isAd`（是否广告）和 `tab`（出现时选中的 Home 标签页名称，按页面显示的文字保存）。会话内仍按 `postId` 去重，标记以首次出现时为准。旧记录没有这两个字段。

0.4.1 适配 X 的新版页面（目前仅部分地区可见，帖子节点不再带 `data-testid` 和 `<time>`），同时保留旧版页面支持。

0.4.0 将持久化层从 `chrome.storage.local` 改为 IndexedDB。采集逻辑、会话定义、会话内去重、X 站内路由行为和弹窗按钮保持不变。

## IndexedDB 结构

数据库名称：

```text
x-home-post-logger
```

对象仓库：

- `sessions`：每个会话一条元数据记录；
- `records`：每条帖子一条独立记录；
- `meta`：迁移状态等内部元数据。

### sessions

```javascript
{
  sessionId: "...",
  startedAt: "...",
  lastUpdatedAt: "...",
  recordCount: 123
}
```

### records

```javascript
{
  id: 1,
  sessionId: "...",
  sequence: 0,
  postId: "...",
  username: "...",
  url: "...",
  isAd: false,
  origin: "home",
  tab: "For you",
  sourcePostId: "",
  appearedAt: "..."
}
```

新增帖子时只插入一条 `records` 记录，并在同一事务中更新所属会话的 `recordCount` 和 `lastUpdatedAt`，不再重写整个帖子数组。

## 旧数据迁移

首次运行 0.4.0 时，后台会检查 0.2.0/0.3.0 保存在 `chrome.storage.local` 中的：

- `sessionIndex`
- `session:<sessionId>`

如果发现旧数据，会自动迁移到 IndexedDB，然后移除旧的会话 key。迁移只执行一次。

## 安装或升级

1. 解压 ZIP。
2. 打开 `chrome://extensions/`。
3. 开启“开发者模式”。
4. 删除或停用旧版本。
5. 点击“加载已解压的扩展程序”。
6. 选择 `x-home-post-logger-0.10.3` 文件夹。
7. 打开或刷新 `https://x.com/home`。
8. 确认扩展页显示版本 `0.10.3`。

## GUI

点击工具栏扩展图标，仍可：

- 查看会话数；
- 查看总记录数；
- 查看最新会话；
- 导出全部 JSON；
- 导出最新会话 JSON；
- 导出最新会话 CSV；
- 刷新统计；
- 清空全部数据；
- 打开或关闭 “Hide right sidebar” 开关；
- 打开或关闭 “Screenshot in Share menu” 开关。

## 会话定义

以下操作仍属于同一会话：

- 上下滚动；
- 点击顶部加载新帖子；
- 进入帖子详情；
- 查看回复；
- 返回 Home；
- 在同一标签页访问其他 X 页面后返回 Home。

完整刷新、关闭后重新打开或扩展重载后刷新，会创建新会话。
