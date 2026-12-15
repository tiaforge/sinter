import { page } from "@tiaforge-ui/sinter/next/core";
import { root, txt } from "@tiaforge-ui/sinter/next/dom";
import { state } from "@tiaforge-ui/sinter/next/scope";
const T = [];
const PS = {"p":[-1,-1,-1,2,2,2,-1],"k":{"4":"**"},"r":[0,0,0,0,[5],[5]],"x":{"$locale":0,"$url":6,"$now":1,"$s0.**":4,"$s0.$error":3}};
page(PS, T, () => {
  state(root(0), 0, ($) => ({ name: 'Ada' }), () => {
    txt(root(2), ($) => ('Hello, ' + $.$s0.name), [5]);
  });
});

// todo: ["event handlers and actions (`data-sn-on-*`, `data-sn-<method>`) (task 1.10)"]
