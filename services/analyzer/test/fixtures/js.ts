// ruleid: js-eval
eval(input);
// ok
eval('1 + 1');
// ruleid: js-shell-injection
cp.exec(`git log ${ref}`, done);
// ok
const m = pattern.exec(text);
// ok
execFile('git', ['log', ref]);
// ruleid: js-sql-injection
db.query(`select * from t where id = ${id}`);
// ruleid: js-sql-injection
pool.query('select * from t where id = ' + id);
// ok
db.query('select * from t where id = $1', [id]);
// ok
store.query(`user:${id}`);
app.get('/f', (req, res) => {
  // ruleid: js-path-traversal
  fs.readFile('/data/' + req.query.name, cb);
  // ok
  fs.readFile('/data/' + path.basename(req.query.name), cb);
  // ruleid: js-ssrf
  fetch(req.body.url);
  // ruleid: js-open-redirect
  res.redirect(req.query.next);
  // ok
  res.redirect('/home');
});
// ruleid: js-tls-verification-off
const agent = new Agent({ keepAlive: true, rejectUnauthorized: false });
// ruleid: js-inner-html
el.innerHTML = comment.body;
// ok
el.innerHTML = '';
// ruleid: js-insecure-random
const sessionToken = Math.random().toString(36);
// ok
const jitter = Math.random() * 100;
// ruleid: js-async-foreach
users.forEach(async (u) => { await save(u); });
// ok
for (const u of users) await save(u);
// ruleid: js-jwt-unverified
jwt.verify(token, key, { algorithms: ['none'] });
