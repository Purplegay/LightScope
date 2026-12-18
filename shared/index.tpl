<!doctype html>
<html lang="zh-CN"><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1,viewport-fit=cover">
<meta name="theme-color" content="#0a0f1b"><title>LightScope · 光影工作室</title>
<style>/*CSS*/</style></head>
<body>
<header>
<div class="brand">
 <svg class="orb" viewBox="-22 -22 44 44" aria-hidden="true">
  <defs>
   <linearGradient id="blade" x1="0" y1="0" x2=".8" y2="1"><stop stop-color="#e1ffff"/><stop offset=".44" stop-color="#45eafa"/><stop offset="1" stop-color="#5675fb"/></linearGradient>
   <linearGradient id="spectrumLine"><stop stop-color="#55f7ed"/><stop offset=".45" stop-color="#72bcff"/><stop offset="1" stop-color="#b397ff"/></linearGradient>
   <path id="iris" d="M-17.5-7C-14-15-7-19 2-18.5L11-4 6.3-1-1-11C-5-15-12-12-17.5-7Z"/>
  </defs>
  <g fill="url(#blade)"><use href="#iris"/><use href="#iris" transform="rotate(60)"/><use href="#iris" transform="rotate(120)"/><use href="#iris" transform="rotate(180)"/><use href="#iris" transform="rotate(240)"/><use href="#iris" transform="rotate(300)"/></g>
 </svg><span>Light<span>Scope</span></span>
</div>
<div class="file"><i data-i="image"></i><span id="filename"></span></div>
<div id="beam" aria-hidden="true"></div><div class="status"><em></em>本地处理</div>
<button id="motion" aria-label="流光动效" aria-pressed="false" title="流光动效">
 <svg viewBox="0 0 24 24" aria-hidden="true"><g fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round"><path d="M3 10v4"/><path d="M7.5 6v12"/><path d="M12 3v18"/><path d="M16.5 7v10"/><path d="M21 10v4"/></g></svg>
</button>
<button id="save"><i data-i="download"></i>导出</button>
<button class="main" id="open"><i data-i="image-plus"></i><span>导入<span class="wide">照片</span></span></button></header>
<nav aria-label="工作区"><div id="slider"></div></nav>
<main><section id="studio">
<div class="bar"><div id="modes" class="seg"></div><div class="end"></div>
<button id="peek" title="按住查看无标记原片" aria-label="按住查看无标记原片"><i data-i="eye"></i></button><button id="roi" title="拖出分析范围" aria-label="分析选区"><i data-i="scan"></i><span>选区</span></button>
<button id="full" aria-label="专注看图" title="专注看图"><i data-i="maximize"></i></button></div>
<div id="stage"><div id="frame"><canvas id="raw"></canvas><canvas id="display"></canvas><svg id="overlay"></svg></div></div>
<div class="meta"><button id="precision" title="查看色彩与分析精度"><span class="spectrum"></span>8 位 · sRGB <span class="chev">⌄</span></button>
<span id="dims"></span><div class="end"></div><span id="hint"></span></div>
<div id="strip"><div id="tray"></div>
<button id="levels" title="输入图亮度分布 · 打开曝光分区"></button>
<div class="scale"><button id="smaller" aria-label="缩小"><i data-i="minus"></i></button><button id="fit" title="恢复适应窗口">适应</button><button id="larger" aria-label="放大"><i data-i="plus"></i></button></div></div>
</section><aside><button aria-label="拖动调整照片大小" id="grab"></button><div id="sheet"></div></aside></main>
<input type="file" id="files" accept="image/*" multiple hidden><input type="file" id="ref" accept="image/*" multiple hidden><input type="file" id="xmp" accept=".xmp,.xml" hidden>
<dialog id="gallery"><form method="dialog"><h2>切换照片</h2><button aria-label="关闭">×</button></form><div id="thumbnails"></div></dialog>
<dialog id="details"><form method="dialog"><h2>色彩与精度</h2><button aria-label="关闭">×</button></form>
<div id="detailsBody"></div></dialog>
<dialog id="exportBox"><form method="dialog"><h2>导出到设备</h2><button aria-label="关闭">×</button></form><div id="downloads"></div></dialog>
<div id="note" role="status"></div>
<script>/*JS*/</script></body></html>
