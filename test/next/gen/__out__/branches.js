import { page } from "@tiaforge-ui/sinter/next/core";
import { txt, at, tpl, root } from "@tiaforge-ui/sinter/next/dom";
import { when } from "@tiaforge-ui/sinter/next/if";
import { state } from "@tiaforge-ui/sinter/next/scope";
const T = ["<section><b></b><!--sn--><!--/sn--></section>", "<i></i>", "<p>off</p>"];
const PS = {"p":[-1,-1,-1,2,2,2,2,2,-1],"k":{"4":"**"},"r":[0,0,0,0,[5,6,7],[5],[6],[7]],"x":{"$locale":0,"$url":8,"$now":1,"$s0.**":4,"$s0.$error":3}};
page(PS, T, () => {
  tpl(0, (n1) => {
    txt(at(n1, [0,0]), ($) => ($.$s0.n), [6]);
    when(at(n1, [0,1]), 1, ($) => ($.$s0.deep), [5]);
  });
  tpl(1, (n1) => {
    txt(at(n1, [0]), ($) => ('deep ' + $.$s0.n), [6]);
  });
  tpl(2, () => {});
  state(root(0), 0, ($) => ({ on: true, deep: false, n: 0 }), () => {
    when(root(2), 0, ($) => ($.$s0.on), [7], 2);
  });
});

// todo: ["event handlers and actions (`data-sn-on-*`, `data-sn-<method>`) (task 1.10)"]
