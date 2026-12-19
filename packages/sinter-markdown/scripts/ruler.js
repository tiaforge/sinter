// What scripts/build-parser.mjs puts in place of markdown-it's Ruler: the parsers push their rules once, in order, and
// read them by chain (`''`, or the rules that may end a `paragraph`, `blockquote`, `list` or `reference`); md.parse
// never enables, disables or reorders a rule, which is the rest of markdown-it's class.
export default function Ruler() {
  this.rules = [];
  this.chains = null;
}
Ruler.prototype.push = function (name, fn, options) {
  this.rules.push({ fn, alt: options?.alt ?? [] });
  this.chains = null;
};
Ruler.prototype.getRules = function (chain) {
  const chains = (this.chains ??= {});
  return (chains[chain] ??= this.rules.filter((r) => !chain || r.alt.includes(chain)).map((r) => r.fn));
};
