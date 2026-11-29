# Game Boy 网页模拟器（零 ROM）

纯前端运行的 Game Boy / Game Boy Color 模拟器。**仓库里不包含任何一个游戏 ROM 或任天堂引导 ROM 的字节**——玩家必须自己拖入 ROM 才能玩；ROM 只在浏览器内存中运行，不会上传到任何服务器。

**在线演示**：<https://angelky7.github.io/gameboy-web/> （GitHub Pages，纯静态）

![界面截图](docs/images/ui.png)

*上图为真实运行状态（载入公开测试 ROM，60 fps）。界面用 [MDUI](https://www.mdui.org/) 的 Material Design 3 组件搭成，浅色 / 深色 / 跟随系统三态可切换。*

| 深色主题 | 手机竖屏（DMG 造型） | 手机横屏（GBA 式布局） |
|---|---|---|
| ![深色主题](docs/images/ui-dark.png) | ![移动端](docs/images/ui-mobile.png) | ![横屏](docs/images/ui-landscape.png) |

设置收在应用栏的齿轮里，显示 / 操作 / 按键三个分页（**固定 380×283 面板，换页不改变对话框尺寸**）；键位可以自己改，说明与链接收进「?」：

| 设置 · 显示（型号 / 色调 / 缩放） | 设置 · 按键 | 使用说明（含版权与链接） |
|---|---|---|
| ![设置显示页](docs/images/ui-settings-display.png) | ![设置按键页](docs/images/ui-settings.png) | ![使用说明](docs/images/ui-help.png) |

---

## 它是什么

- 从零实现的 SM83 CPU、PPU、APU、定时器、DMA、内存总线与 MBC 映射器，**不是**套壳某个现成的模拟器。
- 纯 JavaScript ES Module，**无构建步骤、无需 `npm install`、不依赖外部 CDN**。界面基于本地内置（vendored）的 MDUI，整个目录拷到任何静态服务器即可运行，断网也能用。
- 界面完整使用 [MDUI](https://www.mdui.org/)（Material Design 3 Web Components）：顶部应用栏、卡片、列表、下拉、滑块、开关、消息条、对话框、选项卡，并用 Game Boy 屏幕绿动态生成整套 MD3 配色。
- **键位可自定义**：方向 / A / B / Start / Select / 加速都能改键（点「改」按一个键即绑定，再按同一键移除，`Esc` 取消），自动存本机。
- **手柄**：支持 Xbox / PlayStation / Nintendo Switch 手柄（Gamepad API），按品牌自动对应 A/B（Switch 的物理 A 在右），支持左摇杆走方向键、多手柄同时输入；设置里有连接状态与「A/B 反转」兜底。
- **界面精简**：主页面只有一台「Game Boy」——顶部插槽里的卡带、机身、屏幕、按键；卡带与运行操作收进左上角抽屉，显示 / 操作 / 按键三个分页收进设置对话框（固定 380×283 的面板，切分页不跳尺寸），深浅色切换在应用栏图标上，页面说明与版权链接收进「?」对话框。
- **横竖屏两套布局**：竖屏是 DMG 手持机造型（卡带插槽、铭牌、电池灯、十字键、斜排红色 A/B、斜向 SELECT/START、扬声器格栅）；横屏切换成 **GBA 式横向布局**——屏幕居中，方向键在左、A/B 在右、SELECT/START 在左下，机身保持灰色 + 红色按钮 + 偏方正的轮廓。屏幕始终是 **160×144** 的原生分辨率，只做整数倍放大（260–430px 宽的手机竖屏可到 2x，桌面横屏可到 4x）。
- **卡带化界面**：ROM 以卡带形式插入机身顶部（带插入动画），**封面从游戏自己跑出来的画面抓取**（不内置任何图片），缓存在本机；点击卡带即可更换 ROM，也可以直接把文件拖到卡带上。
- **开机动画**：内置开源 **bootix**（MIT，干净室实现，不含任何任天堂字节），默认就能看到引导过程；也可以在设置里改用自己合法提取的 boot ROM（DMG/MGB 用 256 字节，CGB/AGB 用 2304 字节），存在本机 IndexedDB。**boot ROM 与型号不匹配时会被跳过并提示**——DMG 引导完成后 A=0x01，CGB 专用卡会因此认不出彩色硬件。
- **硬件型号可切换**：自动 / DMG / MGB（Pocket）/ SGB / CGB / AGB（GBA 的 GB 模式），按型号设置上电寄存器与 IO 初值，并按卡带头自动判断；CGB 专用卡选到单色型号时会自动切回 CGB 并提示。
- 自带 DMG 绿 / Pocket / Light / 灰度 / CGB 五种色调、整数倍缩放（画面仍是 160×144，只放大显示）、LCD 网格滤镜、全屏。
- 左侧方向键可在设置里切换成**摇杆**（带死区与迟滞，不会抖动）。
- 存档、读档（3 个存档位，含缩略图）、电池存档自动落盘并可导出/导入 `.sav`。
- 键盘、触屏虚拟按键、Gamepad API 三种输入。
- AudioWorklet 音频输出（不支持时自动退回 ScriptProcessorNode）。

## 它不是什么

- 不带、也不下载任何商业游戏 ROM。
- **不含任天堂引导 ROM**。默认使用开源 **bootix**（MIT，干净室实现）显示开机动画；你也可以载入自己合法提取的 boot ROM（只存在本机）。不提供 boot ROM 时直接从卡带入口启动，行为等价于真机引导后的寄存器状态。
- 不支持 SGB、联机线、红外、MBC6/MBC7/Camera 等罕见卡带。
- **不支持 GBA 原生游戏**。GBA 是 ARM7TDMI + 240×160 的独立硬件，需要单独的核心；调研结论、候选项目与已完成的实验记录见 [docs/gba-research.md](docs/gba-research.md)。拖入 `.gba` 文件会被识别并明确提示。

---

## 快速开始

需要 Node.js 18 以上（只用来起一个静态文件服务，不装任何包）：

```bash
node serve.mjs
# 打开 http://127.0.0.1:8080/
```

把 `.gb` / `.gbc` 文件拖到画面区域（或点「载入 ROM…」）即可开始。

用其它静态服务器也行，比如 `python -m http.server 8080`、`npx serve`。不能直接双击 `index.html`：ES Module 在 `file://` 下会被 CORS 拦住。

> 本机浏览器里会缓存「上次载入的 ROM」以便刷新后直接继续（存在 IndexedDB，只在本机）。右侧有「清除本机 ROM 副本」按钮。

### 文档

- [docs/emulation-research.md](docs/emulation-research.md) — 模拟器原理与 GB 硬件调研
- [docs/gba-research.md](docs/gba-research.md) — GBA 兼容性调研、候选项目、研发实验记录
- [vendor/bootix/](vendor/bootix/) — 内置开源 boot ROM（MIT）的许可证与说明

---

## 已实现的功能

| 子系统 | 内容 |
|---|---|
| CPU (SM83) | 全部 256 条指令 + 256 条 CB 前缀指令、全部标志位、DAA、16 位运算、HALT/HALT bug/STOP、EI 延迟、5 个中断向量 |
| 内存总线 | 完整 0x0000–0xFFFF 映射、Echo RAM、HRAM、OAM、未用区、CGB 的 VRAM/WRAM bank |
| PPU | Mode 0/1/2/3 时序、STAT 中断、背景滚动、窗口、8×8 与 8×16 精灵、精灵优先级、LY=LYC、DMG 的 BGP/OBP、CGB 的 8×4 调色板与 tile 属性（翻转/优先级/bank） |
| APU | 2 个方波（含扫频）、波表、噪声（LFSR）、长度/包络/帧序列器、NR50/NR51 混音、48 kHz 输出 + DC 阻断 |
| 定时器 | DIV/TIMA/TMA/TAC 及边沿检测、溢出重载延迟 |
| DMA | OAM DMA（0xFF46）、CGB 的 GDMA/HDMA |
| 卡带 | ROM only、MBC1、MBC2、MBC3（含 RTC 锁存）、MBC5（9 位 bank） |
| 输入 | 键盘、触屏、手柄；P1 的组选择与 Joypad 中断 |
| 其它 | 串口输出（供测试 ROM 打印结果）、CGB 双速模式、电池存档、存档状态序列化 |
| 型号 | 自动 / DMG / MGB / SGB / CGB / AGB，各自的上电寄存器、IO 初值与 CGB 门控 |

---

## 兼容哪些 Game Boy

Game Boy 家族共享 CPU/PPU 血统，但不同型号的上电状态与硬件能力不同。本项目按型号区分：

| 型号 | 状态 | 说明 |
|---|---|---|
| **DMG**（1989 初代） | ✅ 完整 | `dmg-acid2` 像素级一致 |
| **MGB**（Pocket） | ✅ 完整 | 与 DMG 同为单色硬件，区别只在上电寄存器/IO 初值（A=0xFF） |
| **SGB / SGB2**（Super Game Boy） | ⚠️ 部分 | 以 DMG 硬件 + SGB 上电状态运行；**SGB 边框、调色包与 SNES 通讯包未实现**，游戏按 DMG 方式运行 |
| **CGB**（Color） | ✅ 完整 | 双速、HDMA、VRAM/WRAM bank、调色板、OPRI；`cgb-acid2` 像素级一致 |
| **AGB**（GBA / GBA SP 的 GB 模式） | ✅ 完整 | CGB 硬件 + AGB 上电状态——GBA 玩 GB/GBC 卡带就是这套 |
| GBA 原生游戏 | ❌ 不支持 | 不属于 Game Boy 世代，需要 ARM7TDMI 与 240×160 显示核心，是另一个项目 |

拖入 `.gba` 文件时不会含糊地报“文件损坏”，而是识别卡带头（含 Nintendo logo、入口指令与 GB 头校验交叉判断）后明确提示：这是 GBA ROM，本模拟器只支持 GB/GBC，并给出「换一个 GB / GBC ROM」按钮。识别逻辑在 [src/gb/sniff.js](src/gb/sniff.js)，单测 14 项。

设置 → 显示 → **硬件型号** 可显式选择；「自动」规则：CGB 感知卡（0x143 bit7）用 CGB，其余用 DMG。
切换型号会立即用同一份 ROM 重新开机（电池存档不受影响）。

---

## 技术实现

```
index.html                 页面骨架
serve.mjs                  零依赖静态服务器
src/gb/
  cpu.js                   SM83 指令解释器（按访问推进 M-cycle）
  bus.js                   内存映射 + I/O 派发 + DMA + 双速
  cart.js                  卡带头解析 + MBC1/2/3/5 + RTC
  ppu.js                   扫描线状态机与渲染
  apu.js                   4 通道音频 + 采样
  timer.js                 DIV/TIMA
  joypad.js                P1 与中断
  gb.js                    整机装配、帧循环、存档状态、电池 RAM
src/ui/
  app.js                   界面接线、输入、音频引擎、IndexedDB、存档
  audio-worklet.js         AudioWorklet 处理器
  style.css                布局与画布样式（控件外观全部来自 MDUI）
vendor/mdui/               MDUI 2.1.5（UMD 构建 + 设计令牌 CSS + Material Icons 字体 + 许可证）
tools/                     测试与验证工具（见下）
  make-test-rom.mjs        现场汇编合成 DMG 测试 ROM
  fetch-test-roms.mjs      下载公开测试 ROM 与 acid2 参考图
  acid2-test.mjs           dmg-acid2 / cgb-acid2 逐像素比对
  compare-png.mjs          PNG 解码 + 4 级亮度秩比对（可单独使用）
  selftest.mjs             合成 ROM 行为断言
  mbc-test.mjs             MBC1/2/3/5 + RTC 单元测试
  browser-test.mjs         CDP 驱动的真实浏览器端到端（含布局断言）
.github/workflows/tests.yml CI：自测 + MBC + acid2 + blargg
docs/emulation-research.md 中文技术调研（硬件原理、项目对比、法律）
```

**时序模型**：每条指令按「一次内存访问 = 1 个 M-cycle（4 T-cycle）」推进，内部周期显式补齐；每经过一个 M-cycle 就推进定时器、PPU、APU 与 DMA。因此指令执行中间发生的硬件状态变化（STAT、LY、定时器溢出）都能被正确观察到。这套模型让 `instr_timing` 与 `mem_timing` 这类时序测试全部通过。

**帧率**：Game Boy 的 LCD 刷新率是 **59.7275 Hz**（不是 30，也不是整 60）。调度不是「每个 rAF 跑一帧」，而是把经过的时间累加成小数帧再取整，所以 30 Hz、60 Hz、120 Hz、144 Hz、240 Hz 的显示器都稳定在 59.73 帧/秒——这一点有 [tools/pacing-test.mjs](tools/pacing-test.mjs) 的模拟断言。HUD 常驻显示硬件速率 `59.73 fps`（加速时 `119.46`），最近实测值放在 tooltip，只有真的跑偏时才改显示实测值。音频侧另有发送队列背压，避免声音越积越慢。

---

## 界面：完整使用 MDUI

界面全部由 [MDUI 2](https://www.mdui.org/)（Material Design 3 Web Components）搭成，没有自绘控件：

| 区域 | 用到的 MDUI 组件 / 函数 |
|---|---|
| 顶部 | `mdui-top-app-bar`、`mdui-top-app-bar-title`、`mdui-button-icon`（主题 / 全屏 / 说明） |
| 面板 | `mdui-card`、`mdui-divider`、`mdui-list` + `mdui-list-item`（卡带信息、最近载入、键盘说明） |
| 控件 | `mdui-button`（filled / tonal / outlined / text）、`mdui-select` + `mdui-menu-item`、`mdui-slider`、`mdui-switch`、`mdui-chip` |
| 设置 | `mdui-dialog` + `mdui-tabs` / `mdui-tab` / `mdui-tab-panel`（显示 / 操作 / 按键），键位行由 JS 生成 |
| 反馈 | `mdui.snackbar()` 消息条、`mdui-dialog` 使用说明、`mdui.confirm()` 确认对话框 |
| 主题 | 应用栏图标循环浅色 / 深色 / 跟随系统（`mdui.setTheme()`）；`mdui.setColorScheme('#9bbc0f')` 以 Game Boy 屏幕绿生成整套 MD3 配色 |
| 触屏 | `mdui-button-icon` 方向键、圆形 `mdui-button` 的 A/B、`mdui-button` 的 SELECT / START |

几个实现要点：

- **本地化，不走 CDN**：`vendor/mdui/` 放的是 `mdui@2.1.5` 的 UMD 构建、设计令牌 CSS 与 MIT 许可证；图标字体（Material Icons，Apache-2.0）也一并 vendored，断网可用。
- **图标**：`<mdui-icon name="...">` 渲染的是 “Material Icons” 字体的字形，MDUI 本身不附带该字体，所以额外 vendored 了 woff2 并在 `vendor/mdui/icons.css` 里 `@font-face`。
- **样式边界**：MDUI 组件是 Lit 自定义元素，样式封装在 Shadow DOM 中；本项目 CSS 只负责布局与画布，控件外观全部交给 MDUI。
- **横竖屏适配**：
  - 桌面（≥920px）：画面 + 右侧栏双栏布局。
  - 竖屏手机：画面在上、虚拟按键在下（方向键在左，A/B 与 SELECT/START 在右栏），侧栏排在页面下方。
  - 横屏手机（高度 ≤560px）：画面居中铺满可用高度，方向键叠在左下、A/B 与 SELECT/START 在右下，侧栏收起为「应用栏菜单 → 抽屉」，页面不产生纵向滚动。
  - 按键层用 `box-sizing: border-box` 与 `env(safe-area-inset-*)` 安全区，刘海屏/圆角屏不裁切；旋转或改变窗口时 `fitScreen()` 重新按可用空间计算整数倍缩放。
  - 虚拟按键的显示只取决于「主指针是否触摸」+ 视口，不看设备是否有触摸能力（触摸屏笔记本仍保持桌面布局）。
- **缩放**：画面按整数倍缩放（160×144 的 2x / 3x / 4x…）保持像素锐利；全屏时按高度铺满。
- **LCD 网格滤镜**：遮罩按「每个模拟像素一条线」绘制，线宽是 `min(1px, 22% × 像素尺寸)`，所以 2x 不会黑掉一半、4x 也不会忽粗忽细；只在有 ROM 运行时叠加（空状态不压住拖拽区），全屏拉伸时自动隐藏以避免与非整数缩放错位。

---

## 验证：它不是「看起来能跑」

用公开的硬件测试 ROM 与自写测试做了三层验证。

### 1. blargg 测试套件（公开测试程序，不是商业游戏）

| 测试 ROM | 结果 |
|---|---|
| `cpu_instrs` | **Passed all tests**（11 个子测试全 ok） |
| `instr_timing` | **Passed** |
| `mem_timing` | **Passed all tests** |
| `mem_timing-2` | **Passed**（显示在屏幕上） |
| `halt_bug` | **Passed**（显示在屏幕上） |
| **`dmg-acid2`** | **23040 / 23040 像素完全一致** |
| **`cgb-acid2`** | **23040 / 23040 像素完全一致** |

`cpu_instrs` 覆盖全部指令、标志位、DAA、栈与中断行为，是 CPU 正确性的硬指标。
acid2 是两个 PPU 一致性测试（Matt Currie）：把渲染结果与官方参考图逐像素比较，
覆盖背景/窗口、精灵优先级、10 个精灵上限、8×16 精灵、翻转、CGB 调色板、
CGB 的 VRAM bank、OBJ/BG 优先级位、LCDC bit0 主优先级与 OPRI 模式。
**这两项从 0 开始逐像素对齐**——期间修掉了三个真 bug（见下方“渲染一致性是怎么修出来的”）。

复现：

```bash
node tools/fetch-test-roms.mjs          # 下载测试 ROM 与参考图到 test-roms/（已被 .gitignore 忽略）
node tools/run-rom.mjs test-roms/cpu_instrs.gb --frames 4000 --serial
node tools/acid2-test.mjs               # 逐像素比对，输出 build/acid2-*-diff.png
```

### 1b. 渲染一致性是怎么修出来的

`cgb-acid2` 初次运行差 54.9%，根因不在像素算法，而在三层语义：

1. `ppu.cgbRendering` 定义了却从未赋值 → CGB 游戏全程走 DMG 单色渲染；
2. **CGB 的 LCDC bit0 不是「关闭背景」，而是「BG/WIN 主优先级」**：清零时精灵无条件压过 BG。我原先按 DMG 的「关背景」处理，鼻子那段直接被白底覆盖；
3. **CGB 精灵的 tile 数据 bank 由 OAM 属性 bit3 选择**（之前只读 VRAM bank 0），鼻子正好用 bank 1；
4. 顺带实现 OPRI（0xFF6C）的 DMG/CGB 对象优先级切换。

修完后两个 acid2 都是 0 像素差异；DMG 路径的渲染语义没有回归。

### 2. 自写合成 ROM 与单元测试

`tools/make-test-rom.mjs` 会现场汇编出一个 32 KB 的 DMG ROM（全部由本项目编写，无任天堂数据）：它会开中断、用 HALT 等 VBlank、在 ISR 里计数、写 4 个 tile、铺棋盘格、移动精灵、滚动背景、让声道 1 发 440 Hz 方波。

```bash
node tools/make-test-rom.mjs && node tools/selftest.mjs   # 18/18 通过
node tools/mbc-test.mjs                                   # 27/27 通过（MBC1/2/3/5 + RTC）
```

自测覆盖：DMG 路径、头校验、画面颜色、精灵移动、SCX 滚动、VBlank 中断、声音能量、APU 通道状态、LCDC、帧计数、手柄按下/松开与 Joypad 中断、DIV/TIMA 递增、存档读档往返。

### 3. 真实浏览器端到端

`tools/browser-test.mjs` 用 Chrome DevTools Protocol 启动无头 Chrome，打开页面、通过真实的 `<input type=file>` 路径注入 ROM，然后抓取控制台异常、HUD 文本与截图，并点一遍存档/读档/换色调/暂停/重置/说明弹窗。

```bash
node tools/make-test-rom.mjs
node tools/browser-test.mjs build/test-rom.gb --wait 3000
```

最近一次结果：`audioMode: worklet`、HUD 标题 `SELFTEST`、`DMG · NONE`、`60 fps`、存档与读档都有正确提示、`exceptions: []`。

UI 层也一起验证（`--theme dark`、`--mobile 390x844`、`--no-rom` 可分别抓深色 / 竖屏 / 空状态）：

- MDUI 确实加载：`customElements.get('mdui-button')` 等均为真，页面 21 个 MDUI 组件，图标字体解析为 `Material Icons`；
- 主题按钮在 `light → dark → auto` 间循环并写入 localStorage；
- 帮助对话框可打开、可关闭（`mdui-dialog.open` 断言）；
- 键盘方向键按下 → `joypad.dpadPressed` 置位，松开复位；
- 触屏 8 个按键都渲染出来，`pointerdown` 能置位对应按键；
- **改键**：把 A 绑到 `Q` 后 `Q` 能触发 A；移除 `Z` 后 `Z` 不再触发 A；「恢复默认」后 `Z` 回来；
- **主题**：应用栏的主题图标在浅色 → 深色 → 跟随系统之间循环，`<html>` 的 `mdui-theme-*` 类随之变化；
- **对话框**：三个分页的尺寸一致（380×277），切换不改变对话框大小；打开时页面滚动被锁（`mdui-lock-screen`），只保留对话框内部一个滚动条；
- **手柄**：映射层单测 22/22（Xbox / PS / Switch 的 A/B 对应、十字键、摇杆迟滞、多手柄合并），页面显示「未检测到手柄 · 按一下手柄上的任意键即可连接」；
- **型号**：26 项单测覆盖 DMG / MGB / SGB / CGB / AGB 的上电寄存器、SC/DMA/JOYP 初值、CGB 门控与 auto 解析；浏览器里把型号切到 MGB 后 HUD 从 `DMG · NONE` 变成 `MGB · NONE`，切回自动恢复；
- **帧率**：13 项调度单测模拟 30 / 50 / 60 / 90 / 120 / 144 / 165 Hz 刷新率，10 秒内都跑出 59.73×10 帧（比例 0.9995）；HUD 显示取整后的整数 `60 fps`（加速时 `119`）；
- **bootix**：22 项单测——两个变体各 256 字节、DMG 交棒 A=0x01 / MGB 交棒 A=0xFF、F=0xB0、SP=0xFFFE、PC=0x0100，卡带读到正确的 A；
- **真实 boot ROM**：23 项一致性测试，用任天堂原版 DMG（256 B）与 CGB（2304 B）引导 ROM 实测——DMG 在 221 万条指令后自行卸载并交出 A=01 F=B0 B=00 C=13 D=00 E=D8 H=01 L=4D，CGB 交出 A=11，与真机规格完全一致（文件需自备，不入库）。
- **GBA 识别**：14 项单测（真实 GBA logo、无 logo 的自制 ROM、GB/CGB 卡不被误判、随机数据不误报）；浏览器里拖入 GBA 文件后提示「这是 GBA ROM「GBAFIXTURE」，本模拟器只支持 GB / GBC」，画面区显示说明与换卡按钮，且不会进入运行状态。

布局用三种视口各跑一遍（1258×826 桌面 / 390×844 竖屏 / 844×390 横屏），断言：

- 画面完整落在视口内（`screenInsideViewport`）；
- 按键与画面矩形不相交（`padsOverlapScreen: false`）；
- 竖屏按键在视口内（`touchInsideViewport`）；
- 横屏无纵向滚动（`overflowY: false`，文档高度 = 视口高度）；
- 横屏的侧栏抽屉可开可合。

| 桌面 | 竖屏 | 横屏 |
|---|---|---|
| ![桌面](docs/images/ui.png) | ![竖屏](docs/images/ui-mobile.png) | ![横屏](docs/images/ui-landscape.png) |

DMG 与灰度两种色调的实际画面：

| DMG 绿 | 灰度 |
|---|---|
| ![DMG](docs/images/screen-dmg.png) | ![灰度](docs/images/screen-gray.png) |

---

## 已知限制

- PPU 的 **Mode 3 长度**用「基础值 + 精灵惩罚」近似，没有逐 sprite/dot 精确建模；像素输出已与 acid2 完全一致，但依赖 Mode 3 精确长度的光栅技巧（部分状态栏特效）仍可能不准。
- 未实现 VRAM/OAM 在 Mode 3 期间的访问阻塞（`mem_timing` 仍通过，但极少数游戏会因此出现写入时序差异）。
- 未实现 MBC6、MBC7、HuC3、TAMA5、Game Boy Camera、SGB 功能、联机线与红外。
- 声音是「听感正确」级别，不是逐采样精确；噪声 LFSR 时钟与包络细节可能和真机有差异。
- 无引导 ROM，所以没有开机动画（这是刻意的版权选择）。

## 版权与合规

- 模拟器本身通常被认为是合法的（Sony v. Connectix、Sega v. Accolade 等判例支持「为兼容而反向工程」）。**但游戏 ROM 和任天堂引导 ROM 受版权保护。**
- 本仓库不含任何 ROM，也不提供盗版 ROM 下载链接。请只载入你自己拥有或合法获取的 ROM。
- 测试脚本会按需下载**公开的硬件测试程序**（blargg 测试套件），它们用于验证模拟器、不是游戏，并且不会进入仓库。
- 请不要把 ROM 文件提交到 Git：`.gitignore` 已忽略 `*.gb`、`*.gbc`、`*.sav`、`test-roms/`、`build/`。
- 页面与文档中不使用任天堂官方素材。
- 第三方资源：MDUI（MIT）、Material Icons 字体（Apache-2.0），均已 vendored 到 `vendor/mdui/`，许可证原文随附。

## 延伸阅读

- [docs/emulation-research.md](docs/emulation-research.md)：GB 硬件原理、内存映射、CPU/PPU/APU 实现要点、11 个 GitHub 项目对比、法律说明。
- [Pan Docs](https://gbdev.io/pandocs/)：最权威的 Game Boy 硬件文档。
- [awesome-gbdev](https://github.com/gbdev/awesome-gbdev)：GB 开发资源汇总。

## 许可证

MIT，见 [LICENSE](LICENSE)。