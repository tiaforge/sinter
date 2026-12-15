import { page } from "@tiaforge-ui/sinter/next/core";
import { root, txt } from "@tiaforge-ui/sinter/next/dom";
import { state } from "@tiaforge-ui/sinter/next/scope";
import "@tiaforge-ui/sinter/next/api";
import { resource } from "@tiaforge-ui/sinter/next/res";
import { $hq, $hv } from "@tiaforge-ui/sinter/next/helpers";
const T = [];
const PS = {"p":[-1,-1,1,2,1,1,-1,-1,7,8,7,10,7,12,-1,14,14,14,-1,18,18,-1],"k":{"16":"**","20":"**"},"r":[0,0,[3],0,0,0,0,0,[9],0,[11],0,[13],0,0,0,[17],[17]],"x":{"$locale":0,"$url":21,"$now":6,"$r.two":12,"$meta.two":5,"$r.items":8,"$meta.items":2,"$r.one":10,"$meta.one":4,"$s0.**":16,"$s0.$error":15,"$s1.**":20,"$s1.$error":19}};
const f1 = ($) => ({ n: $.$r.one?.name ?? 'none' });
const f5 = ($) => ({ q: 'a' });
page(PS, T, (pg) => {
  state(root(4), 1, f5, () => {
    resource(pg, "items", ($) => "/api/items" + $hq([["q", ($.$s1.q)]]), { k: ["id"] });
    resource(pg, "one", ($) => "/api/one", {});
  });
  state(root(1), 0, f1, () => {
    resource(pg, "two", ($) => "/api/two/" + $hv(($.$s0.n)), { d: [17] });
  });
  txt(root(0), ($) => (($.$meta.items.loading ? 'loading ' : '') + $.$r.items.length + ' / ' + ($.$r.one?.name ?? '-')), [3,9,11]);
  state(root(1), 0, f1, () => {
    txt(root(3), ($) => ($.$s0.n + ':' + ($.$r.two?.v ?? '')), [13,17]);
  });
  state(root(4), 1, f5, () => {
  });
});

// todo: ["event handlers and actions (`data-sn-on-*`, `data-sn-<method>`) (task 1.10)"]
