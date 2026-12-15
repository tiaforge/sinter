import { page } from "@tiaforge-ui/sinter/next/core";
import { root, txt } from "@tiaforge-ui/sinter/next/dom";
import { state } from "@tiaforge-ui/sinter/next/scope";
import "@tiaforge-ui/sinter/next/api";
import { resource } from "@tiaforge-ui/sinter/next/res";
import { call } from "@tiaforge-ui/sinter/next/res-call";
import { $hq, $hv } from "@tiaforge-ui/sinter/next/helpers";
import { sha256 as $a$crypto$sha256 } from "/src/crypto.ts";
const T = [];
const PS = {"p":[-1,-1,1,2,1,1,-1,-1,7,8,7,7,11,-1,13,13,13,13,-1],"k":{"15":"**"},"r":[0,0,[3],0,0,0,0,0,[9],0,[10],[12],0,0,0,[16,17],[16],[17]],"x":{"$locale":0,"$url":18,"$now":6,"$r.article":8,"$meta.article":2,"$r.digest":10,"$meta.digest":4,"$r.hits":11,"$meta.hits":5,"$s0.**":15,"$s0.$error":14}};
const f0 = ($) => ({ slug: 'a', q: '' });
const f2 = ($) => ($.$s0.slug);
page(PS, T, (pg) => {
  state(root(0), 0, f0, () => {
    resource(pg, "article", ($) => "/api/articles/" + $hv(($.$s0.slug)), { d: [17], w: f2, s: "article" });
    resource(pg, "digest", ($) => ([$.$s0.slug, 'hex']), { d: [17], w: f2, x: [call(($a, $c) => $a$crypto$sha256(...$a, $c))] });
    resource(pg, "hits", ($) => "/api/search" + $hq([["q", ($.$s0.q)]]), { d: [16], k: ["id"] });
  });
  state(root(0), 0, f0, () => {
    txt(root(2), ($) => ($.$r.article?.title), [9]);
    txt(root(3), ($) => ($.$meta.article.error?.message), [3]);
    txt(root(4), ($) => ($.$r.digest), [10]);
    txt(root(6), ($) => ($.$r.hits.length), [12]);
  });
});

// todo: ["event handlers and actions (`data-sn-on-*`, `data-sn-<method>`) (task 1.10)","models (`data-sn-model`) (task 1.10)"]
