# X Home Post Logger 0.2.0

一个用于测试 X.com 首页推荐流记录机制的 Chrome Manifest V3 扩展。

## 0.2.0 新增内容

- 每次完整页面加载创建一个独立会话。
- 每个会话单独存入 `chrome.storage.local`。
- 同一会话内按 `postId` 去重。
- 上下滚动导致 DOM 重建时，不重复记录相同帖子。
- 点击帖子详情、查看回复并返回 Home 时，会话保持不变。
- 点击顶部“加载新帖子”时，会话保持不变。
- 支持从 X 的其他页面通过站内导航进入 Home。
- 使用串行写入队列，避免多条帖子同时写入造成数据覆盖。

## 会话定义

当前版本中，一次会话对应一次 content script 生命周期。

以下操作不会创建新会话：

- 上下滚动；
- 点击顶部“加载新帖子”；
- 点击帖子进入详情；
- 查看回复；
- 返回 Home；
- 在同一标签页内访问其他 X 页面再返回 Home。

以下操作会创建新会话：

- 刷新页面；
- 关闭标签页后重新打开；
- Chrome 重新加载该页面；
- 重新加载扩展后再刷新 X 页面。

## 存储结构

```javascript
{
  sessionIndex: [
    "会话 UUID"
  ],

  "session:会话 UUID": {
    sessionId: "会话 UUID",
    startedAt: "ISO 时间",
    lastUpdatedAt: "ISO 时间",
    recordCount: 2,
    records: [
      {
        sequence: 0,
        postId: "帖子 ID",
        username: "用户名",
        url: "帖子永久链接",
        appearedAt: "插件检测时间"
      }
    ]
  }
}
```

每发现一条当前会话中未记录的帖子，就会立即排队写入本地。

## 安装

1. 解压 ZIP。
2. 打开 `chrome://extensions/`。
3. 开启右上角“开发者模式”。
4. 点击“加载已解压的扩展程序”。
5. 选择解压后的 `x-home-post-logger-0.2.0` 文件夹。
6. 打开或刷新 `https://x.com/home`。

如果已经加载过 0.1.0，请先删除旧扩展，或者选择新文件夹重新加载。

## 查看日志

在 X 页面按 `F12` 打开 Console。

你会看到：

```text
[X Post Logger] Session created: ...
[X Post Logger] Entered Home.
[X Post Logger] Saved: ...
[X Post Logger] Duplicate skipped: ...
```

## 查看全部存储

在 X 页面的 Console 中运行：

```javascript
chrome.storage.local.get(null).then(console.log);
```

## 查看会话列表

```javascript
chrome.storage.local.get("sessionIndex").then(console.log);
```

## 查看指定会话

先从 `sessionIndex` 找到会话 ID，然后运行：

```javascript
chrome.storage.local
  .get("session:这里替换成会话ID")
  .then(console.log);
```

## 清空所有插件数据

```javascript
chrome.storage.local.clear();
```

## 当前限制

- X 的 DOM 是内部实现，未来改版后选择器可能需要修改。
- 当前版本每新增一条记录都会重写当前会话的 `records` 数组，适合测试，不适合超大规模长期采集。
- 当前会话依据完整页面生命周期划分，不会跨刷新延续。
