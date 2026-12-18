import { page } from "@tiaforge-ui/sinter/next/core";
import { setClass, setText, setShow, setAttr, tpl, cls, at, txt, root } from "@tiaforge-ui/sinter/next/dom";
import { when } from "@tiaforge-ui/sinter/next/if";
import { list } from "@tiaforge-ui/sinter/next/list";
import { state } from "@tiaforge-ui/sinter/next/scope";
import { on as on1, listen } from "@tiaforge-ui/sinter/next/events";
import { handlers } from "@tiaforge-ui/sinter/next/handlers";
import { focus } from "@tiaforge-ui/sinter/next/focus";
const T = ["<li><b></b> <a></a></li>", "<li><b></b><!--sn--><!--/sn--></li>", "<i>selected</i>"];
const PS = {"p":[,,,,,,,,7,7,7,,11,11],"k":{"7":"{$i0}","11":"{$i1}"},"r":[0,0,0,0,[6,8,9,10,12,13,14],[6],0,0,0,0,0,0,0,0,[14]],"x":{"$locale":0,"$url":15,"$now":1,"$s0.**":4,"$s0.$error":3}};
const f5 = ($) => ($.c.id == $.$s0.sel);
const f6 = ($) => ($.c.name);
const H = [[{ e: "click", f: ($) => {$.$s0.cs = []
}, w: [5] }], [{ e: "click", f: ($) => {$.$s0.sel = 2
}, w: [14] }]];
page(PS, T, (pg) => {
  listen(pg, ["click"]);
  handlers(pg, H);
  focus(pg);
  tpl(0);
  tpl(1, (n) => {
    cls(at(n, [0]), "on", f5, [12,14]);
    txt(at(n, [0,0]), f6, [13]);
    when(at(n, [0,1]), 2, f5, [12,14]);
  });
  tpl(2);
  state(root(0), 0, ($) => ({ cs: [{ id: 1, name: 'Ada', mail: 'ada@x.org' }], sel: 0 }), () => {
    on1(root(1), 0);
    on1(root(2), 1);
    list(root(3), 0, ($) => ($.$s0.cs), [6], { i: "c", k: ($) => ($.c.id), r: [(n) => { const a = n.firstChild, b = a.nextSibling.nextSibling; return [n, a, b, b, b]; }, [[setClass, f5, "on"], [setText, f6], [setText, ($) => ($.c.mail)], [setShow, ($) => ($.c.mail)], [setAttr, ($) => ('mailto:' + $.c.mail), "href"]], {"8":1,"9":28,"10":2,"14":1}] });
    list(root(4), 1, ($) => ($.$s0.cs), [6], { i: "c", k: ($) => ($.c.id), d: [12,13,14] });
  });
});

// todo: []
