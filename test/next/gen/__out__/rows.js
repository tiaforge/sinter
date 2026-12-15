import { page } from "@tiaforge-ui/sinter/next/core";
import { setClass, setText, setShow, setAttr, tpl, cls, at, txt, root } from "@tiaforge-ui/sinter/next/dom";
import { when } from "@tiaforge-ui/sinter/next/if";
import { list } from "@tiaforge-ui/sinter/next/list";
import { state } from "@tiaforge-ui/sinter/next/scope";
const T = ["<li><b></b> <a></a></li>", "<li><b></b><!--sn--><!--/sn--></li>", "<i>selected</i>"];
const PS = {"p":[-1,-1,-1,2,2,2,5,5,7,7,7,5,11,11,2,-1],"k":{"4":"**","6":"#","7":"{$i0}","11":"{$i1}"},"r":[0,0,0,0,[6,8,9,10,12,13,14],[6],0,0,0,0,0,0,0,0,[14]],"x":{"$locale":0,"$url":15,"$now":1,"$s0.**":4,"$s0.$error":3}};
const f3 = ($) => ($.c.id);
const f4 = ($) => ($.$s0.cs);
const f5 = ($) => ($.c.id == $.$s0.sel);
const f6 = ($) => ($.c.name);
const f7 = ($) => ($.c.mail);
page(PS, T, () => {
  tpl(0, () => {});
  tpl(1, (n) => {
    cls(at(n, [0]), "on", f5, [12,14]);
    txt(at(n, [0,0]), f6, [13]);
    when(at(n, [0,1]), 2, f5, [12,14]);
  });
  tpl(2, () => {});
  state(root(0), 0, ($) => ({ cs: [{ id: 1, name: 'Ada', mail: 'ada@x.org' }], sel: 0 }), () => {
    list(root(3), 0, f4, [6], { i: "c", ii: "$i0", k: f3, r: [(n) => { const a = n.firstChild, b = a.nextSibling.nextSibling; return [n, a, b, b, b]; }, [[setClass, f5, "on"], [setText, f6], [setText, f7], [setShow, f7], [setAttr, ($) => ('mailto:' + $.c.mail), "href"]], {"8":1,"9":28,"10":2,"14":1}] });
    list(root(4), 1, f4, [6], { i: "c", ii: "$i1", k: f3, d: [12,13,14] });
  });
});

// todo: ["event handlers and actions (`data-sn-on-*`, `data-sn-<method>`) (task 1.10)"]
