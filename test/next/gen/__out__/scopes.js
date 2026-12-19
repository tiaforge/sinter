import { page } from "@tiaforge-ui/sinter/next/core";
import { root, txt } from "@tiaforge-ui/sinter/next/dom";
import { state } from "@tiaforge-ui/sinter/next/scope";
import "@tiaforge-ui/sinter/next/fail";
import { resource } from "@tiaforge-ui/sinter/next/res";
import { backs } from "@tiaforge-ui/sinter/next/res-back";
import { puts } from "@tiaforge-ui/sinter/next/res-cache-write";
import { returns } from "@tiaforge-ui/sinter/next/res-return";
import { on, listen } from "@tiaforge-ui/sinter/next/events";
import { handlers } from "@tiaforge-ui/sinter/next/handlers";
import { $hq, $hv } from "@tiaforge-ui/sinter/next/helpers";
const T = [];
const PS = {"p":[],"r":[0,0,[3],0,0,0,0,0,[9],0,[11],0,[13],0,0,0,[17],[17]],"x":{"$locale":0,"$url":21,"$now":6,"$r.two":12,"$meta.two":5,"$r.items":8,"$meta.items":2,"$r.one":10,"$meta.one":4,"$s0.**":16,"$s0.$error":15,"$s1.**":20,"$s1.$error":19}};
const H = [[{ e: "click", f: ($) => {$.$s0.n = 'x'
}, w: [17] }]];
page(PS, T, (pg) => {
  state(root(4), 1, ($) => ({ q: 'a' }), () => {
    resource(pg, "items", ($) => "/api/items" + $hq([["q", ($.$s1.q)]]), { k: ["id"] });
    resource(pg, "one", ($) => "/api/one", {});
  });
  state(root(1), 0, ($) => ({ n: $.$r.one?.name ?? 'none' }), () => {
    resource(pg, "two", ($) => "/api/two/" + $hv(($.$s0.n)), { d: [17] });
  });
  backs(["two","items","one"], pg);
  puts(pg);
  returns(pg);
  listen(pg, ["click"]);
  handlers(pg, H);
  txt(root(0), ($) => (($.$meta.items.loading ? 'loading ' : '') + $.$r.items.length + ' / ' + ($.$r.one?.name ?? '-')), [3,9,11]);
  state(root(1), 0, ($) => ({ n: $.$r.one?.name ?? 'none' }), () => {
    on(root(2), 0);
    txt(root(3), ($) => ($.$s0.n + ':' + ($.$r.two?.v ?? '')), [13,17]);
  });
  state(root(4), 1, ($) => ({ q: 'a' }), () => {
  });
});

// todo: []
