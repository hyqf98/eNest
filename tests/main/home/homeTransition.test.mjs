// 首页预画：被主壳盖住的视图在节流开启时不出帧，预画期间必须临时解除节流，离开后恢复。
// 以真实的 homeTransition.ts 为被测对象，只替换 electron 与主窗口两个依赖。
import assert from 'node:assert/strict'
import test from 'node:test'
import { fileURLToPath } from 'node:url'
import { build } from 'esbuild'

const root = fileURLToPath(new URL('../../../', import.meta.url))

// 假实现模拟 Windows 上的真实行为（2026-12-16 实测）：
//   视图被另一块视图完全盖住 + 节流开启 → 页面可见性为 hidden，rAF 不跑，capturePage 取不到帧；
//   解除节流后即使被盖住也照常出帧。视图在层叠最上方时无论节流与否都出帧。
const adapters = {
  fixture: `export const f={stack:[],throttleCalls:[],warnings:[],held:[]};
    export const resetFixture=()=>{f.stack.length=0;f.throttleCalls.length=0;f.warnings.length=0;for(const timer of f.held)clearTimeout(timer);f.held.length=0};`,
  electron: `import {f} from 'fixture';
    let ids=0;
    export class WebContentsView {
      constructor(){
        this.id=++ids;this.visible=false;this.throttled=true;this.destroyed=false;
        this.bounds={x:0,y:0,width:1000,height:700};
        this.webContents={
          id:this.id,
          destroyed:false,
          isDestroyed:()=>this.webContents.destroyed,
          setBackgroundThrottling:(allowed)=>{f.throttleCalls.push([this.id,allowed]);this.throttled=allowed},
          invalidate:()=>{},
          // 「被盖住且节流开启」时 rAF 永不回调；否则下一拍回调。
          // 挂起的回调要留一个存活句柄：产品代码的超时定时器是 unref 的，
          // 没有它进程会在超时触发前直接退出（真实主进程有别的东西撑着事件循环）。
          executeJavaScript:()=>new Promise(resolve=>{
            if(this.covered()&&this.throttled){f.held.push(setTimeout(()=>{},60000));return}
            setTimeout(()=>resolve(true),0)}),
          capturePage:()=>Promise.resolve(this.covered()&&this.throttled
            ?{isEmpty:()=>true}
            :{isEmpty:()=>false,getSize:()=>({width:1000,height:700}),
              resize:()=>({toBitmap:()=>Buffer.from([10,20,30,255, 250,20,30,255])}),toJPEG:()=>new Uint8Array([1,2,3])}),
          getZoomFactor:()=>1,
        }
      }
      covered(){return f.stack[0]===this}
      setVisible(value){this.visible=value}
      getVisible(){return this.visible}
      getBounds(){return this.bounds}
    }
    export const screen={getDisplayMatching:()=>({scaleFactor:1})};`,
  shellWindow: `import {f} from 'fixture';
    // closing：窗口正在关闭，层叠不可用（stage 的前置检查直接早退，不是故障）；
    // refuseRaise：层叠永远不肯把视图排到主壳上方（stage 进入 try 之后才失败，或 present 自检不过）。
    export const window={closing:false,refuseUnderlay:false,refuseRaise:false};
    const content={
      get children(){return f.stack},
      addChildView(view,index){
        // 拒绝插到最底层：stage 里「挪到主壳下方」之后的自检会发现首页不在 index 0
        if(window.refuseUnderlay&&index===0)return;
        const i=f.stack.indexOf(view);
        if(i>=0)f.stack.splice(i,1);
        if(index===undefined)f.stack.push(view);else f.stack.splice(index,0,view);
      },
      removeChildView(view){
        const i=f.stack.indexOf(view);
        if(i>=0)f.stack.splice(i,1);
      }
    };
    export const getMainWindow=()=>window.closing?null:{isDestroyed:()=>false,getContentBounds:()=>({x:0,y:0,width:1000,height:700}),contentView:content};
    export const isViewAboveShell=(view)=>!window.refuseRaise&&f.stack.indexOf(view)>0;`,
  '@main/logs/logService': `import {f} from 'fixture'; export const logWarn=(_source,message)=>{f.warnings.push(message)}; export const logInfo=()=>{};`,
}

const plugin = { name: 'home-transition-fixture', setup(builder) {
  builder.onResolve({ filter: /.*/ }, ({ path }) => path === '@main/window/createShellWindow' ? { path: 'shellWindow', namespace: 'fixture' }
    : path in adapters ? { path, namespace: 'fixture' } : undefined)
  builder.onResolve({ filter: /^electron$/ }, () => ({ path: 'electron', namespace: 'fixture' }))
  builder.onLoad({ filter: /.*/, namespace: 'fixture' }, ({ path }) => ({ contents: adapters[path], loader: 'js' }))
} }
const load = async (contents) => {
  const result = await build({
    stdin: { contents, resolveDir: root, sourcefile: 'home-transition-fixture.js' },
    bundle: true, write: false, format: 'esm', platform: 'node', tsconfig: `${root}/tsconfig.node.json`, plugins: [plugin],
  })
  return await import(`data:text/javascript;base64,${Buffer.from(result.outputFiles[0].text).toString('base64')}`)
}

async function fixture() {
  const module = await load(`export {HomeTransition} from '@main/home/homeTransition';
    export {WebContentsView} from 'electron'; export {f,resetFixture} from 'fixture';
    import {window as __w} from '@main/window/createShellWindow'; export const __window=__w;`)
  module.resetFixture()
  module.__window.closing = false
  module.__window.refuseUnderlay = false
  module.__window.refuseRaise = false
  return module
}

// 主壳在下（index 0），首页在上；预画会把首页挪到主壳下方。
function staged(module) {
  const shell = new module.WebContentsView()
  const home = new module.WebContentsView()
  module.f.stack.push(shell, home)
  const request = { view: home, revision: 1, appearance: 1, prepaint: true, prepareFrame() {}, available: () => !home.webContents.isDestroyed() }
  return { shell, home, request }
}
const throttleOf = (module, view) => module.f.throttleCalls.filter(([id]) => id === view.id).map(([, allowed]) => allowed)

test('预画期间解除节流：被盖住的首页能出帧，交接判定为已绘制', async () => {
  const module = await fixture()
  const { home, request } = staged(module)
  const painted = await new module.HomeTransition().ensurePainted(request)
  assert.equal(painted, true, '被盖住的首页应当在预画期间被判定为已绘制')
  assert.deepEqual(throttleOf(module, home), [false], '预画时解除节流，且只解除这一次')
})

test('不解除节流时被盖住的首页拿不到帧（确认假实现复现了修复前的故障）', async () => {
  const module = await fixture()
  const { home, request } = staged(module)
  // 让「解除节流」变成空操作，等价于修复前的行为
  home.webContents.setBackgroundThrottling = () => {}
  const painted = await new module.HomeTransition().ensurePainted(request)
  assert.equal(painted, false, '修复前的行为：拿不到帧，抛出 Workspace has not painted 的那个分支')
})

test('释放预画时恢复节流并重新隐藏首页', async () => {
  const module = await fixture()
  const transition = new module.HomeTransition()
  const { shell, home, request } = staged(module)
  await transition.ensurePainted(request)
  assert.equal(module.f.stack[0], home, '预画时首页被挪到主壳下方')
  transition.release(home)
  assert.deepEqual(throttleOf(module, home), [false, true], '离开预画后恢复节流')
  assert.equal(home.visible, false, '释放后首页重新隐藏')
  // 释放只负责收起：视图仍留在层叠里原来的下划线位置，由随后的 present() 负责挪回主壳上方
  assert.equal(module.f.stack[0], home, '释放不改变层叠位置')
})

test('正式显示时恢复节流，并把首页放到主壳上方', async () => {
  const module = await fixture()
  const transition = new module.HomeTransition()
  const { shell, home, request } = staged(module)
  await transition.ensurePainted(request)
  assert.equal(await transition.present(home), true)
  assert.deepEqual(throttleOf(module, home), [false, true], '正式显示后恢复节流')
  assert.equal(home.visible, true)
  assert.equal(transition.isPresented(home), true)
  assert.ok(module.f.stack.indexOf(home) > module.f.stack.indexOf(shell), '首页在主壳上方')
})

test('视图渲染进程已退出时恢复节流不抛错，也不留下节流关闭的视图', async () => {
  const module = await fixture()
  const transition = new module.HomeTransition()
  const { home, request } = staged(module)
  await transition.ensurePainted(request)
  home.webContents.destroyed = true
  assert.doesNotThrow(() => transition.release(home))
  // 已销毁的视图不再调用节流接口
  assert.deepEqual(throttleOf(module, home), [false], '销毁后不再触碰节流接口')
})

test('预画拿不到帧时写一条带原因的告警，不再静默失败', async () => {
  const module = await fixture()
  const { home, request } = staged(module)
  home.webContents.setBackgroundThrottling = () => {}
  const painted = await new module.HomeTransition().ensurePainted(request)
  assert.equal(painted, false)
  assert.equal(module.f.warnings.length, 1, '失败要留下一条告警')
  assert.match(module.f.warnings[0], /prepaint produced no frame within \d+ms/)
})

test('预画进入层叠后失败时写告警，并把首页收起', async () => {
  const module = await fixture()
  const transition = new module.HomeTransition()
  const { home, request } = staged(module)
  // 首页挪下去之后却不在最底层：stage 在 try 里自检失败，走 catch
  module.__window.refuseUnderlay = true
  const painted = await transition.ensurePainted(request)
  assert.equal(painted, false)
  assert.ok(module.f.warnings.some(message => /prepaint stage failed/.test(message)), `应留下预画阶段失败的告警，实际：${JSON.stringify(module.f.warnings)}`)
  assert.equal(home.visible, false, '失败的预画不能把首页留成可见')
  assert.deepEqual(throttleOf(module, home), [], '还没解除节流就失败了，不应留下任何节流调用')
})

test('窗口正在关闭时预画直接放弃，不记为故障', async () => {
  const module = await fixture()
  const { home, request } = staged(module)
  module.__window.closing = true
  const painted = await new module.HomeTransition().ensurePainted(request)
  assert.equal(painted, false)
  assert.deepEqual(module.f.warnings, [], '窗口关闭不是故障，不写告警')
  assert.equal(home.visible, false)
})

test('正式显示后首页仍不在主壳上方时写告警并收起首页', async () => {
  const module = await fixture()
  const transition = new module.HomeTransition()
  const { home, request } = staged(module)
  await transition.ensurePainted(request)
  // 层叠永远不肯把首页排到主壳上方：present() 之后的自检不通过
  module.__window.refuseRaise = true
  const presented = transition.present(home)
  assert.equal(presented, false)
  assert.ok(module.f.warnings.some(message => /present failed/.test(message)), `应留下正式显示失败的告警，实际：${JSON.stringify(module.f.warnings)}`)
  assert.equal(home.visible, false, '显示失败后首页应收起，不能留下一块看不见的可见视图')
  assert.deepEqual(throttleOf(module, home), [false, true], '即使显示失败，节流也要恢复')
})
