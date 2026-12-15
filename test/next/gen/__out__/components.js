import { page } from "@tiaforge-ui/sinter/next/core";
import { txt, at, setText, tpl, root } from "@tiaforge-ui/sinter/next/dom";
import { list } from "@tiaforge-ui/sinter/next/list";
import { state } from "@tiaforge-ui/sinter/next/scope";
import "@tiaforge-ui/sinter/next/api";
import { resource } from "@tiaforge-ui/sinter/next/res";
const T = ["\n    <article class=\"item\">\n    <h2 tabindex=\"0\"></h2>\n    <time></time>\n    <ul><!--sn--><!--/sn--></ul>\n  </article>\n  ", "<li></li>"];
const PS = {"p":[-1,-1,1,-1,-1,4,-1,6,6,6,-1],"k":{"8":"**"},"r":[0,0,0,0,0,[5],0,0,[9],[9]],"x":{"$locale":0,"$url":10,"$now":3,"$r.articles":5,"$meta.articles":2,"$s0.**":8,"$s0.$error":7}};
page(PS, T, (pg) => {
  resource(pg, "articles", ($) => "/api/articles", { k: ["slug"], s: "articles" });
  tpl(0, (n) => {
    txt(at(n, [1,1]), ($) => ($.a.title), []);
    txt(at(n, [1,3]), ($) => ($.a.createdAt), []);
    list(at(n, [1,5,0]), 1, ($) => ([1, 2]), [], { i: "a$1", ii: "$i1", k: ($) => ($.a$1), dv: 1, r: [(n) => [n], [[setText, ($) => ($.a.slug + $.a$1)]], {}] });
  });
  tpl(1, () => {});
  state(root(0), 0, ($) => ({ "sel": (null) }), () => {
    list(root(1), 0, ($) => ($.$r.articles), [5], { i: "a", ii: "$i0", k: ["slug"], d: [] });
    txt(root(2), ($) => ($.$s0.sel ?? '-'), [9]);
  });
});

// todo: ["server-event streams (`<sn-sync>`) (phase 3)","event handlers and actions (`data-sn-on-*`, `data-sn-<method>`) (task 1.10)"]
