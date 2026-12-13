import {mkdir,writeFile,copyFile,readdir} from 'node:fs/promises'
import * as glyphs from 'lucide'
import {dirname} from 'node:path'

const files=new Map()
async function copy(src,to=src){
 await mkdir(dirname('dist/'+to),{recursive:true})
 await copyFile(src,'dist/'+to)
 files.set('/'+to,'dist/'+to)
}
const icons=`AudioLines MoveVertical Waves Wind Box NotebookText FolderOpen Save Download Slice
 Layers Minimize Maximize Plus Minus Scan Rotate3D Crosshair Palette Grid2X2 Check Eye EyeOff
 Route Cuboid Weight Clock3 Undo2 WandSparkles FilePlus2 ChevronRight Component Disc3 Music2
 SlidersHorizontal Square Play ListMusic Volume2 VolumeX ChevronDown Activity ChartLine Radio
 Info NotebookPen Lock Mic Pencil FileAudio Settings2 Target RefreshCw CircleDot Hand Redo2
 TriangleAlert Printer CircleHelp Move Scaling X Pause FlipVertical2 RotateCcw PanelsLeftRight MousePointer2 Move3D RotateCw ArrowUpDown`.split(/\s+/)
await mkdir('dist',{recursive:true})
const sprite=[...new Set(icons)].filter(k=>glyphs[k]).map(k=>{
 const paths=glyphs[k][2].map(([tag,attr])=>'<'+tag+' '+Object.entries(attr).map(([name,value])=>name+'="'+value+'"').join(' ')+'/>').join('')
 return '<symbol id="'+k+'" viewBox="0 0 24 24">'+paths+'</symbol>'
}).join('')
await writeFile('dist/icons.svg','<svg xmlns="http://www.w3.org/2000/svg">'+sprite+'</svg>')
files.set('/icons.svg','dist/icons.svg')
await copy('core/LICENSE','core-LICENSE.txt')
for(const [folder,extension] of [['src','.js'],['examples','.json']]){
 for(const name of (await readdir('core/'+folder)).sort()){
  if(name.endsWith(extension))await copy('core/'+folder+'/'+name)
 }
}
for(const name of await readdir('ui')) if(/\.(css|js|html|svg)$/.test(name)) await copy('ui/'+name,name)
for(const part of ['module','core']) await copy('node_modules/three/build/three.'+part+'.min.js','three.'+part+'.min.js')
for(const lang of ['latin','cyrillic']) await copy('node_modules/@fontsource-variable/inter/files/inter-'+lang+'-wght-normal.woff2',lang+'.woff2')
for(const pkg of ['lucide','three','@fontsource-variable/inter'])await copy('node_modules/'+pkg+'/LICENSE',pkg.split('/').pop()+'-LICENSE.txt')
export {files}
console.log('Build complete · '+files.size+' files')
