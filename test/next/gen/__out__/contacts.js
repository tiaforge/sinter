import { page } from "@tiaforge-ui/sinter/next/core";
import { setText, setShow, setAttr, at, tpl, root, show } from "@tiaforge-ui/sinter/next/dom";
import { list } from "@tiaforge-ui/sinter/next/list";
import { state } from "@tiaforge-ui/sinter/next/scope";
import "@tiaforge-ui/sinter/next/req-dedupe";
import "@tiaforge-ui/sinter/next/fail";
import { resource } from "@tiaforge-ui/sinter/next/res";
import { backs } from "@tiaforge-ui/sinter/next/res-back";
import { puts } from "@tiaforge-ui/sinter/next/res-cache-write";
import { versions } from "@tiaforge-ui/sinter/next/res-refresh";
import { returns } from "@tiaforge-ui/sinter/next/res-return";
import { on, listen } from "@tiaforge-ui/sinter/next/events";
import { read, model } from "@tiaforge-ui/sinter/next/model";
import { handlers } from "@tiaforge-ui/sinter/next/handlers";
import { opt, act } from "@tiaforge-ui/sinter/next/act";
import { items } from "@tiaforge-ui/sinter/next/items";
import { journal } from "@tiaforge-ui/sinter/next/res-optimistic";
import { through } from "@tiaforge-ui/sinter/next/res-write";
import { keepModel } from "@tiaforge-ui/sinter/next/persist";
import { $k } from "@tiaforge-ui/sinter/next/helpers";
import { ordered } from "@tiaforge-ui/sinter/next/locale";
import { focus, twins } from "@tiaforge-ui/sinter/next/focus";
import { dlg, dialogs } from "@tiaforge-ui/sinter/next/dialog";
import { sync } from "@tiaforge-ui/sinter/next/sync";
import { open } from "@tiaforge-ui/sinter/next/sync-open";
const T = [1, 1];
const PS = {"p":[,,,,,,,,,,,,,,,,,,,,19],"k":{"19":"{$i1}"},"r":[0,0,0,[4],0,0,0,0,[8,10,11,12],0,0,0,0,0,0,[18,20,21,22,23],[18,21,22],0,[18],0,[[20,0,[1,"$i1",0]]],[21],[22],[23]],"x":{"$locale":0,"$url":24,"$now":5,"$r.contacts":8,"$meta.contacts":3,"$r.addressbooks":7,"$meta.addressbooks":2,"$s0.**":15,"$s0.$error":14}};
const f26 = ($) => ($.$s0.draft.emails[$k($.i)].value);
const H = [[{ e: "click", f: ($) => {$.$s0.draft = structuredClone($.c)
}, w: [16] }], [{ e: "click", a: act({ m: "DELETE", u: ($) => "/api/contact", b: ($) => ({account_id: $.c.account_id, uid: $.c.uid, addressbook_href: $.c.addressbook_href}), q: 1, o: opt(($) => {$.$f.remove(["contacts"], $.c)
}), ap: through({"tg":[{"r":"contacts","v":"c"}]}) }) }], [{ r: read, n: "text", f: f26, s: ($, v) => { $.$s0.draft.emails[$k($.i)].value = v; }, w: [20] }], [{ e: "click", f: ($) => {$.$s0.draft.emails.splice($.i, 1)
}, w: [18] }], [{ r: read, n: "text", f: ($) => ($.$s0.q), s: ($, v) => { $.$s0.q = v; }, w: [23] }], [{ e: "click", f: ($) => {$.$s0.draft = {account_id: $.$r.addressbooks[0].account_id, addressbook_href: $.$r.addressbooks[0].href, fn_name: '', org: '', emails: [{value: '', type_label: 'home'}], phones: [], addresses: []}
}, w: [16] }], [{ e: "submit", a: act({ m: "POST", u: ($) => "/api/contact", b: ($) => ($.$s0.draft), t: ($) => {$.$f.upsert("contacts", $.$result); $.$s0.draft = null; $.$f.closeDialog()
}, x: ($) => {$.$f.emitAt(0)('toast', $.$error.message)
}, w: [16], f: 1 }) }], [{ r: read, n: "text", f: ($) => ($.$s0.draft.fn_name), s: ($, v) => { $.$s0.draft.fn_name = v; }, w: [21] }], [{ r: read, n: "text", f: ($) => ($.$s0.draft.org), s: ($, v) => { $.$s0.draft.org = v; }, w: [22] }], [{ e: "click", f: ($) => {$.$s0.draft.emails.push({value: '', type_label: 'home'})
}, w: [18] }]];
open("/api/events/stream", ["contact_updated","contact_removed","contacts_refetch"]);
page(PS, T, (pg) => {
  resource(pg, "contacts", ($) => "/api/contacts", { k: ["account_id","uid","addressbook_href"], s: "contacts", o: "fn_name", x: [ordered, versions] });
  resource(pg, "addressbooks", ($) => "/api/contacts", { k: ["account_id","href"], s: "addressbooks", x: [versions] });
  backs(["contacts","addressbooks"], pg);
  puts(pg);
  returns(pg, ["contacts"]);
  dialogs(pg);
  listen(pg, ["input","change","click","toggle","submit"]);
  handlers(pg, H, { ...items(pg) });
  focus(pg);
  twins(pg);
  if (pg.w) {
    journal(pg);
    sync(pg, ($) => "/api/events/stream", [{ n: "contact_updated", r: "contacts", o: "upsert", v: ($) => ($.$p.contact), c: ($) => ($.$p.contact) }, { n: "contact_updated", r: "contacts", o: "refresh", c: ($) => (!$.$p.contact) }, { n: "contact_removed", r: "contacts", o: "remove" }, { n: "contacts_refetch", r: "contacts", o: "refresh" }]);
  }
  tpl(0);
  tpl(1, (n) => {
    const e = at(n, [1,1]);
    on(e, 2);
    model(e, "text", f26, [20]);
    on(at(n, [1,3]), 3);
  });
  state(root(0), 0, ($) => ({ q: '', draft: null }), () => {
    keepModel(root(1), "contacts.q", ($, v) => { $.$s0.q = v; }, ($) => ($.$s0.q), [23]);
    const e3 = root(1);
    on(e3, 4);
    model(e3, "text", ($) => ($.$s0.q), [23]);
    on(root(2), 5);
    show(root(3), ($) => ($.$meta.contacts.loading && !$.$r.contacts.length), [4,12]);
    list(root(4), 0, ($) => ($.$r.contacts.filter(c => !$.$s0.q || (c.fn_name + ' ' + c.org).toLowerCase().includes($.$s0.q.toLowerCase()))), [8,10,11,23], { i: "c", k: ($) => ($.c.uid), dv: 1, r: [(n) => { const a = n.nextSibling, b = a.firstChild.nextSibling, c = b.nextSibling.nextSibling, d = c.nextSibling.nextSibling; return [b, c, c, d, d, d]; }, [[setText, ($) => ($.c.fn_name)], [setText, ($) => ($.c.org)], [setShow, ($) => ($.c.org)], [setText, ($) => ($.c.emails[0]?.value)], [setShow, ($) => ($.c.emails.length)], [setAttr, ($) => ('mailto:' + $.c.emails[0]?.value), "href"]], {}, (n, $) => { on(at(n, [1,7]), 0, $); on(at(n, [1,9]), 1, $); }] });
    on(root(5), 6);
    const e4 = root(6);
    on(e4, 7);
    dlg(e4, () => { model(e4, "text", ($) => ($.$s0.draft.fn_name), [21]); }, [21]);
    const e5 = root(7);
    on(e5, 8);
    dlg(e5, () => { model(e5, "text", ($) => ($.$s0.draft.org), [22]); }, [22]);
    const e6 = root(8);
    dlg(e6, () => { list(e6, 1, ($) => ($.$s0.draft.emails), [18], { i: "e", x: "i", ri: 1, d: [20], h: 1 }); }, [18]);
    on(root(9), 9);
  });
});

// todo: []
