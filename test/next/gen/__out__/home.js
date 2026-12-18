import { page as page1 } from "@tiaforge-ui/sinter/next/core";
import { setText, tpl, root, txt } from "@tiaforge-ui/sinter/next/dom";
import { list } from "@tiaforge-ui/sinter/next/list";
import { url } from "@tiaforge-ui/sinter/next/url";
import { writes } from "@tiaforge-ui/sinter/next/url-write";
import "@tiaforge-ui/sinter/next/req-token";
import { $apis } from "@tiaforge-ui/sinter/next/api";
import "@tiaforge-ui/sinter/next/fail";
import { resource } from "@tiaforge-ui/sinter/next/res";
import { pager, append } from "@tiaforge-ui/sinter/next/res-pager";
import { pagers } from "@tiaforge-ui/sinter/next/res-page";
import { cache } from "@tiaforge-ui/sinter/next/res-cache";
import { puts } from "@tiaforge-ui/sinter/next/res-cache-write";
import { returns } from "@tiaforge-ui/sinter/next/res-return";
import { $lang, $hq, $dates } from "@tiaforge-ui/sinter/next/helpers";
import { focus } from "@tiaforge-ui/sinter/next/focus";
const T = ["<li></li>", "<li></li>"];
const PS = {"p":[],"r":[[0],0,[3,4],0,0,0,0,0,[8],[9],[11,12,13],0,[12]],"x":{"$locale":0,"$url":10,"$now":6,"$r.articles":8,"$meta.articles":2,"$url.page":12,"$r.feed":9,"$meta.feed":5}};
const date = $dates("en", { long: ["January \u0001, \u0003","February \u0001, \u0003","March \u0001, \u0003","April \u0001, \u0003","May \u0001, \u0003","June \u0001, \u0003","July \u0001, \u0003","August \u0001, \u0003","September \u0001, \u0003","October \u0001, \u0003","November \u0001, \u0003","December \u0001, \u0003"] });
page1(PS, T, (pg) => {
  $apis([{"n":"main","b":"/api","t":{"s":"l","k":"jwt","h":"Authorization","p":"Token ","r":["/articles/feed"],"i":"/login"}},{"n":"site","b":""}]);
  url(pg);
  writes(pg);
  $lang("en");
  resource(pg, "articles", ($) => "/api/articles" + $hq([["tag", ($.$url.tag)]]), { d: [11,12,13], w: ($) => ($.$url.feed != 'following'), k: ["slug"], s: "articles", t: "articlesCount", x: [pager({ z: 10, l: "limit", p: "offset", o: 1, m: "page" }), cache()] });
  resource(pg, "feed", ($) => "/api/articles/feed", { d: [11], w: ($) => ($.$url.feed == 'following'), k: ["id"], s: "articles", x: [append({ z: 20, l: "limit", c: ($) => ({ before: $.$p.id }), d: ["direction","first","next"] })] });
  pagers(pg);
  puts(pg);
  returns(pg);
  focus(pg);
  tpl(0);
  tpl(1);
  list(root(0), 0, ($) => ($.$r.articles), [8], { i: "a", k: ($) => ($.a.slug), r: [(n) => [n], [[setText, ($) => ($.a.title + ' ' + date($.a.createdAt, 'long'))]], {"0":1}] });
  txt(root(1), ($) => ('page ' + $.$meta.articles.page + ' of ' + $.$meta.articles.pages), [3,4]);
  list(root(2), 1, ($) => ($.$r.feed), [9], { i: "a", k: ($) => ($.a.id), r: [(n) => [n], [[setText, ($) => ($.a.title)]], {}] });
});

// todo: []
