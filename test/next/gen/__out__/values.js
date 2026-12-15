import { page } from "@tiaforge-ui/sinter/next/core";
import { root, txt, attr, cls, show, sty, prop } from "@tiaforge-ui/sinter/next/dom";
import { state } from "@tiaforge-ui/sinter/next/scope";
const T = [];
const PS = {"p":[-1,-1,-1,2,2,2,2,2,-1],"k":{"4":"**"},"r":[0,0,0,0,[5,6,7],[5],[6],[7]],"x":{"$locale":0,"$url":8,"$now":1,"$s0.**":4,"$s0.$error":3}};
const f2 = ($) => ($.$s0.n);
const f3 = ($) => ($.$s0.t);
const f4 = ($) => ($.$s0.on);
page(PS, T, () => {
  state(root(0), 0, ($) => ({ n: 1, t: 'x', on: false }), () => {
    const e = root(2);
    txt(e, f2, [5]);
    attr(e, "title", f3, [7]);
    attr(e, "aria-busy", f4, [6]);
    cls(e, "big", ($) => ($.$s0.n > 3), [5]);
    cls(e, "odd", ($) => ($.$s0.n % 2), [5]);
    const e1 = root(3);
    show(e1, f4, [6]);
    sty(e1, ["color","width"], ($) => ([($.$s0.on ? 'red' : 'blue'), ($.$s0.n + 'px')]), [6,5]);
    attr(root(4), "value", f3, [7]);
    prop(root(5), "big", f2, [5]);
  });
});

// todo: ["event handlers and actions (`data-sn-on-*`, `data-sn-<method>`) (task 1.10)"]
