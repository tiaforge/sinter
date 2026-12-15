import { page } from "@tiaforge-ui/sinter/next/core";
import { root, txt, attr } from "@tiaforge-ui/sinter/next/dom";
import { state } from "@tiaforge-ui/sinter/next/scope";
import { on, listen } from "@tiaforge-ui/sinter/next/events";
import { handlers } from "@tiaforge-ui/sinter/next/handlers";
import { date } from "@tiaforge-ui/sinter/next/helpers";
import { format as fmt } from "/src/lib/fmt.ts";
import { twice as math$twice } from "/src/math.ts";
const T = [];
const PS = {"p":[],"r":[[0],0,0,0,[5,6],[5],[6]],"x":{"$locale":0,"$url":7,"$now":1,"$s0.**":4,"$s0.$error":3}};
const H = [[{ e: "click", f: ($) => {$.$s0.n++; $.$s0.d = '2026-02-03'
}, w: [5,6] }]];
page(PS, T, (pg) => {
  listen(pg, ["click"]);
  handlers(pg, H);
  state(root(0), 0, ($) => ({ n: 1, d: '2026-01-02' }), () => {
    on(root(1), 0);
    const e = root(2);
    txt(e, ($) => (fmt($.$s0.n) + ' ' + math$twice($.$s0.n)), [0,6]);
    attr(e, "title", ($) => (($) => ($.$el.tagName + $.$s0.n))({ __proto__: $, $el: e }), [6]);
    txt(root(3), ($) => (date($.$s0.d)), [0,5]);
    txt(root(4), ($) => (fmt('constant')), []);
  });
});

// todo: []
