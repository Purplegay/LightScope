# LightScope

LightScope 是一款离线摄影分析工具。沿脸颊、鼻侧或背景拉一条线，查看两端明暗差、亮度过渡、沿线颜色和局部反转。也可以用曝光伪色、RGB 直方图和点曲线研究参考片，导出曲线、蒙版与布光示意图。

## 快速体验

从项目根目录运行 `node shared/build.cjs`，然后用浏览器打开 `LightScope-Web.html`。构建使用 Node.js 内置模块，已用 Node.js 24 验证。无需安装 npm 包或启动服务器。首次打开会显示程序生成的静物示例。

- 在「过渡」拖动 A、B 或重新划线。拖动亮度剖面查看对应位置。测光值以解码后的图像为准，不能直接推断现场照度。
- 在「曲线」选择双倒 S 或读取全局 RGB 点曲线。可导出 XMP、ACV。候选误差只比较分布形状，无法确认原作者如何调色。VisionLOG 预览是本地近似。
- 在「组照」选择参考组，再导入待调照片。照片和设置仅在当前页面中保留，关闭前请导出需要的结果。
- 使用桌面滚轮缩放、空格拖动或手机双指操作。按住眼睛图标查看原片。点击当前缩略图可切换照片。

## Windows 构建与自检

使用 Windows x64、PowerShell 7、Node.js 24 和 .NET 10 SDK。桌面程序运行需要 .NET 10 Desktop Runtime。

```powershell
./build.ps1
./build.ps1 -Legacy -Test
```

第一条构建网页和 Windows 入口。第二条额外构建经典版并执行无窗口测试。浏览器测试需要 Chrome，非默认路径可设置环境变量 `CHROME_PATH` 指向可执行文件。测试自行生成灰阶和偏色 PNG，结果写到 `artifacts/test-*/`。只验证网页可运行 `node shared/verify.cjs`，先构建 HTML。请使用空的测试输出目录。

| 位置 | 用途 |
|---|---|
| `shared/` | 网页 UI、分析算法、文件导出与浏览器测试 |
| `desktop/` | Windows 入口、可选的局域网页面分享、二维码 |
| `src/` | 独立的经典 WPF 工作室，含面部三点测光、多灯模拟、PS 脚本打包和命令行工具 |
| `artifacts/desktop/` | 打开 `LightScope.exe` 使用共享前端，打开 `手机连接.exe` 启动局域网分享 |
| `artifacts/legacy/` | 使用 `-Legacy` 构建的经典版 |

手机分享使用 HTTP，只在可信局域网内开启。选择电脑的局域网网卡，用手机浏览器扫码打开。服务提供 HTML，照片在打开页面的设备上处理，不会同步照片或编辑状态。关闭手机连接窗口即可停止分享。

## 精度与格式

共享版使用浏览器可解码的图像。工作图采用每通道 8 位 sRGB，线性亮度使用 32 位浮点计算。窗口宽度不超过 840 像素时分析图长边上限为 1440，其余为 2048。导出 PNG 和距离读数以分析图为准。高位深原片请保留原文件，在原编辑器检查导入曲线的结果。

## 许可

LightScope 自有代码按 GNU GPL 第 3 版发布（SPDX `GPL-3.0-only`），见 [LICENSE](LICENSE)。

图标为基于 @iconify-json/lucide 1.2.20 的矢量路径，保留 Lucide 的 ISC 和部分 Feather 图标的 MIT 声明，见 [图标许可](shared/Lucide-LICENSE.txt)。经典版优先使用系统图像解码器。若本机 Git for Windows 提供 SkiaSharp，构建时可启用可选的本机 WebP 解码回退，仓库不包含其二进制文件。
