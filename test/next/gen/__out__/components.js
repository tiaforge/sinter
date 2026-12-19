import { page } from "@tiaforge-ui/sinter/next/core";
import { at, txt, setText, tpl, root } from "@tiaforge-ui/sinter/next/dom";
import { list } from "@tiaforge-ui/sinter/next/list";
import { state } from "@tiaforge-ui/sinter/next/scope";
import "@tiaforge-ui/sinter/next/fail";
import { resource } from "@tiaforge-ui/sinter/next/res";
import { backs } from "@tiaforge-ui/sinter/next/res-back";
import { puts } from "@tiaforge-ui/sinter/next/res-cache-write";
import { versions } from "@tiaforge-ui/sinter/next/res-refresh";
import { returns } from "@tiaforge-ui/sinter/next/res-return";
import { on, listen } from "@tiaforge-ui/sinter/next/events";
import { handlers } from "@tiaforge-ui/sinter/next/handlers";
import { journal } from "@tiaforge-ui/sinter/next/res-optimistic";
import { focus } from "@tiaforge-ui/sinter/next/focus";
import { sync } from "@tiaforge-ui/sinter/next/sync";
import { open } from "@tiaforge-ui/sinter/next/sync-open";
const T = [1, 1];
const PS = {"p":[],"r":[0,0,0,0,0,[5],0,0,[9],[9]],"x":{"$locale":0,"$url":10,"$now":3,"$r.articles":5,"$meta.articles":2,"$s0.**":8,"$s0.$error":7}};
const H = [[{ e: "select", f: ($) => {$.$s0.sel = $.$event.detail
}, w: [9] }], [{ e: "click", f: ($) => {$.$f.emitAt(1)('select', $.a.slug)
} }], [{ e: "click", f: ($) => {$.$f.emitAt(1)('change', 'x')
} }, { e: "change", f: ($) => { const e = $.$event; if (e instanceof CustomEvent && !(e.snAt <= 0) && (!e.snOwned || e.snOwned === $.$el)) { e.snOwned = $.$el; (($) => {$.$s0.sel = $.$event.detail
})($); } }, w: [9] }]];
open("/api/events", ["article_changed"]);
page(PS, T, (pg) => {
  resource(pg, "articles", ($) => "/api/articles", { k: ["slug"], s: "articles", x: [versions] });
  backs(["articles"], pg);
  puts(pg);
  returns(pg, ["articles"]);
  listen(pg, ["click","change","select"]);
  handlers(pg, H);
  focus(pg);
  if (pg.w) {
    journal(pg);
    sync(pg, ($) => "/api/events", [{ n: "article_changed", r: "articles", o: "refresh" }]);
  }
  tpl(0, (n) => {
    on(at(n, [1]), 0);
    const e1 = at(n, [1,1]);
    on(e1, 1);
    txt(e1, ($) => ($.a.title), []);
    txt(at(n, [1,3]), ($) => ($.a.createdAt), []);
    list(at(n, [1,5,0]), 1, ($) => ([1, 2]), [], { i: "a$1", k: ($) => ($.a$1), dv: 1, r: [(n) => [n], [[setText, ($) => ($.a.slug + $.a$1)]], {}] });
  });
  tpl(1);
  state(root(0), 0, ($) => ({ "sel": (null) }), () => {
    list(root(1), 0, ($) => ($.$r.articles), [5], { i: "a", k: ["slug"], d: [], h: 1 });
    const e2 = root(2);
    on(e2, 2);
    txt(e2, ($) => ($.$s0.sel ?? '-'), [9]);
  });
});

// todo: []
