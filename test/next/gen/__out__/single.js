import { page } from "@tiaforge-ui/sinter/next/core";
import { root, txt } from "@tiaforge-ui/sinter/next/dom";
import { state } from "@tiaforge-ui/sinter/next/scope";
import "@tiaforge-ui/sinter/next/fail";
import { resource } from "@tiaforge-ui/sinter/next/res";
import { call } from "@tiaforge-ui/sinter/next/res-call";
import { backs } from "@tiaforge-ui/sinter/next/res-back";
import { puts } from "@tiaforge-ui/sinter/next/res-cache-write";
import { returns } from "@tiaforge-ui/sinter/next/res-return";
import { on, listen } from "@tiaforge-ui/sinter/next/events";
import { read, model } from "@tiaforge-ui/sinter/next/model";
import { handlers } from "@tiaforge-ui/sinter/next/handlers";
import { $hq, $hv } from "@tiaforge-ui/sinter/next/helpers";
import { sha256 as $a$crypto$sha256 } from "/src/crypto.ts";
const T = [];
const PS = {"p":[],"r":[0,0,[3],0,0,0,0,0,[9],0,[10],[12],0,0,0,[16,17],[16],[17]],"x":{"$locale":0,"$url":18,"$now":6,"$r.article":8,"$meta.article":2,"$r.digest":10,"$meta.digest":4,"$r.hits":11,"$meta.hits":5,"$s0.**":15,"$s0.$error":14}};
const H = [[{ e: "click", f: ($) => {$.$s0.slug = 'b'
}, w: [17] }], [{ r: read, n: "text", f: ($) => ($.$s0.q), s: ($, v) => { $.$s0.q = v; }, w: [16] }]];
page(PS, T, (pg) => {
  state(root(0), 0, ($) => ({ slug: 'a', q: '' }), () => {
    resource(pg, "article", ($) => "/api/articles/" + $hv(($.$s0.slug)), { d: [17], w: ($) => ($.$s0.slug), s: "article" });
    resource(pg, "digest", ($) => ([$.$s0.slug, 'hex']), { d: [17], w: ($) => ($.$s0.slug), x: [call(($a, $c) => $a$crypto$sha256(...$a, $c))] });
    resource(pg, "hits", ($) => "/api/search" + $hq([["q", ($.$s0.q)]]), { d: [16], k: ["id"] });
  });
  backs(["article","hits"], pg);
  puts(pg);
  returns(pg);
  listen(pg, ["click","input","change"]);
  handlers(pg, H);
  state(root(0), 0, ($) => ({ slug: 'a', q: '' }), () => {
    on(root(1), 0);
    txt(root(2), ($) => ($.$r.article?.title), [9]);
    txt(root(3), ($) => ($.$meta.article.error?.message), [3]);
    txt(root(4), ($) => ($.$r.digest), [10]);
    const e = root(5);
    on(e, 1);
    model(e, "text", ($) => ($.$s0.q), [16]);
    txt(root(6), ($) => ($.$r.hits.length), [12]);
  });
});

// todo: []
