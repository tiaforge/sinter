import { page } from "@tiaforge-ui/sinter/next/core";
import { txt, at, tpl, root } from "@tiaforge-ui/sinter/next/dom";
import { when } from "@tiaforge-ui/sinter/next/if";
import { state } from "@tiaforge-ui/sinter/next/scope";
import { on as on1, listen } from "@tiaforge-ui/sinter/next/events";
import { handlers } from "@tiaforge-ui/sinter/next/handlers";
import { focus } from "@tiaforge-ui/sinter/next/focus";
const T = ["<section><b></b><!--sn--><!--/sn--></section>", "<i></i>", "<p>off</p>"];
const PS = {"p":[],"r":[0,0,0,0,[5,6,7],[5],[6],[7]],"x":{"$locale":0,"$url":8,"$now":1,"$s0.**":4,"$s0.$error":3}};
const H = [[{ e: "click", f: ($) => {$.$s0.on = !$.$s0.on; $.$s0.deep = !$.$s0.deep; $.$s0.n++
}, w: [5,6,7] }]];
page(PS, T, (pg) => {
  listen(pg, ["click"]);
  handlers(pg, H);
  focus(pg);
  tpl(0, (n1) => {
    txt(at(n1, [0,0]), ($) => ($.$s0.n), [6]);
    when(at(n1, [0,1]), 1, ($) => ($.$s0.deep), [5]);
  });
  tpl(1, (n1) => {
    txt(at(n1, [0]), ($) => ('deep ' + $.$s0.n), [6]);
  });
  tpl(2);
  state(root(0), 0, ($) => ({ on: true, deep: false, n: 0 }), () => {
    on1(root(1), 0);
    when(root(2), 0, ($) => ($.$s0.on), [7], 2);
  });
});

// todo: []
