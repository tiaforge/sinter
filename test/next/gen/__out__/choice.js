import { page } from "@tiaforge-ui/sinter/next/core";
import { at, tpl, txt, root } from "@tiaforge-ui/sinter/next/dom";
import { choice } from "@tiaforge-ui/sinter/next/if";
import { list } from "@tiaforge-ui/sinter/next/list";
import { state } from "@tiaforge-ui/sinter/next/scope";
const T = ["<!--sn--><!--/sn-->", "<p class=\"a\"></p>", "<p class=\"b\"></p>"];
const PS = {"p":[-1,-1,-1,2,2,2,5,5,7,-1],"k":{"4":"**","6":"#","7":"{$i0}"},"r":[0,0,0,0,[6,7,8],[6]],"x":{"$locale":0,"$url":9,"$now":1,"$s0.**":4,"$s0.$error":3}};
page(PS, T, () => {
  tpl(0, (n) => {
    choice(at(n, [0]), [1,2], ($) => { const v = (`${$.b.type}-block`); return v === "a-block" ? [0, { "block": ($.b) }] : v === "b-block" ? [1, { "block": ($.b) }] : null; }, [7,8], ["$p1","$p2"]);
  });
  tpl(1, (n) => {
    txt(at(n, [0]), ($) => ($.$p1.block.id), []);
  });
  tpl(2, (n) => {
    txt(at(n, [0]), ($) => ($.$p2.block.id), []);
  });
  state(root(0), 0, ($) => ({ bs: [{ id: 1, type: 'a' }] }), () => {
    list(root(2), 0, ($) => ($.$s0.bs), [6], { i: "b", ii: "$i0", k: ($) => ($.b.id), d: [7,8] });
  });
});

// todo: ["event handlers and actions (`data-sn-on-*`, `data-sn-<method>`) (task 1.10)"]
