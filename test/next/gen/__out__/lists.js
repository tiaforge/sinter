import { page } from "@tiaforge-ui/sinter/next/core";
import { cls, at, txt, setText, tpl, root } from "@tiaforge-ui/sinter/next/dom";
import { when } from "@tiaforge-ui/sinter/next/if";
import { list } from "@tiaforge-ui/sinter/next/list";
import { state } from "@tiaforge-ui/sinter/next/scope";
import { on, listen } from "@tiaforge-ui/sinter/next/events";
import { handlers } from "@tiaforge-ui/sinter/next/handlers";
import { focus } from "@tiaforge-ui/sinter/next/focus";
const T = ["<li><span></span>\n    <!--sn--><!--/sn-->\n    <div><button>t</button><!--sn--><!--/sn--></div>\n  </li>", "<em></em>", "<p></p>"];
const PS = {"p":[,,,,,,,,,8,8,8,11,11],"k":{"8":"{$i0}","13":"{$i1}"},"r":[0,0,0,0,[5,7,9,10,12,13],[5],[7],0,0,0,0,0,0,0,0,0,[17],[17]],"x":{"$locale":0,"$url":18,"$now":1,"$s0.**":4,"$s0.$error":3,"$s1.**":16,"$s1.$error":15}};
const f6 = ($) => ($.g);
const H = [[{ e: "click", f: ($) => {$.$s1.open = !$.$s1.open
}, w: [17] }], [{ e: "click", f: ($) => {$.$s0.xs = []; $.$s0.sel++
}, w: [5,6] }]];
page(PS, T, (pg) => {
  listen(pg, ["click"]);
  handlers(pg, H);
  focus(pg);
  tpl(0, (n) => {
    cls(at(n, [0]), "on", ($) => ($.x.id == $.$s0.sel), [9,5]);
    txt(at(n, [0,0]), ($) => ($.i + ': ' + $.x.t), [10]);
    list(at(n, [0,2]), 1, ($) => ($.x.tags), [12], { i: "g", k: f6, r: [(n) => [n], [[setText, f6]], {"13":1}] });
    state(at(n, [0,5]), 1, ($) => ({ open: false }), () => {
      on(at(n, [0,5,0]), 0);
      when(at(n, [0,5,1]), 2, ($) => ($.$s1.open), [17]);
    });
  });
  tpl(1);
  tpl(2, (n) => {
    txt(at(n, [0]), ($) => ($.x.t + $.$s0.sel), [5,10]);
  });
  state(root(0), 0, ($) => ({ xs: [{ id: 1, t: 'a', tags: ['x'] }], sel: 0 }), () => {
    on(root(1), 1);
    list(root(2), 0, ($) => ($.$s0.xs), [7], { i: "x", x: "i", k: ($) => ($.x.id), ri: 1, d: [5,9,10,12,13,17], h: 1 });
  });
});

// todo: []
