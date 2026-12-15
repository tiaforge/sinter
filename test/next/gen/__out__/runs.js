import { page } from "@tiaforge-ui/sinter/next/core";
import { txt, at, tpl, setAttr, root } from "@tiaforge-ui/sinter/next/dom";
import { when } from "@tiaforge-ui/sinter/next/if";
import { list } from "@tiaforge-ui/sinter/next/list";
import { state } from "@tiaforge-ui/sinter/next/scope";
const T = ["<!--sn--><!----><!--/sn-->", "<!--sn--><!----><!--/sn-->", "<svg><circle r=\"1\"></circle></svg>"];
const PS = {"p":[-1,-1,-1,2,2,2,5,5,7,5,9,2,-1],"k":{"4":"**","6":"#","7":"{$i0}","9":"{$i2}"},"r":[0,0,0,0,[6,8,10,11],[6],0,0,0,0,0,[11]],"x":{"$locale":0,"$url":12,"$now":1,"$s0.**":4,"$s0.$error":3}};
const f3 = ($) => ($.p.x);
const f4 = ($) => ($.$s0.ps);
page(PS, T, () => {
  tpl(0, (n) => {
    txt(at(n, [0]), ($) => ($.p.l), [8]);
  });
  tpl(1, (n) => {
    txt(at(n, [0]), ($) => ($.$s0.v + '!'), [11]);
  });
  tpl(2, () => {}, 1);
  state(root(0), 0, ($) => ({ ps: [{ x: 1, l: 'a' }], v: 'v' }), () => {
    txt(root(2), ($) => ($.$s0.v), [11]);
    list(root(3), 0, f4, [6], { i: "p", ii: "$i0", k: f3, d: [8] });
    when(root(4), 1, ($) => ($.$s0.v == 'v'), [11]);
    list(root(5), 2, f4, [6], { i: "p", ii: "$i2", k: f3, r: [(n) => [n], [[setAttr, f3, "cx"]], {"10":1}] });
  });
});

// todo: ["event handlers and actions (`data-sn-on-*`, `data-sn-<method>`) (task 1.10)"]
