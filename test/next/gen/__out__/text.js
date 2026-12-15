import { page } from "@tiaforge-ui/sinter/next/core";
import { root, txt } from "@tiaforge-ui/sinter/next/dom";
import { state } from "@tiaforge-ui/sinter/next/scope";
import { on, listen } from "@tiaforge-ui/sinter/next/events";
import { handlers } from "@tiaforge-ui/sinter/next/handlers";
const T = [];
const PS = {"p":[],"r":[0,0,0,0,[5],[5]],"x":{"$locale":0,"$url":6,"$now":1,"$s0.**":4,"$s0.$error":3}};
const H = [[{ e: "click", f: ($) => {$.$s0.name = 'Grace'
}, w: [5] }]];
page(PS, T, (pg) => {
  listen(pg, ["click"]);
  handlers(pg, H);
  state(root(0), 0, ($) => ({ name: 'Ada' }), () => {
    on(root(1), 0);
    txt(root(2), ($) => ('Hello, ' + $.$s0.name), [5]);
  });
});

// todo: []
