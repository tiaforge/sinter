import { page } from "@tiaforge-ui/sinter/next/core";
import { root, txt, attr, cls, show, sty, prop } from "@tiaforge-ui/sinter/next/dom";
import { state } from "@tiaforge-ui/sinter/next/scope";
const T = [];
const PS = {"p":[],"r":[0,0,0,0,[5,6,7],[5],[6],[7]],"x":{"$locale":0,"$url":8,"$now":1,"$s0.**":4,"$s0.$error":3}};
page(PS, T, () => {
  state(root(0), 0, ($) => ({ n: 1, t: 'x', on: false }), () => {
    const e = root(2);
    txt(e, ($) => ($.$s0.n), [5]);
    attr(e, "title", ($) => ($.$s0.t), [7]);
    attr(e, "aria-busy", ($) => ($.$s0.on), [6]);
    cls(e, "big", ($) => ($.$s0.n > 3), [5]);
    cls(e, "odd", ($) => ($.$s0.n % 2), [5]);
    const e1 = root(3);
    show(e1, ($) => ($.$s0.on), [6]);
    sty(e1, ["color","width"], ($) => ([($.$s0.on ? 'red' : 'blue'), ($.$s0.n + 'px')]), [6,5]);
    attr(root(4), "value", ($) => ($.$s0.t), [7]);
    prop(root(5), "big", ($) => ($.$s0.n), [5]);
  });
});

// todo: ["event handlers and actions (`data-sn-on-*`, `data-sn-<method>`) (task 1.10)"]
