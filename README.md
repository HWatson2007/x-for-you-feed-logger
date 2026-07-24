# X Home Post Logger

一个最小可测试的 Chrome Manifest V3 扩展。

## 功能

当扩展在 `https://x.com/home` 页面运行时：

- 观察动态插入的帖子 DOM；
- 提取帖子 ID、用户名和永久链接；
- 记录插件检测到该帖子元素的时间；
- 保存到 `chrome.storage.local`；
- 不按帖子 ID 去重。

代码只使用 `WeakSet` 防止同一个 DOM 元素因为内部子节点变化而被重复处理。
如果 X 删除并重新创建同一帖子的 DOM 元素，它仍会再次记录。

## 载入 Chrome

1. 解压 ZIP。
2. 打开 `chrome://extensions/`。
3. 打开右上角“开发者模式”。
4. 点击“加载已解压的扩展程序”。
5. 选择解压后的 `x-home-post-logger` 文件夹。
6. 直接打开 `https://x.com/home`。
7. 刷新一次页面，然后向下滚动。

## 查看实时记录

在 X 首页按 `F12`，打开 Console。

应看到类似：

```text
[X Post Logger] {
  postId: "...",
  username: "...",
  url: "https://x.com/.../status/...",
  appearedAt: "..."
}
```

## 查看所有已保存数据

在 X 首页的 Console 中运行：

```javascript
chrome.storage.local.get("records").then(console.log);
```

## 清空数据

```javascript
chrome.storage.local.remove("records");
```

## 当前限制

- 必须直接打开或刷新 `https://x.com/home`。
- 从 X 的其他页面通过站内导航进入 Home 时，脚本暂时不会自动启动。
- X 改变 DOM 结构后，选择器可能需要更新。
- `chrome.storage.local` 的数组写法只适合小规模测试。
