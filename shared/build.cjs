const fs=require('node:fs'),read=f=>fs.readFileSync(__dirname+'/'+f,'utf8');
const js='\n"use strict";\n/* LightScope · SPDX-License-Identifier: GPL-3.0-only\n'+read('../LICENSE')+'\n*/\n/*'+read('Lucide-LICENSE.txt')+'*/\nconst glyph='+read('icons.json')+';\n'+['compute','main','tools'].map(f=>read(f+'.js')).join('\n');
new Function(js);
const html=read('index.tpl').replace('/*CSS*/',()=>read('style.css')).replace('/*JS*/',()=>js);
fs.writeFileSync(__dirname+'/../LightScope-Web.html',html);
console.log('LightScope Web',Buffer.byteLength(html),'bytes');
