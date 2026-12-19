// A page load's morph hold (phase 4; main's src/paint-build.ts `HOLD_SCRIPT`): for the pages that use
// `data-sn-transition` and have a draw module (plugin.ts; CONTRACT.md "View transitions"). Node only: the code is strings.
//
// The page left named an element on `pageswap` (rt/transition.ts `leave`: its name in sessionStorage `sn:vt`, with the
// time) and the browser captures this page at its first paint, `pagereveal`. The rest module's `pagereveal` naming
// comes too late on a load (it runs once the page has settled). So, only when a name is pending (stored within
// PENDING_MAX, 10 s):
// - HOLD, the head file's (the page's head function calls it first; parser-blocking, so it is only the trigger): holds
//   the first paint until the draw has drawn. The draw script's tag (`<page>-draw-<hash>.js`, async, after the head
//   file), as the parser inserts it (a microtask checkpoint runs before a parser-inserted script is prepared), becomes
//   a deferred render-blocking script: it runs once the document is parsed and draws at once (`readyState` is not
//   `loading`), before the first paint. The pending entry goes to `self.sn$vh`. It does nothing when the document
//   already has a body: a swap runs the next page's head function at its commit (rt/swap.ts names that pair itself);
//   the observer stops at the first change of the head once there is a body.
// - NAME, appended to the page's draw script (async, off the parser's path; it runs held, before `pagereveal`): names,
//   on `pagereveal`, the element whose `data-sn-vt` is the pending name, as rt/transition.ts `arrive` does (`ident`,
//   the class `sn-transition`, both removed when the transition finishes), and removes the pending name, so the rest
//   module's `arrive` finds none.
// No pending name: HOLD reads sessionStorage and returns; NAME does nothing. The literals are rt/transition.ts's KEY,
// PENDING_MAX, ATTR and `ident` (test/next/build/hold.test.ts compares them).
export const HOLD = 'function(){try{let d=document,p=JSON.parse(sessionStorage.getItem("sn:vt"));if(d.body||!(Date.now()-p.t<=1e4))return;self.sn$vh=p;'
  + 'let o=new MutationObserver(r=>r.map(x=>x.addedNodes.forEach(n=>{d.body?o.disconnect():/-draw-[\\w-]+\\.js$/.test(n.src)&&(n.async=!1,n.defer=!0,n.setAttribute("blocking","render"),o.disconnect())})));o.observe(d.head,{childList:!0})}catch{}}';

export const NAME = '(p=>{p&&addEventListener("pagereveal",e=>{let t=e.viewTransition,v=p.v,h=2166136261,i=0,s=[...document.querySelectorAll("[data-sn-vt]")].find(x=>x.getAttribute("data-sn-vt")==v)?.style,f=()=>s.viewTransitionName=s.viewTransitionClass="";'
  + 'self.sn$vh=0;try{sessionStorage.removeItem("sn:vt")}catch{}if(t&&s){for(;i<v.length;)h=Math.imul(h^v.charCodeAt(i++),16777619);s.viewTransitionName="sn-"+(h>>>0).toString(36);s.viewTransitionClass="sn-transition";t.finished.then(f,f);t.ready.catch(f)}},{once:!0})})(self.sn$vh);';

/** A page's call of the hold, first in its head function. */
export const HOLD_CALL = 'h()';

/** The head file (plugin.ts) `all`, run with `h`, the hold, when a page's function calls it. */
export const withHold = (all: string, holds: boolean) => (holds ? `(h=>{${all}})(${HOLD})` : all);
