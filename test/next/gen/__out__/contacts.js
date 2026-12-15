import { page } from "@tiaforge-ui/sinter/next/core";
import { setText, setShow, setAttr, tpl, root, show } from "@tiaforge-ui/sinter/next/dom";
import { list } from "@tiaforge-ui/sinter/next/list";
import { state } from "@tiaforge-ui/sinter/next/scope";
import "@tiaforge-ui/sinter/next/api";
import { resource } from "@tiaforge-ui/sinter/next/res";
const T = ["\n      <li>\n        <strong></strong>\n        <small></small>\n        <a></a>\n        <button commandfor=\"edit\" command=\"show-modal\">Edit</button>\n        <button>Delete</button>\n      </li>\n    ", "\n        <div role=\"group\">\n          <input type=\"email\">\n          <button type=\"button\">×</button>\n        </div>\n      "];
const PS = {"p":[-1,-1,1,1,3,-1,-1,6,6,8,9,9,8,-1,13,13,13,16,17,17,19,16,16,13,-1],"k":{"9":"*","15":"**","18":"#","19":"{$i1}"},"r":[0,0,0,[4],0,0,0,0,[8,10,11,12],0,0,0,0,0,0,[18,20,21,22,23],[18,21,22],0,[18],0,[[20,0,[1,"$i1",0]]],[21],[22],[23]],"x":{"$locale":0,"$url":24,"$now":5,"$r.contacts":8,"$meta.contacts":3,"$r.addressbooks":7,"$meta.addressbooks":2,"$s0.**":15,"$s0.$error":14}};
const f10 = ($) => ($.c.org);
const f32 = ($) => "/api/contacts";
page(PS, T, (pg) => {
  resource(pg, "contacts", f32, { k: ["account_id","uid","addressbook_href"], s: "contacts", o: "fn_name" });
  resource(pg, "addressbooks", f32, { k: ["account_id","href"], s: "addressbooks" });
  tpl(0, () => {});
  tpl(1, () => {});
  state(root(0), 0, ($) => ({ q: '', draft: null }), () => {
    show(root(3), ($) => ($.$meta.contacts.loading && !$.$r.contacts.length), [4,12]);
    list(root(4), 0, ($) => ($.$r.contacts.filter(c => !$.$s0.q || (c.fn_name + ' ' + c.org).toLowerCase().includes($.$s0.q.toLowerCase()))), [8,10,11,23], { i: "c", ii: "$i0", k: ($) => ($.c.uid), dv: 1, r: [(n) => { const a = n.nextSibling, b = a.firstChild.nextSibling, c = b.nextSibling.nextSibling, d = c.nextSibling.nextSibling; return [b, c, c, d, d, d]; }, [[setText, ($) => ($.c.fn_name)], [setText, f10], [setShow, f10], [setText, ($) => ($.c.emails[0]?.value)], [setShow, ($) => ($.c.emails.length)], [setAttr, ($) => ('mailto:' + $.c.emails[0]?.value), "href"]], {}] });
    list(root(8), 1, ($) => ($.$s0.draft.emails), [18], { i: "e", x: "i", ii: "$i1", ri: 1, d: [20] });
  });
});

// todo: ["server-event streams (`<sn-sync>`) (phase 3)","actions (task 1.10)","event handlers and actions (`data-sn-on-*`, `data-sn-<method>`) (task 1.10)","models (`data-sn-model`) (task 1.10)"]
