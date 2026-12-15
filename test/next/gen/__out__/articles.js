import { page as page1 } from "@tiaforge-ui/sinter/next/core";
import { root, setText, tpl, show, txt } from "@tiaforge-ui/sinter/next/dom";
import { list } from "@tiaforge-ui/sinter/next/list";
import { state } from "@tiaforge-ui/sinter/next/scope";
import "@tiaforge-ui/sinter/next/req-token";
import { $apis } from "@tiaforge-ui/sinter/next/api";
import { resource } from "@tiaforge-ui/sinter/next/res";
import { cache } from "@tiaforge-ui/sinter/next/res-cache";
import { date, $hq } from "@tiaforge-ui/sinter/next/helpers";
const T = ["<li><h2></h2><time></time></li>", "<a></a>"];
const PS = {"p":[-1,-1,1,2,2,1,1,-1,-1,8,9,8,8,12,-1,14,14,14,14,-1],"k":{"16":"**"},"r":[[0],0,[3,4],0,0,0,0,0,0,[9,10],0,[11],[12,13],0,0,0,[17,18],[17],[18]],"x":{"$locale":0,"$url":19,"$now":7,"$r.user":12,"$meta.user":6,"$r.articles":9,"$meta.articles":2,"$r.tags":11,"$meta.tags":5,"$s0.**":16,"$s0.$error":15}};
const f0 = ($) => ({ tag: '', page: 1 });
const f12 = ($) => ($.t);
page1(PS, T, (pg) => {
  $apis([{"n":"main","b":"/api","t":{"s":"l","k":"jwt","h":"Authorization","p":"Token ","r":["/user"]}},{"n":"site","b":""}]);
  resource(pg, "user", ($) => "/api/user", { x: [cache()] });
  state(root(0), 0, f0, () => {
    resource(pg, "articles", ($) => "/api/articles" + $hq([["tag", ($.$s0.tag)], ["offset", (($.$s0.page - 1) * 10)], "limit=10"]), { d: [17,18], k: ["slug"], s: "articles", t: "articlesCount", o: "-createdAt", x: [cache(300000)] });
    resource(pg, "tags", ($) => "/api/tags", { s: "tags", lo: 1 });
  });
  tpl(0, () => {});
  tpl(1, () => {});
  state(root(0), 0, f0, () => {
    show(root(2), ($) => ($.$r.user), [12]);
    txt(root(3), ($) => ($.$r.user?.username), [13]);
    show(root(4), ($) => ($.$meta.articles.loading && !$.$r.articles.length), [3,10]);
    list(root(5), 0, ($) => ($.$r.articles), [9], { i: "a", ii: "$i0", k: ($) => ($.a.slug), r: [(n) => { const a = n.firstChild, b = a.nextSibling; return [a, b]; }, [[setText, ($) => ($.a.title)], [setText, ($) => (date($.a.createdAt))]], {"0":2}] });
    txt(root(6), ($) => (($.$meta.articles.total ?? 0) + ' articles'), [4]);
    list(root(7), 1, ($) => ($.$r.tags), [11], { i: "t", ii: "$i1", k: f12, r: [(n) => [n], [[setText, f12]], {}] });
  });
});

// todo: ["event handlers and actions (`data-sn-on-*`, `data-sn-<method>`) (task 1.10)"]
