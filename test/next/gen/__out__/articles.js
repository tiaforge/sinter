import { page as page1 } from "@tiaforge-ui/sinter/next/core";
import { root, setText, tpl, show, txt } from "@tiaforge-ui/sinter/next/dom";
import { list } from "@tiaforge-ui/sinter/next/list";
import { state } from "@tiaforge-ui/sinter/next/scope";
import "@tiaforge-ui/sinter/next/req-token";
import { $apis } from "@tiaforge-ui/sinter/next/api";
import "@tiaforge-ui/sinter/next/fail";
import { resource } from "@tiaforge-ui/sinter/next/res";
import { cache, cacheFor } from "@tiaforge-ui/sinter/next/res-cache";
import { back } from "@tiaforge-ui/sinter/next/res-back";
import { puts } from "@tiaforge-ui/sinter/next/res-cache-write";
import { returns } from "@tiaforge-ui/sinter/next/res-return";
import { on, listen } from "@tiaforge-ui/sinter/next/events";
import { handlers } from "@tiaforge-ui/sinter/next/handlers";
import { date, $hq } from "@tiaforge-ui/sinter/next/helpers";
import { ordered } from "@tiaforge-ui/sinter/next/locale";
import { focus } from "@tiaforge-ui/sinter/next/focus";
import { dlg, dialogs } from "@tiaforge-ui/sinter/next/dialog";
const T = [1, 1];
const PS = {"p":[],"r":[[0],0,[3,4],0,0,0,0,0,0,[9,10],0,[11],[12,13],0,0,0,[17,18],[17],[18]],"x":{"$locale":0,"$url":19,"$now":7,"$r.user":12,"$meta.user":6,"$r.articles":9,"$meta.articles":2,"$r.tags":11,"$meta.tags":5,"$s0.**":16,"$s0.$error":15}};
const H = [[{ e: "click", f: ($) => {$.$s0.tag = 'dragons'; $.$s0.page++
}, w: [17,18] }]];
page1(PS, T, (pg) => {
  $apis([{"n":"main","b":"/api","t":{"s":"l","k":"jwt","h":"Authorization","p":"Token ","r":["/user"]}},{"n":"site","b":""}]);
  resource(pg, "user", ($) => "/api/user", { x: [cache] });
  state(root(0), 0, ($) => ({ tag: '', page: 1 }), () => {
    resource(pg, "articles", ($) => "/api/articles" + $hq([["tag", ($.$s0.tag)], ["offset", (($.$s0.page - 1) * 10)], "limit=10"]), { d: [17,18], k: ["slug"], s: "articles", t: "articlesCount", o: "-createdAt", x: [ordered, cacheFor(300000)] });
    resource(pg, "tags", ($) => "/api/tags", { s: "tags", lo: 1, x: [back] });
  });
  puts(pg);
  returns(pg);
  dialogs(pg);
  listen(pg, ["click","toggle"]);
  handlers(pg, H);
  focus(pg);
  tpl(0);
  tpl(1);
  state(root(0), 0, ($) => ({ tag: '', page: 1 }), () => {
    on(root(1), 0);
    show(root(2), ($) => ($.$r.user), [12]);
    txt(root(3), ($) => ($.$r.user?.username), [13]);
    show(root(4), ($) => ($.$meta.articles.loading && !$.$r.articles.length), [3,10]);
    list(root(5), 0, ($) => ($.$r.articles), [9], { i: "a", k: ($) => ($.a.slug), r: [(n) => { const a = n.firstChild, b = a.nextSibling; return [a, b]; }, [[setText, ($) => ($.a.title)], [setText, ($) => (date($.a.createdAt))]], {"0":2}] });
    txt(root(6), ($) => (($.$meta.articles.total ?? 0) + ' articles'), [4]);
    const e = root(7);
    dlg(e, () => { list(e, 1, ($) => ($.$r.tags), [11], { i: "t", k: ($) => ($.t), r: [(n) => [n], [[setText, ($) => ($.t)]], {}] }); }, [11]);
  });
});

// todo: []
