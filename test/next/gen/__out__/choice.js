import { page } from "@tiaforge-ui/sinter/next/core";
import { at, tpl, txt, root } from "@tiaforge-ui/sinter/next/dom";
import { choice } from "@tiaforge-ui/sinter/next/if";
import { list } from "@tiaforge-ui/sinter/next/list";
import { state } from "@tiaforge-ui/sinter/next/scope";
import { on, listen } from "@tiaforge-ui/sinter/next/events";
import { handlers } from "@tiaforge-ui/sinter/next/handlers";
import { focus } from "@tiaforge-ui/sinter/next/focus";
import { props } from "@tiaforge-ui/sinter/next/props";
const T = [1, 1, 1];
const PS = {"p":[,,,,,,,,7],"k":{"7":"{$i0}"},"r":[0,0,0,0,[6,7,8],[6]],"x":{"$locale":0,"$url":9,"$now":1,"$s0.**":4,"$s0.$error":3}};
const H = [[{ e: "click", f: ($) => {$.$s0.bs = []
}, w: [5] }]];
page(PS, T, (pg) => {
  listen(pg, ["click"]);
  handlers(pg, H);
  focus(pg);
  props();
  tpl(0, (n) => {
    choice(at(n, [0]), [1,2], ($) => { const v = (`${$.b.type}-block`); return v === "a-block" ? [0, { "block": ($.b) }] : v === "b-block" ? [1, { "block": ($.b) }] : null; }, [7,8], ["$p1","$p2"], [], [4]);
  });
  tpl(1, (n) => {
    txt(at(n, [0]), ($) => ($.$p1.block.id), []);
  });
  tpl(2, (n) => {
    txt(at(n, [0]), ($) => ($.$p2.block.id), []);
  });
  state(root(0), 0, ($) => ({ bs: [{ id: 1, type: 'a' }] }), () => {
    on(root(1), 0);
    list(root(2), 0, ($) => ($.$s0.bs), [6], { i: "b", k: ($) => ($.b.id), d: [7,8] });
  });
});

// todo: []
