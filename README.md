# Game Boy 网页模拟器（零 ROM）

纯前端运行的 Game Boy / Game Boy Color 模拟器。**仓库里不包含任何一个游戏 ROM 或任天堂引导 ROM 的字节**——玩家必须自己拖入 ROM 才能玩；ROM 只在浏览器内存中运行，不会上传到任何服务器。

![界面截图](docs/images/ui.png)

*上图为真实运行状态：载入一个公开测试 ROM 后的界面，60 fps，右侧显示卡带信息与运行控制。*

---

## 它是什么

- 从零实现的 SM83 CPU、PPU、APU、定时器、DMA、内存总线与 MBC 映射器，**不是**套壳某个现成的模拟器。
- 纯 JavaScript ES Module，**无构建步骤、无 npm 依赖、无外部 CDN**。一个静态目录拷到任何服务器就能跑。
- 自带 DMG 绿 / Pocket / Light / 灰度 / CGB 五种色调、整数倍缩放、LCD 网格滤镜、全屏。
- 存档、读档（3 个存档位，含缩略图）、电池存档自动落盘并可导出/导入 `.sav`。
- 键盘、触屏虚拟按键、Gamepad API 三种输入。
- AudioWorklet 音频输出（不支持时自动退回 ScriptProcessorNode）。

## 它不是什么

- 不带、也不下载任何商业游戏 ROM。
- 不含任天堂引导 ROM（boot ROM）。模拟器直接把 CPU 置为「引导完成后」的寄存器状态（见 Pan Docs 的 Power-Up Sequence）。如果你想看开机动画，可以自己提供一份合法提取的引导 ROM。
- 不支持 SGB、联机线、红外、MBC6/MBC7/Camera 等罕见卡带。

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
  app.js                   界面、输入、音频引擎、IndexedDB、存档
  audio-worklet.js         AudioWorklet 处理器
  style.css                样式
tools/                     测试与验证工具（见下）
docs/emulation-research.md 中文技术调研（硬件原理、项目对比、法律）
```

**时序模型**：每条指令按「一次内存访问 = 1 个 M-cycle（4 T-cycle）」推进，内部周期显式补齐；每经过一个 M-cycle 就推进定时器、PPU、APU 与 DMA。因此指令执行中间发生的硬件状态变化（STAT、LY、定时器溢出）都能被正确观察到。这套模型让 `instr_timing` 与 `mem_timing` 这类时序测试全部通过。

帧率不是「每次 rAF 跑一帧」硬凑，而是按实际经过的时间累计出应跑的帧数（上限 4 帧防雪崩），音频侧另有发送队列背压，避免声音越积越慢。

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

`cpu_instrs` 覆盖了全部指令、标志位、DAA、栈与中断行为，是模拟器正确性的硬指标。复现：

```bash
node tools/fetch-test-roms.mjs          # 仅下载测试用 ROM 到 test-roms/（已被 .gitignore 忽略）
node tools/run-rom.mjs test-roms/cpu_instrs.gb --frames 4000 --serial
```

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

DMG 与灰度两种色调的实际画面：

| DMG 绿 | 灰度 |
|---|---|
| ![DMG](docs/images/screen-dmg.png) | ![灰度](docs/images/screen-gray.png) |

---

## 已知限制

- PPU 的 Mode 3 长度用「基础值 + 精灵惩罚」近似，没有逐 sprite/dot 精确建模；依赖极限 PPU 时序的技巧（部分状态栏、光栅特效）可能不准。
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

## 延伸阅读

- [docs/emulation-research.md](docs/emulation-research.md)：GB 硬件原理、内存映射、CPU/PPU/APU 实现要点、11 个 GitHub 项目对比、法律说明。
- [Pan Docs](https://gbdev.io/pandocs/)：最权威的 Game Boy 硬件文档。
- [awesome-gbdev](https://github.com/gbdev/awesome-gbdev)：GB 开发资源汇总。

## 许可证

MIT，见 [LICENSE](LICENSE)。