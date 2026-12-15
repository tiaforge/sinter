import { page } from "@tiaforge-ui/sinter/next/core";
import { root, txt } from "@tiaforge-ui/sinter/next/dom";
import { state } from "@tiaforge-ui/sinter/next/scope";
const T = [];
const PS = {"p":[-1,-1,-1,2,2,2,-1,6,6,6,-1],"k":{"4":"**","8":"**"},"r":[0,0,0,0,[5],[5],0,0,[9],[9]],"x":{"$locale":0,"$url":10,"$now":1,"$s0.**":4,"$s0.$error":3,"$s1.**":8,"$s1.$error":7}};
page(PS, T, () => {
  state(root(0), 0, ($) => ({ a: 2 }), () => {
    txt(root(2), ($) => (($.$s0.a * 2)), [5]);
    state(root(3), 1, ($) => ({ b: 1 }), () => {
      txt(root(5), ($) => ((($.$s0.a * 2) + $.$s1.b)), [5,9]);
    });
  });
});

// todo: ["event handlers and actions (`data-sn-on-*`, `data-sn-<method>`) (task 1.10)"]
