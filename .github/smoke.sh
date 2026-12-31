#!/bin/sh
# Checks a running Compose stack from the outside, then backs it up and restores it.
set -eu
cd "$(dirname "$0")/.."
site=http://localhost
fail() { echo "FAILED: $1"; exit 1; }
code() { curl -s -o /dev/null -w '%{http_code}' "$@"; }

for path in / /docs /pricing /signin /api/config /api/status; do
  [ "$(code $site$path)" = 200 ] || fail "$path does not answer"
done
curl -s $site/api/config | grep -q '"devMode":false' || fail 'development mode is on'
[ "$(code $site/api/me)" = 401 ] || fail 'a visitor without a session is let in'
echo 'ok: the site and the API answer through Caddy'

secret=$(sed -n 's/^GITHUB_WEBHOOK_SECRET=//p' .env)
body='{"zen":"Keep it logically awesome."}'
signature=$(printf '%s' "$body" | openssl dgst -sha256 -hmac "$secret" | sed 's/^.* //')
hook() { code -X POST $site/webhooks/github -H 'content-type: application/json' -H 'x-github-event: ping' -H 'x-github-delivery: smoke-1' -H "x-hub-signature-256: sha256=$1" --data-binary "$body"; }
[ "$(hook "$signature")" = 202 ] || fail 'a signed webhook is refused'
[ "$(hook 0000)" = 401 ] || fail 'a forged webhook is accepted'
echo 'ok: webhook signatures are checked'

docker compose exec -T worker node -e '
fetch(process.env.ANALYZER_URL + "/scan", { method: "POST", headers: { authorization: "Bearer " + process.env.ANALYZER_TOKEN }, body: JSON.stringify({ files: [{ path: "a.py", content: "import os\ndef f(x):\n    os.system(x)\n" }] }) })
  .then((r) => r.text()).then((t) => process.exit(t.includes("shell-injection") ? 0 : (console.log(t), 1)))' || fail 'the worker gets no finding from the analyzer'
echo 'ok: the worker reaches Semgrep, which finds a planted bug'

if docker compose exec -T analyzer python -c 'import urllib.request; urllib.request.urlopen("https://example.com", timeout=5)' 2> /dev/null; then fail 'the analyzer can reach the internet'; fi
echo 'ok: the analyzer has no internet access'

sql() { docker compose exec -T postgres psql -v ON_ERROR_STOP=1 -qtA -U patch -d patch -c "$1"; }
sql 'create table smoke (v int); insert into smoke values (42)'
infra/backup.sh
sql 'drop table smoke'
echo restore | infra/restore.sh "$(ls backups/patch-*.dump | tail -n 1)"
[ "$(sql 'select v from smoke')" = 42 ] || fail 'the restored database misses a row'
for i in $(seq 1 40); do [ "$(code $site/api/status)" = 200 ] && break; sleep 2; done
[ "$(code $site/api/status)" = 200 ] || fail 'the API does not come back after a restore'
echo 'ok: a backup was made and restored'
