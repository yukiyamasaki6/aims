# 偽物の共通の部品(verify-tools.sh)。呼び出しを1行のJSONで記録する。
# 記録するのは、引数、渡された環境変数の名前、目印の秘密を持つ環境変数の名前だけで、値と標準入力の内容は書かない。
# 環境変数: VT_LOG(記録のファイル)、VT_SCENE(場面のディレクトリ)、VT_MARKERS(目印の秘密を1行ずつ持つファイル)

# vt_record <コマンド名> <引数...> [標準入力のSHA-256は VT_STDIN_SHA に入れておく]
vt_record() {
  local name=$1 variable marker holders=""
  shift
  while IFS= read -r variable; do
    while IFS= read -r marker; do
      if [[ -n $marker && ${!variable} == *"$marker"* ]]; then
        holders+="$variable"$'\n'
        break
      fi
    done <"$VT_MARKERS"
  done < <(compgen -e)
  jq -cn --arg name "$name" --arg env "$(compgen -e)" --arg holders "$holders" --arg stdin "${VT_STDIN_SHA-}" \
    --arg options "${PGOPTIONS-}" --arg password "${VT_PASSWORD_SHA-}" \
    '{name: $name, args: $ARGS.positional, env: ($env | split("\n")), secret_env: ($holders | split("\n") | map(select(. != ""))),
      stdin: $stdin, pgoptions: $options, pgpassword_sha: $password}' --args -- "$@" >>"$VT_LOG"
}

# vt_read_stdin: 標準入力を読み切り、SHA-256を VT_STDIN_SHA に入れる(内容は残さない)。
vt_read_stdin() {
  VT_STDIN_SHA=$(sha256sum | cut -d' ' -f1)
}

# vt_scripted <コマンド名> <引数...>: 記録し、場面の指定(<場面>/<コマンド名>.handler)があればそれに従う。無ければ何も出さず終了0。
# 指定は、引数を "$@" で受けるbashの断片で、出力と終了コードを決める。
vt_scripted() {
  local name=$1
  shift
  # 標準入力で値を受ける道具(<場面>/<コマンド名>.stdin がある時)は、読み切ってSHA-256だけを記録する。
  if [[ -e $VT_SCENE/$name.stdin ]]; then vt_read_stdin; fi
  vt_record "$name" "$@"
  if [[ -f $VT_SCENE/$name.handler ]]; then
    # shellcheck disable=SC1090
    source "$VT_SCENE/$name.handler"
  fi
}
