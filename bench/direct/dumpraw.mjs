// a plugin that writes each page module as sinter emitted it
import fs from 'node:fs';
export default (dir) => ({ name: 'dumpraw', enforce: 'post', transform(code, id) { if (/@sinter\/.*\.html\.js$/.test(id)) fs.writeFileSync(dir + '/raw-' + id.replace(/^.*@sinter\//, '').replace(/\W+/g, '_') + '.js', code); } });
