# ruleid: py-shell-injection
subprocess.run(f"ls {name}", shell=True)
# ok
subprocess.run(["ls", name])
# ruleid: py-sql-injection
cur.execute(f"select * from t where id = {id}")
# ruleid: py-sql-injection
cur.execute("select * from t where id = %s" % id)
# ok
cur.execute("select * from t where id = %s", (id,))
# ruleid: py-eval
eval(expr)
# ruleid: py-unsafe-deserialization
yaml.load(text)
# ok
yaml.load(text, Loader=yaml.SafeLoader)
# ruleid: py-unsafe-deserialization
pickle.loads(blob)
# ruleid: py-tls-verification-off
requests.get(url, verify=False)
# ruleid: py-debug-server
app.run(host="0.0.0.0", debug=True)
# ruleid: py-mutable-default
def add(x, items=[]):
    items.append(x)
    return items
# ok
def total(items=[]):
    return sum(items)
# ruleid: py-swallowed-exception
try:
    work()
except:
    pass
# ruleid: py-insecure-random
reset_token = str(random.random())
# ruleid: py-tempfile-race
name = tempfile.mktemp()
