#!/usr/bin/env bash
# `npm ci` z prywatnym pakietem asystent-rdzen (zależność git+ssh). Klucz wdrożeniowy (tylko odczyt)
# przychodzi w ASYSTENT_RDZEN_DEPLOY_KEY i żyje w pliku tymczasowym tylko na czas tego skryptu.
# Skrypty instalacyjne pakietów NIE biegną tutaj (--ignore-scripts): workflow uruchamia je potem
# przez `npm rebuild` tylko w jobie ci, w kroku bez klucza (joby wdrożeń wcale). Pamięć podręczna npm jest jednorazowa, bo trafia do niej
# prywatny pakiet.
{ set +xv; } 2>/dev/null
set -euo pipefail
umask 077

klucz="${ASYSTENT_RDZEN_DEPLOY_KEY-}"
unset ASYSTENT_RDZEN_DEPLOY_KEY
klucz="${klucz//$'\r'/}"

odmowa() {
  echo "::error::$1"
  exit "${2:-1}"
}

[[ "$klucz" =~ [^[:space:]] ]] || odmowa "Brak klucza do prywatnego pakietu asystent-rdzen: ustaw sekret ASYSTENT_RDZEN_DEPLOY_KEY w repozytorium strony na GitHubie (Settings > Secrets and variables > Actions > New repository secret); pull request z forka i od Dependabota nie dostaje sekretów, więc kończy się w tym miejscu."

katalog="$(mktemp -d "${RUNNER_TEMP:-${TMPDIR:-/tmp}}/instalacja.XXXXXX")"
trap 'rm -rf "$katalog"' EXIT
trap 'exit 130' INT TERM

printf '%s\n' "$klucz" >"$katalog/klucz"
unset klucz
ssh-keygen -y -P '' -f "$katalog/klucz" </dev/null >/dev/null 2>&1 ||
  odmowa "Sekret ASYSTENT_RDZEN_DEPLOY_KEY nie jest całym kluczem prywatnym bez hasła: wklej go ponownie, od linii BEGIN do linii END włącznie (Settings > Secrets and variables > Actions)."

# Klucze hosta github.com (https://api.github.com/meta); nieznany klucz hosta = odmowa połączenia.
cat >"$katalog/known_hosts" <<'HOSTY'
github.com ssh-ed25519 AAAAC3NzaC1lZDI1NTE5AAAAIOMqqnkVzrm0SdG6UOoqKLsabgH5C9okWi0dh2l9GKJl
github.com ecdsa-sha2-nistp256 AAAAE2VjZHNhLXNoYTItbmlzdHAyNTYAAAAIbmlzdHAyNTYAAABBBEmKSENjQEezOmxkZMy7opKgwFB9nkt5YRrYMjNuG5N87uRgg6CLrbo5wAdT/y6v0mKV0U2w0WZ2YB/++Tpockg=
github.com ssh-rsa AAAAB3NzaC1yc2EAAAADAQABAAABgQCj7ndNxQowgcQnjshcLrqPEiiphnt+VTTvDP6mHBL9j1aNUkY4Ue1gvwnGLVlOhGeYrnZaMgRK6+PKCUXaDbC7qtbW8gIkhL7aGCsOr/C56SJMy/BCZfxd1nWzAOxSDPgVsmerOBYfNqltV9/hWCqBywINIR+5dIg6JTJ72pcEpEjcYgXkE2YEFXV1JHnsKgbLWNlhScqb2UmyRkQyytRLtL+38TGxkxCflmO+5Z8CSSNY7GidjMIZ7Q4zMjA2n1nGrlTDkzwDCsw+wqFPGQA179cnfGWOWRVruj16z6XyvxvjJwbz0wQZ75XK5tKSb7FNyeIEs4TT4jk+S4dhPeAUC5y+bDYirYgM4GC7uEnztnZyaVWQ7B381AK4Qdrwt51ZqExKbQpTUNn+EjqoTwvqNj4kqx5QUCI0ThS/YkOxJCXmPUWZbhjpCg56i+2aB6CmK2JGhn57K5mj0MNdBXA4/WnwH6XoPWJzK5Nyu2zB3nAZp+S5hpQs+p1vN1/wsjk=
HOSTY

# Bez tej zmiennej npm sam ustawia StrictHostKeyChecking=accept-new (przyjmuje każdy klucz hosta).
export GIT_SSH_COMMAND="ssh -F /dev/null -i '$katalog/klucz' -o IdentitiesOnly=yes -o IdentityAgent=none -o BatchMode=yes -o StrictHostKeyChecking=yes -o UserKnownHostsFile='$katalog/known_hosts' -o GlobalKnownHostsFile=/dev/null"
export GIT_TERMINAL_PROMPT=0

rc=0
npm ci --ignore-scripts --no-audit --no-fund --cache "$katalog/npm" || rc=$?
[ "$rc" -eq 0 ] || odmowa "Instalacja nie powiodła się; jeśli wyżej widać „Permission denied (publickey)”, dodaj publiczną część klucza w repozytorium asystent-rdzen (Settings > Deploy keys, bez prawa zapisu)." "$rc"
