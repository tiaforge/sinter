import { page } from "@tiaforge-ui/sinter/next/core";
import { txt, root } from "@tiaforge-ui/sinter/next/dom";
import { url } from "@tiaforge-ui/sinter/next/url";
import { writes } from "@tiaforge-ui/sinter/next/url-write";
import "@tiaforge-ui/sinter/next/req-token";
import { $apis } from "@tiaforge-ui/sinter/next/api";
import { guard } from "@tiaforge-ui/sinter/next/signed-in";
import "@tiaforge-ui/sinter/next/fail";
import { resource } from "@tiaforge-ui/sinter/next/res";
import { backs } from "@tiaforge-ui/sinter/next/res-back";
import { puts } from "@tiaforge-ui/sinter/next/res-cache-write";
import { returns } from "@tiaforge-ui/sinter/next/res-return";
import { $hv } from "@tiaforge-ui/sinter/next/helpers";
const T = [];
const PS = {"p":[],"r":[0,0,0,0,0,0,[7],0,[9],0,[11]],"x":{"$locale":0,"$url":10,"$now":4,"$r.user":8,"$meta.user":3,"$r.article":6,"$meta.article":2}};
page(PS, T, (pg) => {
  $apis([{"n":"main","b":"/api","t":{"s":"l","k":"jwt","h":"Authorization","p":"Token ","i":"/login"}},{"n":"site","b":""}]);
  url(pg, ["/edit","/edit/:slug"]);
  writes(pg);
  if (guard(pg, {"s":"l","k":"jwt"}, "/login")) return;
  resource(pg, "user", ($) => "/api/user", {});
  resource(pg, "article", ($) => "/api/articles/" + $hv(($.$url.slug)), { d: [11], w: ($) => ($.$url.slug) });
  backs(["user","article"], pg);
  puts(pg);
  returns(pg);
  txt(root(0), ($) => (($.$r.user?.name ?? '') + ($.$r.article?.title ?? '')), [7,9]);
});

// todo: []
