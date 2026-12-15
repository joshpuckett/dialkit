// Browser fixtures exercise the published framework entries, including Svelte's packaged imports.
import { build } from 'esbuild';
import { solidPlugin } from 'esbuild-plugin-solid';
import { compile, compileModule } from 'svelte/compiler';
import { copyFile, mkdir, readFile, writeFile } from 'node:fs/promises';
import { resolve } from 'node:path';
const out = resolve(process.env.DIALKIT_FIXTURE_DIR || '.toolbar-fixtures', 'control-fixtures');
await mkdir(out, { recursive: true });
await copyFile('dist/styles.css', resolve(out, 'styles.css'));
const photos = ['coral', 'blue', 'gold', 'teal'].map((fill, index) => ({
  value: 'data:image/svg+xml,' + encodeURIComponent(`<svg xmlns="http://www.w3.org/2000/svg" width="32" height="32"><rect width="32" height="32" fill="${fill}"/></svg>`),
  label: 'Photo 0' + (index + 1),
}));
const baseConfig = JSON.stringify({ transition: { type: 'easing', duration: 0.5, ease: [0.25, -0.6, 0.6, 1.6] }, run: { type: 'action' }, emptyChoice: { type: 'select', options: [] }, position: { type: 'pad', x: [0.25, -1, 1, 0.01], y: [-0.5, -1, 1, 0.01] }, cover: { type: 'image', options: photos }, uploadOnly: { type: 'image' }, accent: 'oklch(0.65 0.18 285 / 0.6)', choices: { type: 'select', options: Array.from({ length: 40 }, (_, i) => `Option ${i + 1}`) }, radius: [12, 0, 32], precise: [0.25, 0.05, 1.05, 0.1], title: { type: 'text', default: 'Example' }, notes: { type: 'text', default: 'Saved note.\nContinue here.', placeholder: 'Add some notes…' }, Details: { _collapsed: true, enabled: true, caption: { type: 'text', default: 'Example' }, firstAction: { type: 'action' }, secondAction: { type: 'action' } } });
// Add enough rows to exercise sticky headers and the handoff between panels.
const scrollConfig = `Object.fromEntries(Array.from({length:32},(_,i)=>['Test slider '+(i+1),[50,0,100]]))`;
const valueConfig = `{
  fade: {type:'range',default:[20,80]}, tilt:{type:'angle'}, size:{type:'vector',default:[1,1],linked:true},
  fill:'linear-gradient(90deg, #2b3a67, #ffcf8b)', travel:{type:'progress'}, pattern:{type:'seed'}, count:{type:'stepper'},
  origin:{type:'anchor'}, meter:{type:'monitor',read:()=>60},
  'motion.v3':{
    jump:{type:'path',canvas:'#jump-area',width:540,height:268},
    route:{type:'path',default:'M 16 102 C 100 102 157 30 254 30'},
    'offset.xyz':{type:'vector',default:[0,3,6],step:3},turn:{type:'angle',step:7},
    inset:{type:'vector',default:[1,2,3,4],labels:['T','R','B','L'],step:1},
    sequence:{type:'seed',default:Number.MAX_SAFE_INTEGER-1,max:Number.MAX_SAFE_INTEGER}
  }
}`;
const config = `({...(new URLSearchParams(location.search).has('values') ? ${valueConfig} : {}), ...${baseConfig}, ...(new URLSearchParams(location.search).has('scroll') ? ${scrollConfig} : {})})`;
const sources = {
  lit: `import {LitElement,html} from 'lit'; import {DialKitController,createDialRoot} from 'dialkit/lit';
    class Fixture extends LitElement {
      kit=new DialKitController(this,'Lit',${config},{id:'fixture',defaultCollapsed:true});
      createRenderRoot(){return this}
      render(){return html\`<button @click=\${()=>this.kit.setOpen(true)}>Open panel</button>
        <button @click=\${()=>this.kit.resetValues()}>Reset values</button>
        <output aria-label="Values">\${JSON.stringify(this.kit.values)}</output>\`}
    }
    customElements.define('lit-fixture',Fixture);
    document.getElementById('app').append(document.createElement('lit-fixture'));
    createDialRoot({theme:'dark'});`,
  vanilla: `import {createDialKit,createDialRoot} from 'dialkit/vanilla';
    const kit=createDialKit('Vanilla',${config},{id:'fixture',defaultCollapsed:true,onAction:action=>{document.querySelector('[data-action]').textContent=action},shortcuts:{radius:{key:'r'}}});
    const app=document.getElementById('app');
    for(const [label,action] of [['Open panel',()=>kit.setOpen(true)],['Close panel',()=>kit.setOpen(false)],['Reset values',()=>kit.resetValues()]]){const button=document.createElement('button');button.textContent=label;button.onclick=action;app.append(button);}
    const output=document.createElement('output');output.setAttribute('aria-label','Values');app.append(output);
    const img=document.createElement('img');img.alt='Selected cover';img.width=180;app.append(img);
    kit.subscribe(values=>{output.textContent=JSON.stringify(values);img.src=values.cover;});
    createDialRoot({target:app,theme:'dark',position:new URLSearchParams(location.search).get('position')||'bottom-right',mode:new URLSearchParams(location.search).has('inline')?'inline':'popover'});`,
  react: `import React from 'react'; import {createRoot} from 'react-dom/client'; import {DialRoot, useDialKitController} from 'dialkit';
    function App(){const kit=useDialKitController('React',${config},{id:'fixture',defaultCollapsed:true,onAction:action=>{document.querySelector('[data-action]').textContent=action},shortcuts:{radius:{key:'r'}}});return <><button onClick={()=>kit.setOpen(true)}>Open panel</button><button onClick={()=>kit.setOpen(false)}>Close panel</button><button onClick={()=>kit.resetValues()}>Reset values</button><output aria-label="Values">{JSON.stringify(kit.values)}</output><img alt="Selected cover" src={kit.values.cover} width="180"/><DialRoot position={new URLSearchParams(location.search).get("position") || "bottom-right"} mode={new URLSearchParams(location.search).has('inline') ? 'inline' : 'popover'} productionEnabled theme="dark"/></>};createRoot(document.getElementById('app')).render(<App/>);`,
  solid: `import {render} from 'solid-js/web'; import {DialRoot,createDialKitController} from 'dialkit/solid';
    function App(){const kit=createDialKitController('Solid',${config},{id:'fixture',defaultCollapsed:true,onAction:action=>{document.querySelector('[data-action]').textContent=action},shortcuts:{radius:{key:'r'}}});return <><button onClick={()=>kit.setOpen(true)}>Open panel</button><button onClick={()=>kit.setOpen(false)}>Close panel</button><button onClick={()=>kit.resetValues()}>Reset values</button><output aria-label="Values">{JSON.stringify(kit.values())}</output><img alt="Selected cover" src={kit.values().cover} width="180"/><DialRoot position={new URLSearchParams(location.search).get("position") || "bottom-right"} mode={new URLSearchParams(location.search).has('inline') ? 'inline' : 'popover'} productionEnabled theme="dark"/></>};render(()=> <App/>,document.getElementById('app'));`,
  vue: `import {createApp,h} from 'vue'; import {DialRoot,useDialKitController} from 'dialkit/vue';
    createApp({setup(){const kit=useDialKitController('Vue',${config},{id:'fixture',defaultCollapsed:true,onAction:action=>{document.querySelector('[data-action]').textContent=action},shortcuts:{radius:{key:'r'}}});return ()=>[h('button',{onClick:()=>kit.setOpen(true)},'Open panel'),h('button',{onClick:()=>kit.setOpen(false)},'Close panel'),h('button',{onClick:()=>kit.resetValues()},'Reset values'),h('output',{'aria-label':'Values'},JSON.stringify(kit.values.value)),h('img',{alt:'Selected cover',src:kit.values.value.cover,width:180}),h(DialRoot,{productionEnabled:true,theme:'dark',position:new URLSearchParams(location.search).get('position')||'bottom-right',mode:new URLSearchParams(location.search).has('inline')?'inline':'popover'})]}}).mount('#app');`,
  svelte: `<script>import {DialRoot,createDialKitController} from 'dialkit/svelte'; const kit=createDialKitController('Svelte',${config},{id:'fixture',defaultCollapsed:true,onAction:action=>{document.querySelector('[data-action]').textContent=action},shortcuts:{radius:{key:'r'}}});</script><button onclick={()=>kit.setOpen(true)}>Open panel</button><button onclick={()=>kit.setOpen(false)}>Close panel</button><button onclick={()=>kit.resetValues()}>Reset values</button><output aria-label="Values">{JSON.stringify(kit.values)}</output><img alt="Selected cover" src={kit.values.cover} width="180"/><DialRoot position={new URLSearchParams(location.search).get("position") || "bottom-right"} mode={new URLSearchParams(location.search).has('inline') ? 'inline' : 'popover'} productionEnabled theme="dark"/>`,
};
for (const [framework, original] of Object.entries(sources)) {
  const entryName = framework === 'react' ? 'dialkit' : `dialkit/${framework}`;
  const extra = `import {DialStore} from '${entryName}'; if(new URLSearchParams(location.search).has('multiple')) DialStore.registerPanel('second','Second panel',{speed:1,...(new URLSearchParams(location.search).has('scroll') ? ${scrollConfig} : {})});`;
  const source = framework === 'svelte' ? original.replace('<script>', '<script>' + extra) : extra + original;
  const entry = resolve(out, `${framework}.${framework === 'svelte' ? 'svelte' : 'tsx'}`);
  await writeFile(entry, source);
  let contents = source;
  if (framework === 'svelte') contents = `import {mount} from 'svelte';import App from './svelte.svelte';mount(App,{target:document.getElementById('app')});`;
  const main = framework === 'svelte' ? resolve(out, 'svelte-main.ts') : entry;
  if (framework === 'svelte') await writeFile(main, contents);
  await build({ entryPoints: [main], bundle: true, format: 'esm', outfile: resolve(out, `${framework}.js`), conditions: ['browser'], alias: { react: resolve('node_modules/react'), 'react-dom': resolve('node_modules/react-dom') }, define: { 'process.env.NODE_ENV': '"development"' }, plugins: [
    ...(framework === 'solid' ? [solidPlugin()] : []),
    { name: 'svelte-fixture', setup(b) { b.onLoad({ filter: /\.svelte\.js$/ }, async args => ({ contents: compileModule(await readFile(args.path, 'utf8'), { filename: args.path, generate: 'client' }).js.code, loader: 'js' })); b.onLoad({ filter: /\.svelte$/ }, async args => ({ contents: compile(await readFile(args.path, 'utf8'), { filename: args.path, generate: 'client' }).js.code, loader: 'js' })); } },
  ] });
  await writeFile(resolve(out, `${framework}.html`), `<!doctype html><html><head><meta charset="utf-8"><title>${framework} controls</title><link rel="stylesheet" href="./styles.css"><style>*{box-sizing:border-box}body{margin:24px;background:#171717;color:#ddd;font:13px system-ui}#app>button{margin-right:8px}output{display:block;margin:16px 0;max-width:550px;overflow-wrap:anywhere}</style></head><body><output aria-label="Last action" data-action>None</output><div id="app"></div><script type="module" src="./${framework}.js"></script></body></html>`);
}
console.log('Control fixtures written to', out);
