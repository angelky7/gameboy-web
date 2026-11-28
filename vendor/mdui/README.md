# vendor/mdui

Local copies of the third-party UI runtime. Nothing here is loaded from a CDN,
so the emulator keeps working offline.

| 文件 | 来源 | 许可证 |
| --- | --- | --- |
| `mdui.global.js` | [mdui](https://www.mdui.org/) 2.1.5（npm `mdui@2.1.5`） | MIT，见 `LICENSE` |
| `mdui.css` | 同上 | MIT，见 `LICENSE` |
| `fonts/MaterialIcons-Regular.woff2` | [Google Material Icons](https://fonts.google.com/icons) | Apache 2.0，见 `fonts/LICENSE-Apache-2.0.txt` |
| `icons.css` | 本项目 | MIT（同仓库） |

## 更新方式

```bash
npm pack mdui@2.1.5
tar -xzf mdui-2.1.5.tgz
cp package/mdui.global.js package/mdui.css package/LICENSE vendor/mdui/
```

图标字体说明：`<mdui-icon name="search">` 渲染的是 “Material Icons” 字体的文字字形，
MDUI 本身不附带该字体，所以这里额外 vendored 了一份 woff2，并在 `icons.css` 里用
`@font-face` 声明。

`mdui.global.js` 是 UMD 构建：用普通 `<script>` 引入后会在 `window.mdui` 上暴露
`snackbar` / `dialog` / `confirm` / `setTheme` / `setColorScheme` 等函数，并注册全部
自定义元素。