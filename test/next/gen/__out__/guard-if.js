import { page } from "@tiaforge-ui/sinter/next/core";
import { txt, root } from "@tiaforge-ui/sinter/next/dom";
import { url } from "@tiaforge-ui/sinter/next/url";
import { writes } from "@tiaforge-ui/sinter/next/url-write";
import "@tiaforge-ui/sinter/next/req-token";
import { $apis } from "@tiaforge-ui/sinter/next/api";
import { guardUrl } from "@tiaforge-ui/sinter/next/signed-in";
import "@tiaforge-ui/sinter/next/fail";
import { resource } from "@tiaforge-ui/sinter/next/res";
import { backs } from "@tiaforge-ui/sinter/next/res-back";
import { puts } from "@tiaforge-ui/sinter/next/res-cache-write";
import { returns } from "@tiaforge-ui/sinter/next/res-return";
const T = [];
const PS = {"p":[],"r":[0,0,0,0,0,0,[7],0,[9],0,[11]],"x":{"$locale":0,"$url":10,"$now":4,"$r.feed":8,"$meta.feed":3,"$r.all":6,"$meta.all":2}};
page(PS, T, (pg) => {
  $apis([{"n":"main","b":"/api","t":{"s":"s","k":"jwt","h":"Authorization","p":"Token ","i":{"to":"/login?x=1","returnUrl":{"allow":["/app","/x"],"param":"next"}}}},{"n":"site","b":""}]);
  url(pg);
  writes(pg);
  if (guardUrl(pg, {"s":"s","k":"jwt"}, {"to":"/login?x=1","returnUrl":{"allow":["/app","/x"],"param":"next"}}, ($) => ($.$url.feed == 'following'))) return;
  resource(pg, "feed", ($) => "/api/feed", { d: [11], w: ($) => ($.$url.feed == 'following') });
  resource(pg, "all", ($) => "/api/all", {});
  backs(["feed","all"], pg);
  puts(pg);
  returns(pg);
  txt(root(0), ($) => ($.$r.feed.length + $.$r.all.length), [7,9]);
});

// todo: []
