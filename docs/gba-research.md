# GBA 兼容性调研与研发记录

本文记录「是否/如何支持 Game Boy Advance」的调研结论与实验进度。**当前状态：不做 GBA 核心**，本文件用于保留资料，供将来继续。

---

## 1. 结论速览

| 问题 | 结论 |
|---|---|
| 现有 GB 核心能复用吗 | ❌ CPU/PPU/APU/总线/卡带全部不同，只能复用 UI 外壳与帧循环管道 |
| 自研 GBA 核心工作量 | GBC 的 **5–8 倍**（能跑商业游戏约 6–12 个月） |
| 借用第三方核心 | **1–2 周**可出可用版本 |
| 推荐路线 | mGBA-wasm（MPL-2.0，最稳）或 clementine/boya（MIT，较新） |
| 已做的准备 | 见第 6 节：工具链、核心 API、合成 ROM、验证页面均已就绪 |

---

## 2. GBA 与 GB/GBC 的硬件差异

| | GB / GBC | GBA |
|---|---|---|
| CPU | Sharp SM83，8 位，4.19 / 8.38 MHz | **ARM7TDMI**，32 位 ARM + 16 位 Thumb，16.78 MHz，7 种异常模式 |
| 内存 | WRAM 8/32 KB，VRAM 8/16 KB | 256 KB EWRAM + 32 KB IWRAM，**96 KB VRAM**，1 KB 调色板，1 KB OAM |
| 显示 | 160×144，DMG 4 色 / CGB 每层 4 色×8 调色板 | **240×160，15 位色（32768 色）**，Mode 0–5，4 层 BG（含仿射）、128 精灵、窗口/马赛克/混合 |
| 音频 | 4 通道（2 方波 + 波表 + 噪声） | GB 4 通道 **+ 2 路 8 位 PCM**（DMA 供数、FIFO） |
| DMA | 只有 OAM DMA | **4 路 DMA**（立即/VBlank/HBlank/特殊），与 CPU 抢总线 |
| 卡带 | 最大 8 MB，MBC1/2/3/5 | 最大 32 MB，存档 SRAM/Flash/**EEPROM**、RTC、震动、太阳光传感器 |
| 刷新率 | 59.7275 Hz | **同样 59.7275 Hz** |

关键点：

- **向下兼容是单向的**：GBA 内部有 CGB 兼容硬件，插 GB/GBC 卡时 ARM7 完全不参与（即本项目的 `AGB` 型号）。反向不成立。
- **GBA Micro / NDS 的 GBA 槽不支持 GB 卡**（Micro 去掉了兼容硬件）。
- 存档格式不同：GB 是 SRAM `.sav`，GBA 常见 Flash 64/128 KB 或 EEPROM 512 B/8 KB，不能互换。

---

## 3. BIOS 问题（HLE vs LLE）

GBA BIOS 是 16 KB ROM，提供开机动画、卡带校验、中断向量，以及一批 `SWI` 系统调用（除法、平方根、`memcpy`、LZ77/RLE 解压、位图拉伸、声音混合）。

- **mGBA / boya 等默认用 HLE**：不运行真 BIOS，直接在模拟器内部实现这些 `SWI` 的结果。因此**不需要、也不携带**任天堂 BIOS，符合本项目「零任天堂字节」的原则。
- 代价：极少数依赖 BIOS 精确行为的游戏可能表现不同；可手动提供合法 BIOS 切到 LLE 兜底。
- 与本项目 GB 核心的做法一致：跳过引导 ROM，直接把 CPU 置为引导后状态（见 `src/gb/models.js`）。

---

## 4. 候选项目（2026-11 调研）

### 基于 mGBA（C，MPL-2.0）

| 项目 | 说明 |
|---|---|
| [mgba-emu/mgba](https://github.com/mgba-emu/mgba) | 官方，7.6k 星，源码树含 wasm 构建目标 |
| [wasm-gaming/mGBA-wasm](https://github.com/wasm-gaming/mGBA-wasm) | 官方 mGBA 的 WASM 构建，多个项目当基线 |
| [ethanl21/wasmGBA](https://github.com/ethanl21/wasmGBA) | mGBA 的网页前端（TypeScript，MIT） |
| [MoonlightSlime/mGBA-Offline](https://github.com/MoonlightSlime/mGBA-Offline) | 单 HTML 离线跑 GBA（MPL-2.0） |

### Rust → WASM

| 项目 | 星 | 许可证 | 备注 |
|---|---|---|---|
| [RIP-Comm/clementine](https://github.com/RIP-Comm/clementine) | 73 | **MIT** | 较活跃（2026-08 仍在更新） |
| [ioncodes/ayyboy-advance](https://github.com/ioncodes/ayyboy-advance) | 64 | 无声明 | 带调试器，有在线 demo |
| [luckasRanarison/boya](https://github.com/luckasRanarison/boya) | 8 | **MIT** | 有 wasm crate 与 Pages 演示 |
| [felixzhuologist/wasm-gba](https://github.com/felixzhuologist/wasm-gba) | 5 | 无声明 | 2018 年，可作参考 |
| [ninjadev/gba-roa](https://github.com/ninjadev/gba-roa) | 8 | AGPL-3.0 | 会传染，避免 |

### 其它语言

| 项目 | 语言 | 许可证 | 备注 |
|---|---|---|---|
| [dbut2/sapphire](https://github.com/dbut2/sapphire) | Go → WASM | **MIT** | 自研 ARM7TDMI |
| [joamag/boytacean](https://github.com/joamag/boytacean) | Rust → WASM | Apache-2.0 | GB + GBA 双支持，682 星 |
| [jakehffn/c-boy-advance](https://github.com/jakehffn/c-boy-advance) | C → WASM | GPL-3.0 | 体量小，适合读源码 |
| EmulatorJS | JS | GPL-3.0 | 整套 RetroArch UI，传染性强 |

**许可证红线**：无许可证声明的项目（ayyboy-advance、wasm-gba、rgba）法律上不能直接使用；AGPL/GPL 会传染整个项目，与当前 MIT 方向冲突。

---

## 5. 三条路线对比

| 路线 | 工作量 | 许可证影响 | 说明 |
|---|---|---|---|
| **A. 复用 mGBA WASM** | 1–2 周接入 | MPL-2.0（文件级弱传染），仓库可保持 MIT | 兼容性最好，自带 HLE BIOS |
| **B. 自研 GBA 核心** | 6–12 个月 | 全 MIT | 完全可控，但要重写 ARM7TDMI、6 种显示模式、waitstate 时序 |
| **C. EmulatorJS / VBA-M** | 几小时 | **GPL 传染** | 整个项目必须转 GPL，不建议 |

建议：走 A，且放在独立目录/独立入口（如 `/gba/`），通过薄接口（`loadRom / stepFrame / framebuffer / setButton`）与现有 UI 隔开，避免污染已验证的 GB 核心。

---

## 6. 已完成的实验（可继续）

实验文件都在 `build/`（已被 `.gitignore` 忽略，不会进仓库），下面是可复现的步骤。

### 6.1 Rust 工具链（项目内安装，不污染用户目录）

```powershell
# 用户目录被沙箱拒绝写入，因此装到项目内
$root = 'build\toolchain\rust'
$env:CARGO_HOME = "$root\cargo"; $env:RUSTUP_HOME = "$root\rustup"
# 下载 rustup-init.exe 后：
& build\toolchain\rustup-init.exe -y --no-modify-path --profile minimal `
    --default-toolchain stable --target wasm32-unknown-unknown
& "$root\cargo\bin\rustup.exe" default stable
& "$root\cargo\bin\rustup.exe" target add wasm32-unknown-unknown
```

已验证：`rustc 1.100.1` + `wasm32-unknown-unknown` 可编译（`--crate-type cdylib` 输出 wasm 成功）。

注意：boya 的 `rust-toolchain.toml` 锁定 **1.89.0**，从源码编译需额外安装该版本 + 匹配版本的 `wasm-bindgen-cli`（0.2.106）。

### 6.2 boya 的 wasm 产物与接口

官方在线版（<https://luckasranarison.github.io/boya/>）提供现成产物：

- `boya_wasm_bg-Bx8sfHj8.wasm` — **153 KB**，`WebAssembly.Module` 校验通过
- 导出 81 项，核心接口：

```
gba_new()                      -> 句柄
gba_loadBios(ptr, len)
gba_loadRom(ptr, len)
gba_boot()
gba_reset()
gba_stepFrame()
gba_writeFrameBuffer(imageData)   // 240×160 RGBA
gba_setKeyinput(u16)
gba_scanline() / gba_cycles() / gba_cpuOperatingMode()
```

对应 Rust 源码（`crates/boya_wasm/src/lib.rs`）的公开 API：

```rust
pub fn new() -> Self
pub fn load_bios(&mut self, bios: &[u8]) -> Result<(), JsError>
pub fn load_rom(&mut self, rom: &[u8])
pub fn boot(&mut self)
pub fn step_frame(&mut self)
pub fn write_frame_buffer(&self, image_data: &mut [u8])
pub fn set_keyinput(&mut self, value: u16)
```

### 6.3 合成 GBA 测试 ROM

`tools/make-gba-rom.mjs` 生成 `build/gba-fixture.gba`（512 KB，已随仓库提供脚本）：

- 合法头：Nintendo logo 字段、入口 `b 0xC0`、complement check（已验证匹配）
- 手写 ARM 程序：设 DISPCNT 为 Mode 3，用 `str r3,[r2],#4` 填 VRAM 为品红，然后死循环
- **不含任何版权内容**

用途：证明核心能执行 ARM 指令并输出非黑像素。

### 6.4 验证页面

`tools/gba-probe/index.html`（归档版本，需放到有 wasm 产物的目录里运行）：

流程是 `加载 wasm 胶水 → load_rom → boot → step_frame → write_frame_buffer → putImageData`，并测量每帧耗时。

`tools/gba-probe/inspect-wasm.mjs` 可以在不实例化的情况下打印任意 `.wasm` 的导出/导入：

```bash
node tools/gba-probe/inspect-wasm.mjs path/to/core.wasm
```

**未完成的一步**：官方产物缺配套 JS 胶水（wasm-bindgen 0.2.106 生成），需要从它的 Vite bundle 中剥离或自行生成，之后才能跑出第一帧。

实验产物（未进仓库，均被 `.gitignore` 忽略）：

| 文件 | 说明 |
|---|---|
| `build/gba-probe/boya_wasm_bg.wasm` | 官方 wasm 产物，153 KB |
| `build/gba-probe/boya-bundle.js` | 官方 Vite bundle（1.0 MB），胶水来源 |
| `build/gba-probe/boya/` | boya 源码（156 KB 压缩包解出） |
| `build/gba-fixture.gba` | 合成测试 ROM（由 `tools/make-gba-rom.mjs` 生成） |
| `build/toolchain/rust/` | 项目内 Rust 工具链（约 1.6 GB，可随时删除） |

### 6.5 继续时的两条路

1. **快**：用已下载的 `boya_wasm_bg.wasm` + 手写胶水层，验证能否出帧；
2. **稳**：直接换 mGBA-wasm，跳过 boya 实验。

---

## 7. 如果将来真做，还需要解决

| 项 | 风险 | 说明 |
|---|---|---|
| 商业游戏启动 | 高 | 依赖 BIOS 调用、卡带存档芯片检测，缺一即黑屏 |
| 存档系统 | 高 | EEPROM 512 B/8 KB、Flash 64/128 KB，需自动识别大小 |
| 音频 | 中 | 2 路 PCM + DMA 供数，接不好会爆音/无声 |
| 性能 | 中 | 需实测手机能否稳 60 fps（ARM7 比 SM83 重得多） |
| 输入 | 中 | GBA 有 L/R 肩键，手柄映射要扩展 |
| 许可证 | 低但必须处理 | MIT 保留声明；无许可证项目不可用 |

---

## 8. 相关文档

- 模拟器实现原理与 GB 硬件调研：[emulation-research.md](emulation-research.md)
- 项目主 README：[../README.md](../README.md)
- 合成测试 ROM 生成器：[../tools/make-gba-rom.mjs](../tools/make-gba-rom.mjs)
- wasm 检查与验证页面：[../tools/gba-probe/](../tools/gba-probe/)
