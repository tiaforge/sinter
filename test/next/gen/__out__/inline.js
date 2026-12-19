import { page } from "@tiaforge-ui/sinter/next/core";
import { root, txt } from "@tiaforge-ui/sinter/next/dom";
import { state } from "@tiaforge-ui/sinter/next/scope";
import { url } from "@tiaforge-ui/sinter/next/url";
import { writes } from "@tiaforge-ui/sinter/next/url-write";
import "@tiaforge-ui/sinter/next/req-token";
import { $apis } from "@tiaforge-ui/sinter/next/api";
import "@tiaforge-ui/sinter/next/fail";
import { resource } from "@tiaforge-ui/sinter/next/res";
import { cache } from "@tiaforge-ui/sinter/next/res-cache";
import { back } from "@tiaforge-ui/sinter/next/res-back";
import { puts } from "@tiaforge-ui/sinter/next/res-cache-write";
import { returns } from "@tiaforge-ui/sinter/next/res-return";
import { on, listen } from "@tiaforge-ui/sinter/next/events";
import { handlers } from "@tiaforge-ui/sinter/next/handlers";
import { $hq, $hv } from "@tiaforge-ui/sinter/next/helpers";
const T = [];
const PS = {"p":[],"r":[0,0,0,0,0,0,0,0,0,0,[11],0,[13],0,[14],[16],0,[18],0,[20],0,0,0,[24],[24],[26,27,28,29]],"x":{"$locale":0,"$url":25,"$now":8,"$r.article":10,"$meta.article":2,"$r.comments":12,"$meta.comments":3,"$r.profile":15,"$meta.profile":5,"$r.user":19,"$meta.user":7,"$r.tags":17,"$meta.tags":6,"$r.nth":14,"$meta.nth":4,"$s0.**":23,"$s0.$error":22}};
const H = [[{ e: "click", f: ($) => {$.$s0.n++
}, w: [24] }]];
page(PS, T, (pg) => {
  $apis([{"n":"main","b":"https://api.example.org/api","t":{"s":"l","k":"jwt","h":"Authorization","p":"Token ","r":["/user"]}},{"n":"site","b":""}], ["https://api.example.org"]);
  url(pg, ["/article/:slug","/p/:user/:tab"]);
  writes(pg);
  state(root(0), 0, ($) => ({ n: 1 }), () => {
    resource(pg, "article", ($) => "https://api.example.org/api/articles/" + $hv(($.$url.slug)), { d: [26], x: [cache] });
    resource(pg, "comments", ($) => "https://api.example.org/api/articles/" + $hv(($.$url.slug)) + "/comments" + $hq([["sort", ($.$url.sort)]]), { d: [26,27], x: [back] });
    resource(pg, "profile", ($) => "https://api.example.org/api/profiles/" + $hv(($.$url.user)) + "/" + $hv(($.$url.tab)), { d: [28,29], x: [back] });
    resource(pg, "user", ($) => "https://api.example.org/api/user", { x: [back] });
    resource(pg, "tags", ($) => "https://api.example.org/api/tags", { x: [back] });
    resource(pg, "nth", ($) => "https://api.example.org/api/nth/" + $hv(($.$s0.n)), { d: [24], x: [back] });
  });
  puts(pg);
  returns(pg);
  listen(pg, ["click"]);
  handlers(pg, H);
  state(root(0), 0, ($) => ({ n: 1 }), () => {
    on(root(1), 0);
    txt(root(2), ($) => ($.$r.article?.title + $.$r.comments.length + $.$r.profile?.name + $.$r.user?.name + $.$r.tags.length + $.$r.nth), [11,13,14,16,18,20]);
  });
});

// todo: []
