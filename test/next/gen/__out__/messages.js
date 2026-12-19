import { page } from "@tiaforge-ui/sinter/next/core";
import { setClass, setText, setAttr, at, tpl, txt, attr, root } from "@tiaforge-ui/sinter/next/dom";
import { when } from "@tiaforge-ui/sinter/next/if";
import { list } from "@tiaforge-ui/sinter/next/list";
import { url } from "@tiaforge-ui/sinter/next/url";
import { writes } from "@tiaforge-ui/sinter/next/url-write";
import "@tiaforge-ui/sinter/next/fail";
import { resource } from "@tiaforge-ui/sinter/next/res";
import { keyset } from "@tiaforge-ui/sinter/next/res-keyset";
import { backs } from "@tiaforge-ui/sinter/next/res-back";
import { puts } from "@tiaforge-ui/sinter/next/res-cache-write";
import { versions } from "@tiaforge-ui/sinter/next/res-refresh";
import { returns } from "@tiaforge-ui/sinter/next/res-return";
import { on, listen } from "@tiaforge-ui/sinter/next/events";
import { handlers } from "@tiaforge-ui/sinter/next/handlers";
import { opt, act } from "@tiaforge-ui/sinter/next/act";
import { items } from "@tiaforge-ui/sinter/next/items";
import { journal } from "@tiaforge-ui/sinter/next/res-optimistic";
import { through } from "@tiaforge-ui/sinter/next/res-write";
import { relative, $hq } from "@tiaforge-ui/sinter/next/helpers";
import { clock } from "@tiaforge-ui/sinter/next/clock";
import { focus, twins } from "@tiaforge-ui/sinter/next/focus";
import { sync } from "@tiaforge-ui/sinter/next/sync";
import { open } from "@tiaforge-ui/sinter/next/sync-open";
const T = [1, 1, 1];
const PS = {"p":[],"r":[[0],0,[3,4,5,6,7],0,0,0,0,0,[8],0,[10,11],0,[13,14]],"x":{"$locale":0,"$url":12,"$now":8,"$r.messages":10,"$meta.messages":2}};
const H = [[{ e: "click", a: act({ m: "PATCH", u: ($) => "/api/email/message/flags", b: ($) => ({account_id: $.m.account_id, mailbox: $.m.mailbox, uid: $.m.uid, flags: ['\\Flagged'], set: !$.m.is_flagged}), q: 1, x: ($) => {$.$f.emitAt(0)('toast', $.$error.message)
}, o: opt(($) => {$.$f.merge(["messages"], $.m, {is_flagged: !$.m.is_flagged})
}), ap: through({"tg":[{"r":"messages","v":"m"}]}) }) }], [{ e: "click", f: ($) => {$.$f.page("messages", 'first')
} }], [{ e: "click", f: ($) => {$.$f.page("messages", 'next')
} }]];
open("/api/events/stream", ["flags"]);
page(PS, T, (pg) => {
  url(pg);
  writes(pg);
  clock(pg);
  resource(pg, "messages", ($) => "/api/email/messages" + $hq([["account_id", ($.$url.account_id)], ["mailbox", ($.$url.mailbox)]]), { d: [13,14], k: ["account_id","mailbox","uid"], s: "messages", t: "total", x: [keyset({ z: 50, l: "limit", c: ($) => ({cursor_sent_at: $.$p.sent_at, cursor_rowid: $.$p.rowid}), d: ["direction","first","prev","next","last"] }), versions] });
  backs(["messages"], pg);
  puts(pg);
  returns(pg, ["messages"]);
  listen(pg, ["click"]);
  handlers(pg, H, { ...items(pg) });
  focus(pg);
  twins(pg);
  if (pg.w) {
    journal(pg);
    sync(pg, ($) => "/api/events/stream", [{ n: "flags", r: "messages", o: "merge", v: ($) => ({flags: $.$p.flags, is_read: $.$p.flags.includes('\\Seen')}), c: ($) => ($.$p.mailbox === $.$url.mailbox) }]);
  }
  tpl(0);
  tpl(1);
  tpl(2, (n) => {
    txt(at(n, [0]), ($) => ($.$r.messages.length), [11]);
  });
  const e = root(0);
  on(e, 1);
  attr(e, "disabled", ($) => (!$.$meta.messages.hasPrev), [5]);
  txt(root(1), ($) => (`${$.$meta.messages.from}–${$.$meta.messages.to} of ${$.$meta.messages.total}`), [3,6,7]);
  const e3 = root(2);
  on(e3, 2);
  attr(e3, "disabled", ($) => (!$.$meta.messages.hasNext), [4]);
  list(root(3), 0, ($) => ($.$r.messages), [10], { i: "m", k: ["account_id","mailbox","uid"], r: [(n) => { const a = n.nextSibling, b = a.firstChild.nextSibling, c = b.nextSibling.nextSibling; return [a, b, c]; }, [[setClass, ($) => (!$.m.is_read), "unread"], [setText, ($) => (relative($.m.sent_at, $.$now))], [setAttr, ($) => ($.m.is_flagged), "aria-pressed"]], {"0":2,"8":2}, (n, $) => { on(at(n, [1,3]), 0, $); }] });
  when(root(4), 1, ($) => (!$.$r.messages.length), [11], 2);
});

// todo: []
