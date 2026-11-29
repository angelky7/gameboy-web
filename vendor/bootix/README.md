# bootix（开源 boot ROM）

`src/gb/bootix-data.js` 里嵌入的 boot ROM 字节来自 **bootix**——一个干净室（clean-room）实现的 Game Boy 引导 ROM 替代品。

- 上游：<https://github.com/ISSOtm/bootix>
- 下载镜像：<https://github.com/Abdess/retrobios>（`bios/Nintendo/Game Boy/dmg_bootix.bin`、`mgb_bootix.bin`）
- 许可证：**MIT**（见 [LICENSE](LICENSE)）

bootix **不包含任何任天堂引导 ROM 的代码或数据**，它是按公开文档独立实现的，执行同样的上电流程（初始化寄存器、滚动 logo、校验卡带头、跳转到 0x0100）。

## 为什么要内置它

原版引导 ROM 受版权保护，不能分发。有了 bootix，本项目可以：

- 默认就能显示**开机动画**，而不用让玩家自己找 boot ROM；
- 保持“仓库零版权内容”的原则；
- 让玩家仍然可以选择载入自己的 boot ROM（DMG 256 字节 / CGB 2304 字节）。

## 两个变体

| 变量 | 型号 | 交接时 A |
|---|---|---|
| `BOOTIX_DMG` | DMG（初代） | `0x01` |
| `BOOTIX_MGB` | MGB（Pocket） | `0xFF` |

选择哪个由「设置 → 显示 → 硬件型号」决定。CGB / SGB 需要各自的引导 ROM，bootix 没有对应版本。

## 重新生成

```bash
node tools/embed-bootix.mjs --dmg build/bootroms/dmg_bootix.bin \
                           --mgb build/bootroms/mgb_bootix.bin
```

## 实测

`node tools/bootrom-real.mjs` 会用真实 boot ROM 跑一致性测试（需要自备文件）；bootix 的验证在 `node tools/bootrom-test.mjs` 与浏览器实测中覆盖。
