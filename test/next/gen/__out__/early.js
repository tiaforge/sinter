import { page } from "@tiaforge-ui/sinter/next/core";
import { tpl, setText, root } from "@tiaforge-ui/sinter/next/dom";
import { when } from "@tiaforge-ui/sinter/next/if";
import { list } from "@tiaforge-ui/sinter/next/list";
import { url } from "@tiaforge-ui/sinter/next/url";
import { writes } from "@tiaforge-ui/sinter/next/url-write";
import "@tiaforge-ui/sinter/next/req-token";
import { $apis } from "@tiaforge-ui/sinter/next/api";
import "@tiaforge-ui/sinter/next/fail";
import { resource } from "@tiaforge-ui/sinter/next/res";
import { back } from "@tiaforge-ui/sinter/next/res-cache";
import { puts } from "@tiaforge-ui/sinter/next/res-cache-write";
import { returns } from "@tiaforge-ui/sinter/next/res-return";
import { focus } from "@tiaforge-ui/sinter/next/focus";
const T = [1, 1, 1, 1, 1, 1];
const PS = {"p":[],"r":[0,0,[3],0,[5],0,0,0,[8],[9],[11]],"x":{"$locale":0,"$url":10,"$now":6,"$r.user":9,"$meta.user":4,"$r.items":8,"$meta.items":2}};
page(PS, T, (pg) => {
  $apis([{"n":"main","b":"/api","t":{"s":"l","k":"jwt","h":"Authorization","p":"Token ","r":["/user"]}},{"n":"site","b":""}]);
  url(pg);
  writes(pg);
  resource(pg, "user", ($) => "/api/user", { x: [back] });
  resource(pg, "items", ($) => "/api/items", { k: ["id"], s: "items", x: [back] });
  puts(pg);
  returns(pg);
  focus(pg);
  tpl(0);
  tpl(1);
  tpl(2);
  tpl(3);
  tpl(4);
  tpl(5);
  when(root(0), 0, ($) => (!$.$meta.user.loading && !$.$r.user), [5,9]);
  when(root(1), 1, ($) => ($.$r.user), [9]);
  when(root(2), 2, ($) => ($.$url.tab == 'mine'), [11], 3);
  when(root(4), 4, ($) => ($.$meta.items.loading), [3]);
  list(root(5), 5, ($) => ($.$r.items), [8], { i: "i", k: ($) => ($.i.id), r: [(n) => [n], [[setText, ($) => ($.i.name)]], {}] });
});

// todo: []
