import { page } from "@tiaforge-ui/sinter/next/core";
import { root, txt } from "@tiaforge-ui/sinter/next/dom";
import { state } from "@tiaforge-ui/sinter/next/scope";
import { on, listen } from "@tiaforge-ui/sinter/next/events";
import { handlers } from "@tiaforge-ui/sinter/next/handlers";
const T = [];
const PS = {"p":[],"r":[0,0,0,0,[5],[5],0,0,[9],[9]],"x":{"$locale":0,"$url":10,"$now":1,"$s0.**":4,"$s0.$error":3,"$s1.**":8,"$s1.$error":7}};
const H = [[{ e: "click", f: ($) => {$.$s0.a++
}, w: [5] }], [{ e: "click", f: ($) => {$.$s1.b++
}, w: [9] }]];
page(PS, T, (pg) => {
  listen(pg, ["click"]);
  handlers(pg, H);
  state(root(0), 0, ($) => ({ a: 2 }), () => {
    on(root(1), 0);
    txt(root(2), ($) => (($.$s0.a * 2)), [5]);
    state(root(3), 1, ($) => ({ b: 1 }), () => {
      on(root(4), 1);
      txt(root(5), ($) => ((($.$s0.a * 2) + $.$s1.b)), [5,9]);
    });
  });
});

// todo: []
