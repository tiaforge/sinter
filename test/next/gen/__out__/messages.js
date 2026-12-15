import { page } from "@tiaforge-ui/sinter/next/core";
import { setClass, setText, setAttr, tpl, txt, at, attr, root } from "@tiaforge-ui/sinter/next/dom";
import { when } from "@tiaforge-ui/sinter/next/if";
import { list } from "@tiaforge-ui/sinter/next/list";
import { url } from "@tiaforge-ui/sinter/next/url";
import { relative } from "@tiaforge-ui/sinter/next/helpers";
const T = ["\n  <article>\n    <time></time>\n    <button>★</button>\n  </article>\n", "<p>No messages</p>", "<p></p>"];
const PS = {"p":[-1,-1,1,2,2,2,2,2,-1,-1,9,10,-1,12,12],"r":[[0],0,[3,4,5,6,7],0,0,0,0,0,[8],0,[10,11],0,[13,14]],"x":{"$locale":0,"$url":12,"$now":8,"$r.messages":10,"$meta.messages":2}};
page(PS, T, (pg) => {
  url(pg);
  tpl(0, () => {});
  tpl(1, () => {});
  tpl(2, (n) => {
    txt(at(n, [0]), ($) => ($.$r.messages.length), [11]);
  });
  attr(root(0), "disabled", ($) => (!$.$meta.messages.hasPrev), [5]);
  txt(root(1), ($) => (`${$.$meta.messages.from}–${$.$meta.messages.to} of ${$.$meta.messages.total}`), [3,6,7]);
  attr(root(2), "disabled", ($) => (!$.$meta.messages.hasNext), [4]);
  list(root(3), 0, ($) => ($.$r.messages), [10], { i: "m", ii: "$i0", k: ["account_id","mailbox","uid"], r: [(n) => { const a = n.nextSibling, b = a.firstChild.nextSibling, c = b.nextSibling.nextSibling; return [a, b, c]; }, [[setClass, ($) => (!$.m.is_read), "unread"], [setText, ($) => (relative($.m.sent_at, $.$now))], [setAttr, ($) => ($.m.is_flagged), "aria-pressed"]], {"0":2,"8":2}] });
  when(root(4), 1, ($) => (!$.$r.messages.length), [11], 2);
});

// todo: ["server-event streams (`<sn-sync>`) (phase 3)","actions (task 1.10)","`$now` (not planned yet)","keyset pagination (`paginate: { keyset }`) (not planned yet)","event handlers and actions (`data-sn-on-*`, `data-sn-<method>`) (task 1.10)"]
