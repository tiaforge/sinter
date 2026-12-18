import { page } from "@tiaforge-ui/sinter/next/core";
import { txt, at, tpl, setAttr, root } from "@tiaforge-ui/sinter/next/dom";
import { when } from "@tiaforge-ui/sinter/next/if";
import { list } from "@tiaforge-ui/sinter/next/list";
import { state } from "@tiaforge-ui/sinter/next/scope";
import { on, listen } from "@tiaforge-ui/sinter/next/events";
import { handlers } from "@tiaforge-ui/sinter/next/handlers";
import { focus } from "@tiaforge-ui/sinter/next/focus";
const T = ["<!--sn--><!----><!--/sn-->", "<!--sn--><!----><!--/sn-->", "<svg><circle r=1></circle></svg>"];
const PS = {"p":[,,,,,,,,7,,9],"k":{"7":"{$i0}","9":"{$i2}"},"r":[0,0,0,0,[6,8,10,11],[6],0,0,0,0,0,[11]],"x":{"$locale":0,"$url":12,"$now":1,"$s0.**":4,"$s0.$error":3}};
const H = [[{ e: "click", f: ($) => {$.$s0.ps = []; $.$s0.v = 'w'
}, w: [5,11] }]];
page(PS, T, (pg) => {
  listen(pg, ["click"]);
  handlers(pg, H);
  focus(pg);
  tpl(0, (n) => {
    txt(at(n, [0]), ($) => ($.p.l), [8]);
  });
  tpl(1, (n) => {
    txt(at(n, [0]), ($) => ($.$s0.v + '!'), [11]);
  });
  tpl(2, () => {}, 1);
  state(root(0), 0, ($) => ({ ps: [{ x: 1, l: 'a' }], v: 'v' }), () => {
    on(root(1), 0);
    txt(root(2), ($) => ($.$s0.v), [11]);
    list(root(3), 0, ($) => ($.$s0.ps), [6], { i: "p", k: ($) => ($.p.x), d: [8] });
    when(root(4), 1, ($) => ($.$s0.v == 'v'), [11]);
    list(root(5), 2, ($) => ($.$s0.ps), [6], { i: "p", k: ($) => ($.p.x), r: [(n) => [n], [[setAttr, ($) => ($.p.x), "cx"]], {"10":1}] });
  });
});

// todo: []
