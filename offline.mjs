// Pack this project's named modules, fonts and images into a double-clickable local copy.
// The Pages version always uses the original modules and only requests the selected car.
import {readFileSync,writeFileSync,mkdirSync} from 'node:fs'
const read=(file,encoding='utf8')=>readFileSync(new URL(file,import.meta.url),encoding)
const data=(file,type)=>'data:'+type+';base64,'+read(file,null).toString('base64')
const content={
  'assets/golos.woff2':data('assets/golos.woff2','font/woff2'),
  'assets/russo.woff2':data('assets/russo.woff2','font/woff2'),
  'assets/club.webp':data('assets/club.webp','image/webp'),
  'assets/v.svg':data('assets/v.svg','image/svg+xml')
}
let html=read('index.html')
  .replace(/<link rel="(?:module)?preload".*?>/g,'')
  .replace(/<link rel="stylesheet" href="([^"]+)">/g,(_,file)=>'<style>'+read(file)+'</style>')
  .replace('src="assets/ldrc.webp"','')
const images={ldrc:data('assets/ldrc.webp','image/webp'),wltoys:data('assets/wltoys.webp','image/webp')}
let code='const embedded='+JSON.stringify(images)+';const modules={};\n'
for(const name of ['laps','tracks','recorded','icons','hid','inputs','serial','battery','pilot','sight','net','online','pilotname','lobby','sound','dynamics','impacts','sim','motion','hall','club','effects','render','kit','workshop','fallback','main']){
  const src=read(name+'.js')
  const names=[...src.matchAll(/^export (?:function|class|const) (\w+)/gm)].map(m=>m[1])
  const body=src.replace(/^export /gm,'')
    .replace(/^import (\{.*?\}) from '\.\/(\w+)\.js'/gm,'const $1=modules.$2;')
    .replace("await import('./workshop.js')","modules.workshop")
    .replace("await import('./fallback.js')",'modules.fallback')
    .replace("'assets/'+opt.model+'.webp'",'embedded[opt.model]')
  code+='modules.'+name+'=(()=>{\n'+body+'\nreturn {'+names.join(',')+'}})();\n'
}
html=html.replace('<script type="module" src="main.js"></script>',()=>'<script type="module">'+code+'</script>')
for(const [path,uri] of Object.entries(content))html=html.replaceAll(path,uri)
const ofl=['golostext','russoone'].map(f=>read('assets/'+f+'-license.txt')).join('\n')
html=html.replace('</body>',()=>'<script type="text/plain" id="font-licenses">'+ofl+'</script></body>')
mkdirSync(new URL('offline/',import.meta.url),{recursive:true})
writeFileSync(new URL('offline/Вираж.html',import.meta.url),html)
console.log('offline/Вираж.html',Buffer.byteLength(html),'байт')
