# Game Boy 是怎么被模拟的

> 面向有编程基础、但不了解模拟器实现的读者的技术调研。
> 本文只讲原理与工程取舍，**不包含任何 ROM 数据、任天堂 logo 字节或盗版资源**。
> 术语保留英文（Mode 3、MBC1、AudioWorklet 等），括号内给中文解释。

---

## 1. Game Boy 硬件概览

Game Boy（DMG-01，1989）不是「一台小电脑」，而是**几个固定功能的芯片 + 总线**。模拟器要做的，就是让这几块芯片在软件里按真实时序互相说话。

| 部件 | 型号 / 规格 | 说明 |
| --- | --- | --- |
| CPU | Sharp LR35902（常称 **SM83**） | 8 位，介于 Intel 8080 与 Zilog Z80 之间：有 8080 的指令骨架，借了 Z80 的部分寄存器和位操作，但**没有** Z80 的 `IX/IY`、`IN/OUT`、`exx` 等 |
| 主频（DMG） | **4.194304 MHz**（4194304 Hz） | 即 2^22 Hz，正好是「每秒 4194304 个 T-cycle」 |
| 主频（CGB 双速） | **8.388608 MHz** | Game Boy Color 可用 `KEY1`（0xFF4D）切到 double speed，CPU 翻倍，但 PPU/APU 仍按原速跑 |
| 显示 | 160 × 144，4 级灰度 | 每像素 2 bit（DMG）；CGB 每像素 15 bit 色彩，但仍是 160×144 的 tile 地图 |
| 帧率 | **59.7275 fps** | 每帧 **70224 T-cycle** = 154 行 × 456 dot |
| WRAM | **8 KB**（0xC000–0xDFFF） | CGB 额外多 7 个 bank，共 32 KB |
| VRAM | **8 KB**（0x8000–0x9FFF） | CGB 双 bank，共 16 KB |
| OAM | **160 字节** | 40 个精灵 × 4 字节（Y、X、tile、属性） |
| HRAM | **127 字节**（0xFF80–0xFFFE） | 高速小内存，常用于 DMA 例程 |
| 音频 | **4 通道** | 2 个方波（ch1 带 sweep、ch2 无）、1 个波表（wave）、1 个噪声（noise） |
| 卡带 | ROM + 可选 RAM/电池 | 通过 MBC 映射器把 ROM/RAM 分 bank 挂到总线 |

时间单位约定（全文档通用）：

- **T-cycle**：1 个时钟周期，4.194304 MHz 下约 238 ns。
- **M-cycle**（machine cycle）：4 个 T-cycle，CPU 访存的基本节拍。
- 一行 = **456 dot** = 456 T-cycle（dot 与 T-cycle 在 DMG 上同速），一帧 154 行 = 70224 T。
- 4194304 / 70224 ≈ **59.7275**，这就是那个「奇怪帧率」的来源。

---

## 2. 内存映射表（0x0000–0xFFFF）

CPU 只有 16 位地址线，整张 64 KB 空间被切成固定几段。**同一地址在不同芯片上含义不同**，这是模拟器 MMU 的核心难点。

| 地址范围 | 大小 | 名称 | 含义 |
| --- | --- | --- | --- |
| 0x0000–0x3FFF | 16 KB | ROM bank 0 | 卡带 ROM 固定区（MBC 下通常不可换） |
| 0x4000–0x7FFF | 16 KB | ROM bank N | 可切换的 ROM bank（由 MBC 寄存器决定） |
| 0x8000–0x9FFF | 8 KB | VRAM | tile 数据（0x8000–0x97FF）+ 两张 tile map（0x9800–0x9BFF / 0x9C00–0x9FFF）；CGB 有 bank 0/1 |
| 0xA000–0xBFFF | 8 KB | 外部 RAM | 卡带 RAM（存档用），或 MBC 的 RTC 寄存器 |
| 0xC000–0xCFFF | 4 KB | WRAM 0 | 固定工作内存（CGB 的 bank 0） |
| 0xD000–0xDFFF | 4 KB | WRAM 1–7 | DMG 固定；CGB 可切 bank 1–7 |
| 0xE000–0xFDFF | ~7.5 KB | **Echo RAM** | 0xC000–0xDDFF 的镜像（写这里等于写 WRAM，但**不要**依赖它） |
| 0xFE00–0xFE9F | 160 B | **OAM** | 40 个精灵的属性表 |
| 0xFEA0–0xFEFF | 96 B | 未用区 | DMG 读回 0xFF/0x00 不确定，禁止访问 |
| 0xFF00–0xFF7F | 128 B | **I/O** | 按键、定时器、音频、PPU、DMA 等寄存器（见下表各章） |
| 0xFF80–0xFFFE | 127 B | **HRAM** | 高速 RAM |
| 0xFFFF | 1 B | **IE** | 中断使能寄存器（与 0xFF0F 的 IF 配对） |

> 实现提示：MMU 通常是一个 `read8(addr)` / `write8(addr, v)` 的大 `switch`/分段表，再按地址范围转发给 `cart`、`ppu`、`apu`、`timer`、`joypad`。**不要**把所有内存塞进一个 64 KB 数组——VRAM/OAM 的访问时序、echo 镜像、未用区行为都需要单独处理。

---

## 3. CPU 模拟的关键点

### 3.1 寄存器

| 寄存器 | 位宽 | 用途 |
| --- | --- | --- |
| A | 8 | 累加器 |
| F | 8 | 标志位（低 4 位恒为 0） |
| B, C, D, E, H, L | 各 8 | 通用寄存器 |
| SP | 16 | 栈指针 |
| PC | 16 | 程序计数器 |

- 16 位组合寄存器：**AF、BC、DE、HL**（H 为高 8 位、L 为低 8 位）。`LD HL, nn`、`ADD HL, rr` 等都按组合访问。
- 常用别名：`HL` 当内存指针、`(HL+)`/`(HL-)` 做自增/自减寻址。

### 3.2 标志位

| 标志 | 名称 | 何时置位 |
| --- | --- | --- |
| **Z** | Zero | 结果 == 0 |
| **N** | Subtract | 上一条是减法（供 DAA 用） |
| **H** | Half-carry | 低 4 位向高 4 位进位（bit 3→4） |
| **C** | Carry | bit 7 溢出/借位 |

### 3.3 指令集要点

- 8 位指令：`LD`、`ADD/ADC/SUB/SBC/AND/OR/XOR/CP`、`INC/DEC`、`JP/JR/CALL/RET`、`PUSH/POP`、`RST`、`DI/EI/HALT/STOP` 等。
- **CB 前缀指令**：操作码 `0xCB` 之后再读一字节，得到位操作族——`RLC/RRC/RL/RR/SLA/SRA/SWAP/SRL`、`BIT n,r`、`SET n,r`、`RES n,r`。实现上就是 `opcode == 0xCB` 时再取一字节查第二张表。
- **DAA**（Decimal Adjust Accumulator）：把 A 修正为合法的 BCD 结果，依据是 **N/H/C** 三个标志：

  ```
  若 !N：若 C 或 A>0x99 则 A+=0x60, C=1；若 H 或 (A&0x0F)>0x09 则 A+=0x06
  若 N ：则做对应的减法修正
  Z = (A==0)，H = 0
  ```

  很多模拟器 bug 都出在 DAA 对 H/C 的处理顺序上。

### 3.4 常用指令的 M-cycle 数

同一个「看起来一样」的指令，取操作数方式不同就会差 1–3 个 M-cycle，这直接决定游戏里等循环的校准值（如帧同步延时）。

| 指令 | M-cycle | 备注 |
| --- | --- | --- |
| `NOP` / `LD r,r'` | 1 | 纯寄存器操作最快 |
| `INC/DEC r` / `ADD A,r` | 1 | |
| `LD r,n` / `ADD A,n` | 2 | 立即数要多取一字节 |
| `LD r,(HL)` / `LD (HL),r` | 2 | 一次内存访问 |
| `LD (HL),n` | 3 | 取立即数 + 写内存 |
| `INC/DEC (HL)` | 3 | 读-改-写 |
| `LD A,(nn)` / `LD (nn),A` | 4 | 16 位地址 |
| `JR e` | 3（不跳 2） | 相对跳转 |
| `JP nn` | 4 | 绝对跳转 |
| `JP cc,nn` | 4（不成立 3） | 条件跳转 |
| `CALL nn` | 6 | 压栈 + 跳转 |
| `CALL cc,nn` | 6（不成立 3） | |
| `RET` / `RETI` | 4 | |
| `RET cc` | 5（不成立 2） | |
| `PUSH rr` / `POP rr` | 4 / 3 | 栈操作 |
| `RST v` | 4 | 复位向量调用 |
| `HALT` / `DI` / `EI` | 1 | |
| `CB` 前缀（寄存器） | 2 | |
| `BIT n,(HL)` / `SET/RES n,(HL)` | 3 / 4 | 位操作要访存 |

> 注意：中断响应、`EI` 延迟、HALT bug 都会额外影响「下一条指令何时开始」，纯查表容易被这些边角打穿。

### 3.5 中断

| 中断 | 向量 | IF/IE 位 |
| --- | --- | --- |
| VBlank | **0x40** | bit 0 |
| STAT（LCD） | **0x48** | bit 1 |
| Timer | **0x50** | bit 2 |
| Serial | **0x58** | bit 3 |
| Joypad | **0x60** | bit 4 |

- **IME**（Interrupt Master Enable）：`EI` 置位、`DI` 清零，只能由软件改。
- 触发条件：`IME && (IE & IF & 0x1F) != 0`。
- 响应过程：清 IME、清对应 IF 位、**把 PC 压栈（2 字节）再跳到向量**，共 **5 个 M-cycle（20 T-cycle）**。
- **EI 延迟一条指令**：`EI` 执行后**下一条指令结束时**才真正生效（防止 `EI; RETI` 这种紧跟的竞争）；`DI` 立即生效。
- **HALT**：`IME=1` 时挂起直到有中断；`IME=0` 且 `(IE & IF)!=0` 时**不挂起**，并且触发著名的 **HALT bug**——PC 不前进，下一条指令的字节被读两次。模拟器要专门实现这个 quirk。
- **STOP**：进入极低功耗，通常用于切 double speed（CGB）或等待按键；实现上可当「暂停到下一次按键」。

### 3.6 时序模型：逐指令执行 + 按访问次数推进

真实 CPU 不是「一条指令 = 固定周期」，而是「每次总线访问占 1 个 M-cycle」。模拟器常见两种写法：

1. **查表法**：为每个 opcode 预先算好「总周期 + 每次内存访问」，执行时按顺序发访问、每次 `tick(4)`。
2. **简化法**：直接给每条指令一个**固定 M-cycle 数**（例如 `LD A,(HL)` = 2 M-cycle、`CALL` = 6 M-cycle），执行完一次性 `tick(cycles*4)`。

**实现模型建议**：CPU 只负责「执行一条指令、返回它消耗的 T-cycle 数」，由主循环把这个数交给 PPU/Timer/APU 去推进。这样 CPU 与其它芯片解耦，PPU 的 Mode 3 长度、DMA 抢占都能统一在时间轴上处理：

```text
while (true) {
  cycles = cpu.step()        // 返回本指令 T-cycle
  timer.tick(cycles)
  ppu.tick(cycles)            // 驱动扫描线状态机、可能触发 STAT/VBlank 中断
  apu.tick(cycles)            // 驱动帧序列器与采样
  dma.tick(cycles)            // OAM/HDMA 占用总线
}
```

---

## 4. PPU 模拟的关键点

### 4.1 扫描线状态机

PPU 把一帧 154 行逐行绘制，每行 456 dot，行内再分 Mode：

| Mode | 名称 | 长度（dot） | 说明 |
| --- | --- | --- | --- |
| **2** | OAM Scan | **80** | 扫描 OAM，挑出本行要画的精灵（最多 10 个） |
| **3** | Drawing | **约 172–289** | 真正的像素混合；受精灵数与窗口影响，长度可变（CGB 还会更长） |
| **0** | HBlank | 456 − Mode2 − Mode3（约 87–204） | 行末水平消隐，可访问 VRAM/OAM |
| **1** | VBlank | 行 144–153，共 **10 行 × 456 = 4560 dot** | 垂直消隐，整帧的「空闲期」，游戏多在此更新逻辑 |

- 行号寄存器 **LY**（0xFF44）从 0 走到 153，到 144 时进入 VBlank 并触发 VBlank 中断。
- **STAT 中断条件**：LY == LYC（0xFF45）时可触发；Mode 0/1/2 进入时也可各触发一次。STAT 寄存器 0xFF41 的低两位是当前 mode，bit 2 是 LYC 比较结果，bit 3–6 是四个中断源使能。
- DMG 有个 **STAT 阻塞 bug**：多个条件同时满足时中断可能被吞。追求高精度需要模拟。

### 4.2 LCDC（0xFF40）位定义

LCD 总开关与所有渲染开关都在一个寄存器里，逐位含义：

| 位 | 名称 | 含义 |
| --- | --- | --- |
| 7 | LCD/PPU enable | 0 时整块 LCD 关闭（画面空白、VRAM 可随意访问） |
| 6 | Window tile map | 0→0x9800，1→0x9C00 |
| 5 | Window enable | 1 才绘制窗口层 |
| 4 | BG & Window tile data | 0→0x8800（有符号索引），1→0x8000 |
| 3 | BG tile map | 0→0x9800，1→0x9C00 |
| 2 | OBJ size | 0→8×8，1→8×16 |
| 1 | OBJ enable | 1 才绘制精灵 |
| 0 | BG & Window enable/priority | DMG 上 0 时 BG 变白；CGB 上还影响 BG 优先级 |

> 常见初始化值 `0x91` = LCD 开 + BG tile data 用 0x8000 + BG 开 + OBJ 开，和跳过引导后的状态对应（§4.5）。

### 4.3 背景 / 窗口 / 精灵渲染与优先级

1. **背景（BG）**：由 `SCX/SCY`（0xFF43/0xFF42）滚动，tile map 选 0x9800 或 0x9C00，tile 数据区选 0x8000 或 0x8800（有符号索引）。
2. **窗口（Window）**：由 `WX/WY`（0xFF4A/0xFF4B）定位，覆盖在 BG 上；只有 `LCDC bit5` 开启且当前扫描线 ≥ WY 时生效。
3. **精灵（Sprite）**：8×8 或 **8×16**（`LCDC bit2`，此时 tile 索引的最低位被忽略）。属性字节给出 Y、X、tile、属性（DMG：bit4 调色板、bit5 X 翻转、bit6 Y 翻转、bit7 背景优先级；CGB 再加 VRAM bank 与 3 bit 调色板）。
4. **优先级规则**（关键且易错）：
   - 同一像素上，**BG 与精灵谁在上**由精灵属性 bit7（DMG 背景优先级）和 CGB 的 tile 属性决定。
   - 精灵之间：**X 坐标小的优先；X 相同则按 OAM 顺序（索引小的在上）**。
   - DMG 每行最多 10 个精灵，超出按 OAM 顺序截断。
   - BG tile 内部也有优先级位（CGB），会影响与精灵的叠放。

### 4.4 调色板

- **DMG**：`BGP`（0xFF47）、`OBP0`（0xFF48）、`OBP1`（0xFF49），每个 8 bit 里塞 4 个 2 bit 的灰度索引（00 白 → 11 黑）。改调色板会影响整屏，需按扫描线取样。
- **CGB**：用「索引 + 数据」双寄存器对访问调色板 RAM：
  - 背景：`BCPS`（0xFF68）选索引，`BCPD`（0xFF69）读/写；共 8 组 × 4 色 × 2 字节（RGB555）。
  - 精灵：`OCPS`（0xFF6A）/ `OCPD`（0xFF6B），结构相同。
  - 写入后需要「写索引自动递增」逻辑。
- **CGB VRAM bank**：`VBK`（0xFF4F）切 bank 0/1；bank 1 存 **tile 属性**（每 tile 1 字节：bit0–2 调色板、bit3 VRAM bank、bit5 X 翻转、bit6 Y 翻转、bit7 优先级）。

### 4.5 无引导 ROM 时怎么办

真机开机先跑一段 256 字节引导 ROM（含任天堂 logo 校验动画），结束后才跳到 0x0100。**模拟器通常直接跳过引导**：把 CPU 寄存器与关键 I/O 置成「引导结束」状态即可，例如：

- `PC = 0x0100`，`SP = 0xFFFE`，`A = 0x01`（DMG）或 `0x11`（CGB），F 的 Z/H/C 按要求设置；
- I/O：`LCDC=0x91`、`BGP=0xFC`、`NR52=0xF1`、`NR51=0xF3`、`NR50=0x77`，DIV、TIMA、IF、IE 清零等。

好处：不需要分发引导 ROM（法律上更干净），启动也更快；代价是「开机动画」这类效果看不到。

### 4.6 CGB 特有寄存器速查

DMG 程序在 CGB 上也能跑（CGB 默认按 DMG 兼容模式启动，除非卡片 0x0143 为 0xC0）。要做 CGB 支持，至少要认下面这些：

| 寄存器 | 地址 | 作用 |
| --- | --- | --- |
| KEY1 | 0xFF4D | bit7 读 = 当前是否 double speed，写 1 请求切换；bit0 = 切换准备（需配合 STOP） |
| VBK | 0xFF4F | 选 VRAM bank 0/1 |
| BCPS / BCPD | 0xFF68 / 0xFF69 | 背景调色板索引 / 数据 |
| OCPS / OCPD | 0xFF6A / 0xFF6B | 精灵调色板索引 / 数据 |
| HDMA1–5 | 0xFF51–0xFF55 | VRAM 高速 DMA（见 §5.3） |
| SVBK | 0xFF70 | 选 WRAM bank 1–7（写 0 视为 1）；bank 0 固定映射在 0xC000 |
| RP | 0xFF56 | 红外收发（极少游戏使用，可 stub） |

---

## 5. 定时器与 DMA

### 5.1 定时器（0xFF04–0xFF07）

| 寄存器 | 地址 | 说明 |
| --- | --- | --- |
| DIV | 0xFF04 | **一个 16 位自由运行计数器的高 8 位**，每 T-cycle +1；写 DIV 会清零整个 16 位计数器（不是只清零高字节） |
| TIMA | 0xFF05 | 定时器计数，溢出后重载 TMA |
| TMA | 0xFF06 | 重载值 |
| TAC | 0xFF07 | bit2 使能，bit1–0 选分频（4096 / 262144 / 65536 / 16384 Hz，对应计数器第 9/3/5/7 位） |

- **TIMA 递增**：所选分频位的下降沿让 TIMA +1。
- **溢出**：TIMA 从 0xFF 变 0x00 时触发 Timer 中断，并在**延迟若干 T-cycle 后**装入 TMA。DMG 上若在延迟窗口内写 TIMA 会取消重载——这是精度测试常考的点。

### 5.2 OAM DMA（0xFF46）

- 向 0xFF46 写一个源页地址（高字节），硬件把该页 160 字节复制到 OAM（0xFE00–0xFE9F）。
- 耗时约 **160 M-cycle（约 640 T-cycle）**，期间 CPU 只能访问 HRAM。
- 这是游戏每帧刷新精灵的标准做法；模拟器要在这段时间「冻结」普通内存访问。

### 5.3 CGB 的 HDMA / GDMA（0xFF51–0xFF55）

| 寄存器 | 地址 | 说明 |
| --- | --- | --- |
| HDMA1 | 0xFF51 | 源地址高字节 |
| HDMA2 | 0xFF52 | 源地址低字节（低 4 位为 0） |
| HDMA3 | 0xFF53 | 目标地址高字节（0x8000–0x9FF0） |
| HDMA4 | 0xFF54 | 目标地址低字节 |
| HDMA5 | 0xFF55 | bit7=0 立即 GDMA（一次拷完）；bit7=1 为 HBlank HDMA（每行 HBlank 拷 16 字节）；写 0xFF 可中止 HDMA |

- GDMA 拷贝期间 CPU 被阻塞；HDMA 只在 HBlank 动手，CPU 可继续跑。写 HDMA5 的 bit7 读回值表示「是否仍在进行」。

---

## 6. 卡带与 MBC 映射器

### 6.1 卡带头（0x0100–0x014F）

| 地址 | 内容 |
| --- | --- |
| 0x0100–0x0103 | 入口点（通常是 `NOP; JP 0x0150`） |
| 0x0104–0x0133 | 任天堂 logo（**受版权，禁止在仓库中附带**，模拟器不需要它即可运行） |
| 0x0134–0x0143 | 标题（0x013F–0x0142 在 CGB 下是制造商码） |
| **0x0143** | **CGB 标志**：0x80 = 兼容 CGB，0xC0 = 仅 CGB |
| 0x0144–0x0145 | 新授权商代码 |
| 0x0146 | SGB 标志 |
| **0x0147** | **卡带类型**：决定用哪种 MBC、有无 RAM/电池/RTC（如 0x00=ROM only、0x01–0x03=MBC1、0x05/0x06=MBC2、0x0F–0x13=MBC3、0x19–0x1E=MBC5） |
| **0x0148** | **ROM 大小**（2^(n+5) KB，如 0x00=32KB…） |
| **0x0149** | **RAM 大小**（0x00=无、0x02=8KB、0x03=32KB…） |
| 0x014A | 目的地代码 |
| 0x014B | 旧授权商代码 |
| 0x014C | 版本号 |
| **0x014D** | **头校验和**：`x=0; for i in 0x0134..0x014C: x = x - byte - 1` |
| 0x014E–0x014F | 全局校验和（所有字节之和的高/低 16 位） |

### 6.2 主要 MBC

| MBC | ROM bank 选择 | RAM bank / 特性 |
| --- | --- | --- |
| **MBC1** | 0x2000–0x3FFF 写低 5 位（0→1）；0x4000–0x5FFF 写高 2 位 | 0x0000–0x1FFF 写 0x0A 使能 RAM；0x6000–0x7FFF 切 mode：mode0 时高 2 位做 ROM bank 扩展（大 ROM），mode1 时做 RAM bank |
| **MBC2** | 0x0000–0x3FFF：地址 bit8=0 → RAM 使能；bit8=1 → ROM bank（低 4 位） | **内置 512×4 bit RAM**（不可外部扩展），无 battery 也能存档 |
| **MBC3** | 0x2000–0x3FFF 写 7 位 ROM bank | 0x4000–0x5FFF 选 RAM bank 0–3 或 RTC 寄存器 0x08–0x0C；**0x6000–0x7FFF 写 0 再写 1 锁存 RTC**；0x0000–0x1FFF 使能 RAM/RTC |
| **MBC5** | 0x2000–0x2FFF 低 8 位；0x3000–0x3FFF 第 9 位（**支持 512 个 bank**） | 0x4000–0x5FFF 选 RAM bank；bit3 在 rumble 卡上是**马达开关**；无 RTC |

### 6.3 存档

- **电池存档（.sav）**：带电池的卡把外部 RAM 内容掉电保留。模拟器退出时把 RAM 数组按原样落盘，下次启动再读回。文件大小由 0x0149 的 RAM 大小决定（常见 8 KB / 32 KB）。
- **RTC 存档**：MBC3 的实时时钟（时/分/秒、日计数、halt 位）需要单独存一份「上次时间戳 + 计数器」，启动时按真实时间差补算；否则会出现「时间静止」或「时间暴走」。
- 浏览器里通常把这两者一起塞进 **IndexedDB**，而不是每次让用户下载文件。

---

## 7. 音频模拟的关键点

### 7.1 四个通道与寄存器

| 通道 | 类型 | 主要寄存器 |
| --- | --- | --- |
| ch1 | 方波 + **sweep** | NR10（0xFF10）扫频、NR11 占空比/长度、NR12 包络、NR13/14 频率 |
| ch2 | 方波 | NR21–NR24（无 sweep） |
| ch3 | **波表** | NR30（0xFF1A）DAC 使能、NR31 长度、NR32 音量、NR33/34 频率；波形在 **0xFF30–0xFF3F（32 个 4-bit 样本）** |
| ch4 | **噪声** | NR41 长度、NR42 包络、NR43 多项式（时钟移位 + 分频，决定音色）、NR44 控制 |
| 全局 | — | **NR50**（0xFF24）主音量与左右声道、**NR51**（0xFF25）各通道左右声像、**NR52**（0xFF26）总开关与通道状态 |

**NR52 位定义**（0xFF26）：bit7 = 总开关（写 0 会清空所有 APU 寄存器），bit0–3 = 各通道当前是否在发声（只读）。**NR51** 每 4 bit 一组，bit0–3 是左声道各通道使能、bit4–7 是右声道；**NR50** 高 4 位/低 4 位分别是左/右主音量（0–7）。

**触发与 DAC**：写 NRx4 的 bit7 会触发（restart）通道——重装长度计数器、重置包络与频率。DMG 上若通道的 DAC 关闭（如 NR12 的高 5 位为 0），通道立即静音，这个「DAC 开关」常被漏实现。

### 7.2 帧序列器（Frame Sequencer）

- 频率 **512 Hz** = 4194304 / 8192，即**每 8192 个 T-cycle 走一步**，8 步一循环（每步约 1.95 ms）。
- 步进职责：**步 0/2/4/6** 处理长度计数器（length），**步 7** 处理包络（envelope），**步 2/6** 处理 ch1 的 sweep。

### 7.3 波形细节

- **占空比（duty）**：模式 0/1/2/3 对应 12.5% / 25% / 50% / 75% 的方波。
- **波表 RAM**：32 个 4-bit 样本，回放时按频率推进指针；音量由 NR32 的 2 bit 选择（0/25%/50%/100%）。
- **噪声 LFSR**：15 位线性反馈移位寄存器（7 位「metallic」模式用于特殊音色）；NR43 的时钟移位决定噪声「粗细」。

### 7.4 采样输出

- 通道内部以 4.19 MHz 级别的时钟运行，但音频设备要 **约 48 kHz**。
- 4194304 / 48000 ≈ **87.4**，所以**每约 87 个 T-cycle 取一个样本**是最简单可靠的做法（也可用 44100 Hz，约 95 T-cycle/样本）。
- 浏览器两种输出方案：

| 方案 | 状态 | 说明 |
| --- | --- | --- |
| **AudioWorklet** | **推荐** | 在音频线程跑自定义处理器，主线程把样本写进 **环形缓冲（ring buffer）**，延迟低、无卡顿；需处理 underrun/overrun |
| **ScriptProcessorNode** | **已废弃** | 在主线程回调里填样本，简单但易受 GC/主线程卡顿影响，现代浏览器已不推荐 |

---

## 8. 浏览器端的两种实现路线

### 路线 A：纯 JavaScript / TypeScript 重写核心

- **优点**：无构建、无外部依赖、代码可读性最好，便于教学与逐模块调试；GB 的算力需求低，JS 跑 60 fps 绰绰有余（CPU 只需约 4.19 M 指令节拍/秒）。
- **缺点**：位运算密集处（PPU 逐像素混合、APU 逐样本）性能不如原生；大 ROM 时 JIT 可能抖动。

### 路线 B：C / AssemblyScript 核心 → WebAssembly

- **优点**：性能更好、数值行为更接近原生；可直接复用成熟核心（但许可证要注意，见第 9、10 节）。
- **缺点**：多一层构建链（Emscripten / asc），调试与阅读成本高；与 JS 的边界（内存、指针）要小心封装。

### 浏览器侧还需要的基础设施

**Joypad 寄存器（0xFF00）**：高 4 位是「方向键/按键」两组的选择位（写 0 选中），低 4 位是按键状态（0 = 按下）。读之前要先写选择位，再读低 4 位——因为同一时刻只能读一组。

| 选择位 | bit0 | bit1 | bit2 | bit3 |
| --- | --- | --- | --- | --- |
| bit4=0（方向） | 右 | 左 | 上 | 下 |
| bit5=0（按键） | A | B | Select | Start |

按下任何键还会置 IF 的 bit4（Joypad 中断），这是唤醒 STOP 的常见途径。

| 能力 | 做法 |
| --- | --- |
| 帧循环 | `requestAnimationFrame` 驱动，每帧跑满 70224 T-cycle；用累加器防止掉帧漂移 |
| 画面 | Canvas 2D 的 `ImageData` **逐像素写**（160×144 放大到目标尺寸），CSS 加 `image-rendering: pixelated` 保持硬边 |
| 输入 | 键盘 + **Gamepad API**（`navigator.getGamepads()`），映射到 8 个按键 + 方向键，用位掩码写 0xFF00 |
| 存档 | **IndexedDB** 存电池 RAM 与 save state（序列化全部寄存器/内存/PPU 状态） |

> 建议默认走 **A**（可读、可控、方便本项目教学定位），在性能瓶颈出现后再把 PPU/APU 热路径迁到 WASM。

---

## 9. GitHub 现有项目对比

以下数据为**截至 2026-11** 的公开信息，Star 数为约数，仅供选型参考。

| 项目 | 语言 | 许可证 | Star 数 | 特点 |
| --- | --- | --- | --- | --- |
| [mgba-emu/mgba](https://github.com/mgba-emu/mgba) | C | MPL-2.0 | 约 7600 | GBA/GB/GBC 高精度模拟器，桌面与 libretro 核心 |
| [EmulatorJS/EmulatorJS](https://github.com/EmulatorJS/EmulatorJS) | JavaScript | GPL-3.0 | 约 4370 | 基于 RetroArch WASM 核心的网页前端，支持 GB/GBC 等，**需自备 ROM** |
| [binji/binjgb](https://github.com/binji/binjgb) | C | MIT | 约 616 | C 写的 GB 模拟器，可经 Emscripten 跑在浏览器，含测试 ROM 与调试器 |
| [torch2424/wasmboy](https://github.com/torch2424/wasmboy) | AssemblyScript / WebAssembly | GPL-3.0 | 约 1500 | 面向 Web 的 GB/GBC 模拟库，配套 PWA 前端 vaporBoy |
| [taisel/GameBoy-Online](https://github.com/taisel/GameBoy-Online) | JavaScript | 无许可证文件 | 约 628 | 老牌纯 JS GBC 模拟器，可直接在网页运行 |
| [ardean/jsGBC](https://github.com/ardean/jsGBC) | JavaScript | MIT | 约 63 | 纯 JS GBC 模拟器，含 Gamepad 支持 |
| [rdad772/jsmoo](https://github.com/rdad772/jsmoo) | JavaScript | MIT | 约 87 | 多机种纯 JS 模拟器，含 GB |
| [Baekalfen/PyBoy](https://github.com/Baekalfen/PyBoy) | Python / Cython | 自定义许可证 | 约 5200 | Python 写的高层 API 模拟器，常用于 AI/研究 |
| [HFO4/gameboy.live](https://github.com/HFO4/gameboy.live) | Go | MIT | 约 4900 | 终端里跑 GB，支持「云游戏」串流 |
| [LiorHalphon/SameBoy](https://github.com/LiorHalphon/SameBoy) | C | 见仓库许可证 | — | 高精度 GB/GBC 模拟器，常被当作准确性基准 |
| [gbdev/awesome-gbdev](https://github.com/gbdev/awesome-gbdev) | 文档 / 资源列表 | — | — | 汇集 GB 开发工具、文档、开源测试 ROM |

**结论**：如果目标是「网页里可玩、自主可控、不带 ROM」，**纯 JS 自研核心**与**WASM 复用成熟核心**是两条现实路线。前者便于教学与定制，后者最省事但**受许可证约束**——GPL 项目（如 EmulatorJS、wasmboy）具有传染性，会要求你的分发物也以 GPL 开放；mgba 是 MPL-2.0（弱传染，仅改动过的文件需开源），binjgb 是 MIT（最宽松）。

---

## 10. 法律与合规（重要）

- **模拟器本身合法**：多国判例支持「为实现兼容而反向工程」的合法性（如 *Sony v. Connectix*、*Sega v. Accolade*）。写出一个能跑 Game Boy 程序的模拟器，不侵犯硬件设计的表达性权利。
- **但 ROM 与引导 ROM 受版权保护**：
  - **不要在仓库中附带任何 ROM**（含商业游戏、共享版、改版）。
  - **不要提供盗版 ROM 下载链接**或帮助获取的脚本。
  - **引导 ROM 可以跳过**：直接把 CPU/寄存器置为「引导后状态」（见 §4.5）；也可以让玩家使用**自己合法提取**的引导 ROM。
- **推荐只分发自制 / 开源 homebrew 或公开测试 ROM** 用于验证正确性，例如：
  - blargg 的测试 ROM（CPU/PPU/APU 系列）；
  - [mooneye-test-suite](https://github.com/Gekkio/mooneye-test-suite)（时序与边界条件）；
  - dmg-acid2 / cgb-acid2（PPU 渲染一致性）。
- **不要使用任天堂商标与官方素材**：不要用官方 logo、包装图、字体；页面/文案用「**Game Boy 风格**」这类描述即可，避免暗示官方授权。

> 一句话：**模拟器可以写，ROM 不能带；引导 ROM 可跳过，测试用开源 ROM。**

---

## 11. 参考资料链接

- [Pan Docs](https://gbdev.io/pandocs/) —— 最权威的 Game Boy 硬件文档，本文时序数字的主要依据。
- [gbdev 社区](https://gbdev.io/) —— 工具、文档、测试 ROM 的入口。
- [awesome-gbdev](https://github.com/gbdev/awesome-gbdev) —— 资源与项目索引。
- [binjgb](https://github.com/binji/binjgb) —— 可读的 C 实现，适合对照阅读。
- [EmulatorJS](https://emulatorjs.org) —— 浏览器端 WASM 模拟器前端示例。
- [旧 wiki](https://gbdev.gg8.se/wiki/) —— 部分历史文档（内容较旧，谨慎参考）。

---

## 12. 本文档如何对应本仓库代码

本仓库的目标是「网页里可玩、自主可控、不带 ROM」的 Game Boy 模拟器。按上面的原理，实现划分为以下模块（括号里是 `src/gb/` 下的真实文件）：

| 模块 | 职责 | 对应章节 |
| --- | --- | --- |
| `cpu.js` | SM83 指令解码/执行、寄存器与标志、中断与 HALT bug、按访问推进 M-cycle | §3 |
| `bus.js` | 内存分段路由、Echo 镜像、I/O 分派、OAM DMA、CGB 双速与 HDMA | §2、§5、§8 |
| `cart.js` | 卡带头解析、MBC1/2/3/5、RTC、`.sav` 数据 | §6 |
| `ppu.js` | 扫描线状态机、BG/Window/Sprite 渲染与优先级、DMG/CGB 调色板 | §4 |
| `apu.js` | 4 通道、帧序列器、LFSR/波表、按采样率输出并做 DC 阻断 | §7 |
| `timer.js` / `joypad.js` | DIV/TIMA/TMA/TAC 边沿检测；P1 组选择与 Joypad 中断 | §5.1、§8 |
| `gb.js` | 整机装配、帧循环、全状态序列化、电池 RAM 导入导出 | §6.3、§8 |
| `ui/app.js` 等 | Canvas `ImageData` 绘制、`image-rendering: pixelated`、`requestAnimationFrame`、IndexedDB、AudioWorklet；界面用 MDUI（Material Design 3 Web Components）搭建 | §8 |

**设计约束：仓库不含 ROM。** 运行时由用户提供合法 ROM；代码与文档中不出现任何受版权保护的 ROM 数据、任天堂 logo 字节序列或盗版链接。测试所用的公开测试 ROM 由脚本按需下载到 `test-roms/`（已被 `.gitignore` 忽略），不随仓库分发。这一约束同时是法律要求与工程边界——它决定了引导流程走「跳过引导」路径（§4.5），也决定了测试策略以开源测试 ROM 为准（§10）。

### 实现顺序（均已完成并通过验证）

1. **内存总线 + 卡带头解析**：`bus.js` + `cart.js`，先让 32 KB 无 MBC 的自制 ROM 跑通。
2. **CPU 骨架**：全部 8 位指令 + CB 前缀 → blargg `cpu_instrs` **全部 11 项通过**。
3. **中断 + 定时器 + 时序**：修好条件 RET 未执行分支的周期数后，`instr_timing` 与 `mem_timing` **Passed**。
4. **PPU**：Mode 2/3/0/1 状态机 + BG → 窗口、精灵、优先级、CGB 调色板；用自写 ROM 与测试 ROM 的画面逐一核对。
5. **APU**：帧序列器 + 4 通道 + 重采样；自测校验采样能量与通道状态（未跑 `dmg_sound`，见 README 的已知限制）。
6. **MBC + 存档 + UI**：`.sav`/RTC 落 IndexedDB，键盘/触屏/Gamepad，AudioWorklet 输出，无头 Chrome 端到端验证。

每一步都以公开测试 ROM 或自制 ROM 的「红灯/绿灯」判定，避免多个模块的 bug 互相掩盖。
